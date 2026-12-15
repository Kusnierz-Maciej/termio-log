using TermioLog.Hal.Model;

namespace TermioLog.Hal.Devices;

/// <summary>
/// High-level feature facade for a Termoprodukt Logger. This is the only type the CLI
/// consumes — it exposes feature verbs and typed results, never Modbus or
/// HID details. Implementations: <see cref="LoggerDevice"/> (base) and per-production subclasses.
/// </summary>
public interface ILoggerDevice : IAsyncDisposable
{
    bool IsConnected { get; }

    /// <summary>Device identity, available after <see cref="ConnectAsync"/>.</summary>
    DeviceInfo Info { get; }

    /// <summary>
    /// What this logger allows and how its values look (limits, resolution, capacity), filled in
    /// by <see cref="ConnectAsync"/> like <see cref="Info"/>. The source of limits for every feature.
    /// </summary>
    DeviceProfile Profile { get; }

    Task ConnectAsync(CancellationToken ct = default);

    Task<LiveReading> ReadLiveAsync(CancellationToken ct = default);

    Task<DateTime> ReadClockAsync(CancellationToken ct = default);
    Task SetClockAsync(DateTime value, CancellationToken ct = default);

    Task<string> ReadNameAsync(CancellationToken ct = default);
    Task SetNameAsync(string name, CancellationToken ct = default);

    Task<LoggingConfig> ReadLoggingConfigAsync(CancellationToken ct = default);
    Task SetIntervalAsync(TimeSpan interval, CancellationToken ct = default);
    Task SetStartAsync(StartMode mode, DateTime? scheduledStart = null, CancellationToken ct = default);
    Task SetMemoryFullPolicyAsync(MemoryFullPolicy policy, CancellationToken ct = default);
    /// <summary>
    /// Start recording now. The device only honours this in <see cref="StartMode.FromComputer"/>
    /// mode, so any other mode is switched to FromComputer first. Returns the start mode the
    /// device was in before, so callers can tell the user when it was changed.
    /// </summary>
    Task<StartMode> StartLoggingNowAsync(CancellationToken ct = default);
    Task StopLoggingNowAsync(CancellationToken ct = default);

    Task<Thresholds> ReadThresholdsAsync(CancellationToken ct = default);
    Task SetThresholdsAsync(Thresholds thresholds, CancellationToken ct = default);

    Task<Calibration> ReadCalibrationAsync(CancellationToken ct = default);
    Task SetCalibrationAsync(Calibration calibration, CancellationToken ct = default);

    /// <summary>
    /// Return the calibration corrections to "not set" (low byte 0xFF, as on an uncalibrated unit).
    /// Humidity is only touched on humidity models.
    /// </summary>
    Task UnsetCalibrationAsync(CancellationToken ct = default);

    /// <summary>
    /// Clear the latched ↑/↓ alarm arrows without starting a recording: rewrites reg 0 with its
    /// high byte cleared and its low byte (start mode, logging, wrap) unchanged. Not something the
    /// vendor app does; verified on hardware while not recording, so refused while recording.
    /// </summary>
    Task ResetAlarmsAsync(CancellationToken ct = default);

    Task<int> ReadStoredSampleCountAsync(CancellationToken ct = default);

    /// <summary>
    /// The recordings in the logger's memory, oldest first; empty when nothing is stored. Modbus
    /// loggers hold one, timed from the current settings (<see cref="Recording.TimesReconstructed"/>).
    /// </summary>
    Task<IReadOnlyList<Recording>> ListRecordingsAsync(CancellationToken ct = default);

    /// <summary>Download all stored samples; streams as they arrive.</summary>
    IAsyncEnumerable<Sample> DownloadAsync(
        IProgress<DownloadProgress>? progress = null, CancellationToken ct = default);

    /// <summary>Pure calculation — estimate the capture window from <see cref="DeviceProfile.MaxSamples"/> × interval. No device I/O.</summary>
    CaptureEstimate EstimateCapture(LoggingConfig config, int storedSamples);

    // Optional features (Features.cs): null = this logger cannot do it. The start mode, memory
    // full, calibration and capture estimate members above are what the Modbus features call;
    // they leave this interface once the CLI and the pages use the features.

    IStartModeFeature? StartMode { get; }
    ITriggerFeature? Triggers { get; }
    IMemoryFullFeature? MemoryFull { get; }
    IPartialDownloadFeature? PartialDownload { get; }
    ICaptureEstimateFeature? CaptureEstimate { get; }
    IOffsetCalibrationFeature? OffsetCalibration { get; }
    IDisplayMinMaxFeature? DisplayMinMax { get; }
    IEraseFeature? Erase { get; }
    ILowBatteryFeature? LowBattery { get; }
    IRawAccessFeature? RawAccess { get; }
}
