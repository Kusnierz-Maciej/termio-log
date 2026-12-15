using TermioLog.Hal.Model;

namespace TermioLog.Hal.Devices;

// Optional features (docs/hal-split.md, "Optional features"): what only some loggers can do. A
// device's feature property is null when the logger cannot do it, so the UI and the CLI show or
// refuse by that, never by model or protocol. How a feature behaves (limits, formats) comes
// from the device's DeviceProfile, not from here.

/// <summary>Start mode: by the button, from the computer, or at a set time (Modbus).</summary>
public interface IStartModeFeature
{
    Task<StartSetting> ReadAsync(CancellationToken ct = default);

    /// <summary>The start time is written only for <see cref="StartMode.Scheduled"/> and when given.</summary>
    Task SetAsync(StartMode mode, DateTime? scheduledStart = null, CancellationToken ct = default);
}

/// <summary>What happens when the memory is full: stop or overwrite the oldest (Modbus).</summary>
public interface IMemoryFullFeature
{
    Task<MemoryFullPolicy> ReadAsync(CancellationToken ct = default);
    Task SetAsync(MemoryFullPolicy policy, CancellationToken ct = default);
}

/// <summary>
/// Download part of the memory (Modbus: the stream is seekable). Loggers without it download
/// everything with <see cref="ILoggerDevice.DownloadAsync"/>; trimming afterwards covers the rest.
/// </summary>
public interface IPartialDownloadFeature
{
    /// <summary>The stored count and the start and interval that time the samples.</summary>
    Task<DownloadPlan> ReadPlanAsync(CancellationToken ct = default);

    /// <summary>
    /// Only the samples in <paramref name="range"/> (clamped to what is stored). Indexes and
    /// times are those of the full download; progress counts the range.
    /// </summary>
    IAsyncEnumerable<Sample> DownloadAsync(
        SampleRange range, IProgress<DownloadProgress>? progress = null, CancellationToken ct = default);
}

/// <summary>How far the memory is filled and when it will be full. Pure calculation, no device I/O.</summary>
public interface ICaptureEstimateFeature
{
    CaptureEstimate Estimate(LoggingConfig config, int storedSamples);
}

/// <summary>An offset per channel (Modbus regs 300/301; whether the firmware applies it is unknown).</summary>
public interface IOffsetCalibrationFeature
{
    Task<Calibration> ReadAsync(CancellationToken ct = default);

    /// <summary>A null offset keeps what the device holds.</summary>
    Task SetAsync(Calibration calibration, CancellationToken ct = default);

    /// <summary>Back to "not set", as on an uncalibrated unit.</summary>
    Task UnsetAsync(CancellationToken ct = default);
}

/// <summary>
/// Low-level access for the Service page tools. One kind per line: <see cref="IRegisterAccess"/>
/// (Modbus); the XML line's tree access joins it in Phase 2.
/// </summary>
public interface IRawAccessFeature;

/// <summary>Modbus holding registers, read-only: writes go through the features above.</summary>
public interface IRegisterAccess : IRawAccessFeature
{
    Task<ushort[]> ReadRegistersAsync(ushort address, ushort count, CancellationToken ct = default);
}

// XML-line features (null on Modbus). Their members arrive with the XML device (Phase 4),
// once the protocol is confirmed on hardware.

/// <summary>Start and stop triggers (button, clock, power-on) and start / stop time (XML).</summary>
public interface ITriggerFeature;

/// <summary>The display's MIN / MAX values (XML).</summary>
public interface IDisplayMinMaxFeature;

/// <summary>Erase all data (XML).</summary>
public interface IEraseFeature;

/// <summary>The low-battery flag and clearing it (XML).</summary>
public interface ILowBatteryFeature;
