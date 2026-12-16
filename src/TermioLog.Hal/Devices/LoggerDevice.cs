using System.Runtime.CompilerServices;
using System.Text;
using TermioLog.Hal.Modbus;
using TermioLog.Hal.Model;
using TermioLog.Hal.Registers;

namespace TermioLog.Hal.Devices;

/// <summary>
/// Base implementation driving the common Logger firmware over Modbus. Per-production models
/// subclass this and override only what differs (e.g. humidity presence, capacity). All device
/// I/O runs on a worker thread via <see cref="Task.Run(Action)"/> because the underlying
/// Modbus client is synchronous and blocking.
/// </summary>
public partial class LoggerDevice(IModbusClient modbus) : ILoggerDevice
{
    protected IModbusClient Modbus { get; } = modbus;

    public bool IsConnected { get; private set; }
    public DeviceInfo Info { get; private set; }

    /// <summary>From <see cref="Info"/>'s device type and the variant; like <see cref="Info"/>, a default before connect.</summary>
    public DeviceProfile Profile => ModbusProfile.For(Info.DeviceType, HasHumidity);

    public virtual async Task ConnectAsync(CancellationToken ct = default)
    {
        Info = await Task.Run(ReadDeviceInfo, ct).ConfigureAwait(false);
        IsConnected = true;
    }

    public virtual Task<LiveReading> ReadLiveAsync(CancellationToken ct = default) => Task.Run(() =>
    {
        var r = Modbus.ReadHoldingRegisters(Reg.LiveTempHum, 2);
        var (temp, hum) = DecodeTempHumPair(r[0], r[1]);
        ushort state = Modbus.ReadHoldingRegisters(Reg.State, 1)[0];
        int battery = Codec.DecodeBatteryPercent(Modbus.ReadHoldingRegisters(Reg.BatteryStatus, 1)[0]);
        return new LiveReading(temp, HasHumidity ? hum : null, Codec.DecodeAlarmState(state),
            Codec.DecodeIsLogging(state), Battery.FromPercent(battery));
    }, ct);

    /// <summary>
    /// The raw state word (reg 0): start mode, recording and wrap bits in the low byte, the
    /// latched alarm arrows in the high byte. Modbus only, for diagnostics; the common view is
    /// <see cref="LiveReading.Alarms"/> and <see cref="LiveReading.IsLogging"/>.
    /// </summary>
    public virtual Task<ushort> ReadStateWordAsync(CancellationToken ct = default) => Task.Run(() =>
        Modbus.ReadHoldingRegisters(Reg.State, 1)[0], ct);

    public virtual Task<DateTime> ReadClockAsync(CancellationToken ct = default) => Task.Run(() =>
        DecodeDateTime(Modbus.ReadHoldingRegisters(Reg.Clock, 4)), ct);

    public virtual Task SetClockAsync(DateTime value, CancellationToken ct = default) => Task.Run(() =>
        Modbus.WriteMultipleRegisters(Reg.Clock, EncodeDateTime(value)), ct);

    public virtual Task<string> ReadNameAsync(CancellationToken ct = default) => Task.Run(() =>
        DecodeName(Modbus.ReadHoldingRegisters(Reg.Name, 22)), ct);

    public virtual Task SetNameAsync(string name, CancellationToken ct = default) => Task.Run(() =>
        Modbus.WriteMultipleRegisters(Reg.Name, EncodeName(name)), ct);

    public virtual Task<LoggingConfig> ReadLoggingConfigAsync(CancellationToken ct = default) => Task.Run(() =>
    {
        ushort state = Modbus.ReadHoldingRegisters(Reg.State, 1)[0];
        byte low = state.LoByte();
        var mode = (StartMode)(low & 0x3);
        bool logging = Codec.DecodeIsLogging(state);
        var policy = (low & 0x8) != 0 ? MemoryFullPolicy.Overwrite : MemoryFullPolicy.Stop;

        var interval = DecodeInterval(Modbus.ReadHoldingRegisters(Reg.Interval, 2));
        DateTime? scheduled = mode == Model.StartMode.Scheduled
            ? DecodeDateTime(Modbus.ReadHoldingRegisters(Reg.StartTime, 4))
            : null;

        return new LoggingConfig(mode, scheduled, interval, policy, logging);
    }, ct);

    public virtual Task SetIntervalAsync(TimeSpan interval, CancellationToken ct = default) => Task.Run(() =>
    {
        uint raw = (uint)interval.TotalSeconds << 8;
        Modbus.WriteMultipleRegisters(Reg.Interval, [raw.HiWord(), raw.LoWord()]);
    }, ct);

