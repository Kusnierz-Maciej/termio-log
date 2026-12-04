using TermioLog.Hal.Model;

namespace TermioLog.Hal.Devices;

/// <summary>
/// High-level feature facade for a Termoprodukt Logger. This is the only type the Console and
/// the future ConsoleUi consume — it exposes feature verbs and typed results, never Modbus or
/// HID details. Implementations: <see cref="LoggerDevice"/> (base) and per-production subclasses.
/// </summary>
public interface ILoggerDevice : IAsyncDisposable
{
    bool IsConnected { get; }

    /// <summary>Device identity, available after <see cref="ConnectAsync"/>.</summary>
    DeviceInfo Info { get; }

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
    Task StartLoggingNowAsync(CancellationToken ct = default);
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

    Task<int> ReadStoredSampleCountAsync(CancellationToken ct = default);

    /// <summary>Download all stored samples; streams as they arrive.</summary>
    IAsyncEnumerable<Sample> DownloadAsync(
        IProgress<DownloadProgress>? progress = null, CancellationToken ct = default);

    /// <summary>Pure calculation — estimate the capture window from capacity × interval. No device I/O.</summary>
    CaptureEstimate EstimateCapture(LoggingConfig config, int storedSamples);
}