    public virtual Task SetStartAsync(StartMode mode, DateTime? scheduledStart = null, CancellationToken ct = default)
        => Task.Run(() =>
    {
        if (mode == Model.StartMode.Scheduled && scheduledStart is { } start)
            Modbus.WriteMultipleRegisters(Reg.StartTime, EncodeDateTime(start));
        int m = (int)mode;
        Modbus.WriteSingleRegister(Reg.StartModeBit0, (ushort)(m & 1));
        Modbus.WriteSingleRegister(Reg.StartModeBit1, (ushort)(m & 2));
    }, ct);

    public virtual Task SetMemoryFullPolicyAsync(MemoryFullPolicy policy, CancellationToken ct = default)
        => Task.Run(() => Modbus.WriteSingleRegister(Reg.WrapAround, (ushort)policy), ct);

    public virtual async Task<StartMode> StartLoggingNowAsync(CancellationToken ct = default)
    {
        var previous = (await ReadLoggingConfigAsync(ct).ConfigureAwait(false)).StartMode;
        if (previous != Model.StartMode.FromComputer)
            await SetStartAsync(Model.StartMode.FromComputer, ct: ct).ConfigureAwait(false);
        await Task.Run(() => Modbus.WriteSingleRegister(Reg.Logging, 1), ct).ConfigureAwait(false);
        return previous;
    }

    public virtual Task StopLoggingNowAsync(CancellationToken ct = default)
        => Task.Run(() => Modbus.WriteSingleRegister(Reg.Logging, 0), ct);

    public virtual Task<Thresholds> ReadThresholdsAsync(CancellationToken ct = default) => Task.Run(() =>
    {
        var lower = Modbus.ReadHoldingRegisters(Reg.LowerThreshold, 2);
        var upper = Modbus.ReadHoldingRegisters(Reg.UpperThreshold, 2);
        var (tMin, hMin) = DecodeTempHumPair(lower[0], lower[1]);
        var (tMax, hMax) = DecodeTempHumPair(upper[0], upper[1]);
        return new Thresholds(tMin, tMax, HasHumidity ? hMin : null, HasHumidity ? hMax : null);
    }, ct);

    /// <summary>
    /// Write both thresholds. Refused while logging (the vendor app locks them then). A null
    /// humidity value keeps what the device holds, so temperature-only units never have their
    /// humidity bits overwritten (the vendor app also writes back the value it read).
    /// </summary>
    public virtual async Task SetThresholdsAsync(Thresholds t, CancellationToken ct = default)
    {
        ValidateThresholds(t);
        if ((await ReadLoggingConfigAsync(ct).ConfigureAwait(false)).IsLogging)
            throw new InvalidOperationException("Logging is running; stop it before changing thresholds.");

        await Task.Run(() =>
        {
            var lower = Modbus.ReadHoldingRegisters(Reg.LowerThreshold, 2);
            var upper = Modbus.ReadHoldingRegisters(Reg.UpperThreshold, 2);
            float hMin = t.HumMin ?? DecodeTempHumPair(lower[0], lower[1]).Hum;
            float hMax = t.HumMax ?? DecodeTempHumPair(upper[0], upper[1]).Hum;
            Modbus.WriteMultipleRegisters(Reg.LowerThreshold, EncodeTempHumPair(t.TempMin, hMin));
            Modbus.WriteMultipleRegisters(Reg.UpperThreshold, EncodeTempHumPair(t.TempMax, hMax));
        }, ct).ConfigureAwait(false);
    }

    /// <summary>
    /// Checks against the profile's limits. A temperature-only logger has no humidity limits in
    /// its profile, yet its humidity bits are written when a value is given, so such a value is
    /// checked against the line's humidity range, as before the profile.
    /// </summary>
    private void ValidateThresholds(Thresholds t)
    {
        static void Check(string name, float v, ValueRange range)
        {
            if (!range.Contains(v))
                throw new ArgumentOutOfRangeException(name, v, $"{name} must be between {range.Min} and {range.Max}.");
        }
        var temp = Profile.TemperatureThresholds;
        var hum = Profile.HumidityThresholds ?? new ValueRange(ThresholdLimits.HumMin, ThresholdLimits.HumMax);
        Check("TempMin", t.TempMin, temp);
        Check("TempMax", t.TempMax, temp);
        if (t.TempMin > t.TempMax)
            throw new ArgumentException($"TempMin ({t.TempMin}) is above TempMax ({t.TempMax}).");
        if (t.HumMin is { } hMin) Check("HumMin", hMin, hum);
        if (t.HumMax is { } hMax) Check("HumMax", hMax, hum);
        if (t.HumMin is { } a && t.HumMax is { } b && a > b)
            throw new ArgumentException($"HumMin ({a}) is above HumMax ({b}).");
    }

    public virtual Task<Calibration> ReadCalibrationAsync(CancellationToken ct = default) => Task.Run(() =>
    {
        var raw = Modbus.ReadHoldingRegisters(Reg.TempCorrection, 2);   // regs 300 (temp), 301 (hum)
        return new Calibration(
            TempOffset: Codec.DecodeCorrection(raw[0]),
            HumOffset: HasHumidity ? Codec.DecodeCorrection(raw[1]) : null,
            TempRaw: raw[0],
            HumRaw: HasHumidity ? raw[1] : null);
    }, ct);

    /// <summary>
    /// Write calibration offsets; a null offset leaves that register untouched. Only the low byte
    /// changes; the high byte is read back and kept, as the vendor app does. Written with
    /// function 16, like the vendor app. Both values are validated before anything is written.
    /// </summary>
    public virtual Task SetCalibrationAsync(Calibration c, CancellationToken ct = default) => Task.Run(() =>
    {
        var current = Modbus.ReadHoldingRegisters(Reg.TempCorrection, 2);
        ushort? temp = c.TempOffset is { } t ? Codec.EncodeCorrection(current[0], t) : null;
        ushort? hum = HasHumidity && c.HumOffset is { } h ? Codec.EncodeCorrection(current[1], h) : null;
        if (temp is { } tw) Modbus.WriteMultipleRegisters(Reg.TempCorrection, [tw]);
        if (hum is { } hw) Modbus.WriteMultipleRegisters(Reg.HumCorrection, [hw]);
    }, ct);

    public virtual Task UnsetCalibrationAsync(CancellationToken ct = default) => Task.Run(() =>
    {
        var current = Modbus.ReadHoldingRegisters(Reg.TempCorrection, 2);
        Modbus.WriteMultipleRegisters(Reg.TempCorrection, [Codec.EncodeCorrectionNotSet(current[0])]);
        if (HasHumidity)
            Modbus.WriteMultipleRegisters(Reg.HumCorrection, [Codec.EncodeCorrectionNotSet(current[1])]);
    }, ct);

    public virtual Task ResetAlarmsAsync(CancellationToken ct = default) => Task.Run(() =>
    {
        ushort state = Modbus.ReadHoldingRegisters(Reg.State, 1)[0];
        if ((state & Reg.StateLogging) != 0)
            throw new InvalidOperationException("Recording is running; stop it before resetting the alarm arrows.");
        Modbus.WriteMultipleRegisters(Reg.State, [(ushort)(state & 0x00FF)]);
    }, ct);

    public virtual Task<int> ReadStoredSampleCountAsync(CancellationToken ct = default) => Task.Run(() =>
        (int)DecodePackedIndex(Modbus.ReadHoldingRegisters(Reg.WriteIndex, 2)), ct);

    /// <summary>
    /// The one recording a Modbus logger holds: its start (regs 5–8) and interval are the
    /// current settings, as the download uses them, hence <c>TimesReconstructed</c>. Started by:
    /// the current start mode; stopped by: still recording, or unknown.
    /// </summary>
    public virtual async Task<IReadOnlyList<Recording>> ListRecordingsAsync(CancellationToken ct = default)
    {
        int total = await ReadStoredSampleCountAsync(ct).ConfigureAwait(false);
        if (total == 0) return [];
        var config = await ReadLoggingConfigAsync(ct).ConfigureAwait(false);
        DateTime start = await Task.Run(() =>
            DecodeDateTime(Modbus.ReadHoldingRegisters(Reg.StartTime, 4)), ct).ConfigureAwait(false);
        return
        [
            new Recording(
                Number: 1,
                Start: start,
                Interval: config.Interval,
                Channels: HasHumidity ? Channels.Temperature | Channels.Humidity : Channels.Temperature,
                StartedBy: config.StartMode switch
                {
                    Model.StartMode.Button => RecordingEvent.Button,
                    Model.StartMode.FromComputer => RecordingEvent.Computer,
                    Model.StartMode.Scheduled => RecordingEvent.Clock,
                    _ => RecordingEvent.Unknown,
                },
                StoppedBy: config.IsLogging ? RecordingEvent.StillRecording : RecordingEvent.Unknown,
                SampleCount: total,
                TimesReconstructed: true),
        ];
    }

    /// <summary>Consecutive failed batches tolerated (each followed by a re-seek) before giving up.</summary>
    protected const int MaxBatchFailures = 3;

    /// <summary>
    /// Stream all stored samples, mirroring the vendor app (LogsManager): set readIndex = 1, then
    /// repeatedly read reg 144 with count 0 — the device answers with a batch (62 samples on the
    /// tested unit, ~1 s each) and advances readIndex itself. On a failed batch we cannot know
    /// whether the device advanced, so we re-seek readIndex to the next missing sample (the
    /// vendor's "resume") instead of resending blindly. Timestamps: start time (regs 5–8) plus
    /// interval × position, as the vendor app does.
    /// </summary>
    public virtual IAsyncEnumerable<Sample> DownloadAsync(
        IProgress<DownloadProgress>? progress = null, CancellationToken ct = default)
        => DownloadRangeAsync(null, progress, ct);

    /// <summary>
    /// Stored count, and the start time (regs 5–8) and interval that time a download (TS
    /// <c>readDownloadPlan</c>).
    /// </summary>
    public virtual async Task<DownloadPlan> ReadDownloadPlanAsync(CancellationToken ct = default)
    {
        int total = await ReadStoredSampleCountAsync(ct).ConfigureAwait(false);
        var config = await ReadLoggingConfigAsync(ct).ConfigureAwait(false);
        DateTime start = await Task.Run(() =>
            DecodeDateTime(Modbus.ReadHoldingRegisters(Reg.StartTime, 4)), ct).ConfigureAwait(false);
        return new DownloadPlan(total, start, config.Interval);
    }

    /// <summary>
    /// <see cref="DownloadAsync"/>, limited to <paramref name="range"/> when given: readIndex
    /// starts at its first sample (the same seek as the resume) and the stream stops after its
    /// last. Indexes and times stay those of the full download; progress counts the range.
    /// </summary>
    protected async IAsyncEnumerable<Sample> DownloadRangeAsync(
        SampleRange? range,
        IProgress<DownloadProgress>? progress,
        [EnumeratorCancellation] CancellationToken ct)
    {
        var (stored, start, interval) = await ReadDownloadPlanAsync(ct).ConfigureAwait(false);
        int first = Math.Max(1, range?.First ?? 1);
        int last = Math.Min(stored, range?.Last ?? stored);
        int total = Math.Max(0, last - first + 1);

        await Task.Run(() => WritePackedIndex(Reg.ReadIndex, (uint)first), ct).ConfigureAwait(false);

        int got = 0, failures = 0;
        while (got < total)
        {
            ct.ThrowIfCancellationRequested();
            ushort[] words;
            try
            {
                words = await Task.Run(() => Modbus.ReadStream(Reg.LogStream), ct).ConfigureAwait(false);
                failures = 0;
            }
            catch (ModbusException) when (++failures <= MaxBatchFailures)
            {
                uint resumeAt = (uint)(first + got);
                await Task.Run(() => WritePackedIndex(Reg.ReadIndex, resumeAt), ct).ConfigureAwait(false);
                continue;
            }

            if (words.Length < 2) break; // device has nothing more to give

            for (int w = 0; w + 1 < words.Length && got < total; w += 2)
            {
                var (temp, hum) = DecodeTempHumPair(words[w], words[w + 1]);
                int index = first + got;
                yield return new Sample(1, index, start + interval * (index - 1), temp, HasHumidity ? hum : null);
                got++;
            }
            progress?.Report(new DownloadProgress(got, total));
        }
    }

    public virtual CaptureEstimate EstimateCapture(LoggingConfig config, int storedSamples)
    {
        int max = Profile.MaxSamples;
        TimeSpan full = config.Interval * max;
        DateTime? start = config.ScheduledStart;
        DateTime? end = config.MemoryFull == MemoryFullPolicy.Overwrite || start is null
            ? null
            : start + full;
        return new CaptureEstimate(
            MaxSamples: max,
            StoredSamples: storedSamples,
            RemainingSamples: Math.Max(0, max - storedSamples),
            Interval: config.Interval,
            FullDuration: full,
            EstimatedEnd: end,
            MemoryFull: config.MemoryFull);
    }

    public virtual ValueTask DisposeAsync()
    {
        IsConnected = false;
        GC.SuppressFinalize(this);
        return ValueTask.CompletedTask;
    }

    /// <summary>Whether this model carries a humidity sensor. Overridden by per-production variants.</summary>
    protected virtual bool HasHumidity => false;

    // ---- decode/encode helpers (device word layout) ----

    private DeviceInfo ReadDeviceInfo()
    {
        var block1 = Modbus.ReadHoldingRegisters(0, 29);
        var block2 = Modbus.ReadHoldingRegisters(Reg.Name, 90);

        string name = DecodeName(block2.AsSpan(Reg.Name - Reg.Name, 22).ToArray());
        ushort type = block1[Reg.DeviceType];
        ushort firmware = block1[Reg.Firmware];
        string serial = DecodeSerial(block2.AsSpan(Reg.SerialNumber - Reg.Name, 3));
        bool activated = block1[Reg.Activation] != Reg.NotActivatedMagic;

        return new DeviceInfo(
            Name: name,
            DeviceType: type,
            FirmwareVersion: firmware,
            SerialNumber: serial,
            ProductionDate: Codec.DecodeProductionDate(
                block1[Reg.ProductionDate], block1[Reg.ProductionDate + 1], block1[Reg.ProductionDate + 2]),
            ActivationDate: Codec.DecodeActivationDate(
                block2[Reg.ActivationDate - Reg.Name], block2[Reg.ActivationDate + 1 - Reg.Name]),
            IsActivated: activated,
            HasHumidity: HasHumidity);
    }

    protected static DateTime DecodeDateTime(ushort[] w) => new(
        year: w[0],
        month: w[1].HiByte(),
        day: w[1].LoByte(),
        hour: w[2].HiByte(),
        minute: w[2].LoByte(),
        second: w[3].HiByte());

    protected static ushort[] EncodeDateTime(DateTime dt) =>
    [
        (ushort)dt.Year,
        Codec.MakeWord((byte)dt.Month, (byte)dt.Day),
        Codec.MakeWord((byte)dt.Hour, (byte)dt.Minute),
        Codec.MakeWord((byte)dt.Second, 0),
    ];

    protected static TimeSpan DecodeInterval(ushort[] w) =>
        TimeSpan.FromSeconds(Codec.MakeLong(w[0], w[1]) >> 8);

    protected static (float Temp, float Hum) DecodeTempHumPair(ushort w0, ushort w1) => Codec.DecodeTempHumPair(w0, w1);

    protected static ushort[] EncodeTempHumPair(float temp, float hum) => Codec.EncodeTempHumPair(temp, hum);

    protected static string DecodeName(ushort[] words)
    {
        var bytes = new byte[words.Length * 2];
        for (int i = 0; i < words.Length; i++)
        {
            bytes[i * 2] = words[i].HiByte();
            bytes[i * 2 + 1] = words[i].LoByte();
        }
        return Encoding.UTF8.GetString(bytes).TrimEnd('\0');
    }

    protected static ushort[] EncodeName(string name)
    {
        var bytes = Encoding.UTF8.GetBytes(name);
        var words = new ushort[22];
        for (int i = 0; i < words.Length; i++)
        {
            byte hi = i * 2 < bytes.Length ? bytes[i * 2] : (byte)0;
            byte lo = i * 2 + 1 < bytes.Length ? bytes[i * 2 + 1] : (byte)0;
            words[i] = Codec.MakeWord(hi, lo);
        }
        return words;
    }

    protected static string DecodeSerial(ReadOnlySpan<ushort> words)
    {
        var sb = new StringBuilder();
        foreach (ushort w in words) sb.Append(w.ToString("X4"));
        return sb.ToString();
    }

    // Index is packed across two words: hi = [0, w0.Hi], lo = [w0.Lo, w1.Hi]  (see CReadIndex/CWriteIndex)
    protected static uint DecodePackedIndex(ushort[] w)
    {
        ushort high = Codec.MakeWord(0, w[0].HiByte());
        ushort low = Codec.MakeWord(w[0].LoByte(), w[1].HiByte());
        return Codec.MakeLong(high, low);
    }

    protected void WritePackedIndex(ushort address, uint index)
    {
        ushort hi = index.HiWord();
        ushort lo = index.LoWord();
        ushort w0 = Codec.MakeWord(hi.LoByte(), lo.HiByte());
        // Keep reg+1's low byte as-is, like the vendor's CReadIndex.WriteToPLC.
        byte keep = Modbus.ReadHoldingRegisters((ushort)(address + 1), 1)[0].LoByte();
        ushort w1 = Codec.MakeWord(lo.LoByte(), keep);
        Modbus.WriteMultipleRegisters(address, [w0, w1]);
    }
}
