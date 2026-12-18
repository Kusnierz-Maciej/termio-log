using TermioLog.Hal.Model;

namespace TermioLog.Hal.Devices;

/// <summary>
/// The Modbus logger's optional features: thin views over the device's own methods, so they
/// behave exactly as those do (and as a variant overrides them). The XML-line features are null.
/// </summary>
public partial class LoggerDevice
{
    private StartModeFeature? _startMode;
    private MemoryFullFeature? _memoryFull;
    private PartialDownloadFeature? _partialDownload;
    private CaptureEstimateFeature? _captureEstimate;
    private OffsetCalibrationFeature? _offsetCalibration;
    private RegisterAccess? _rawAccess;

    public IStartModeFeature? StartMode => _startMode ??= new(this);
    public IMemoryFullFeature? MemoryFull => _memoryFull ??= new(this);
    public IPartialDownloadFeature? PartialDownload => _partialDownload ??= new(this);
    public ICaptureEstimateFeature? CaptureEstimate => _captureEstimate ??= new(this);
    public IOffsetCalibrationFeature? OffsetCalibration => _offsetCalibration ??= new(this);
    public IAlarmModeFeature? AlarmMode => null;
    public IAlarmFlashFeature? AlarmFlash => null;
    public IRawAccessFeature? RawAccess => _rawAccess ??= new(this);

    public ITriggerFeature? Triggers => null;
    public IDisplayMinMaxFeature? DisplayMinMax => null;
    public IEraseFeature? Erase => null;
    public ILowBatteryFeature? LowBattery => null;

    private sealed class StartModeFeature(LoggerDevice d) : IStartModeFeature
    {
        public async Task<StartSetting> ReadAsync(CancellationToken ct = default)
        {
            var c = await d.ReadLoggingConfigAsync(ct).ConfigureAwait(false);
            return new StartSetting(c.StartMode, c.ScheduledStart);
        }

        public Task SetAsync(Model.StartMode mode, DateTime? scheduledStart = null, CancellationToken ct = default)
            => d.SetStartAsync(mode, scheduledStart, ct);
    }

    private sealed class MemoryFullFeature(LoggerDevice d) : IMemoryFullFeature
    {
        public async Task<MemoryFullPolicy> ReadAsync(CancellationToken ct = default)
            => (await d.ReadLoggingConfigAsync(ct).ConfigureAwait(false)).MemoryFull;

        public Task SetAsync(MemoryFullPolicy policy, CancellationToken ct = default)
            => d.SetMemoryFullPolicyAsync(policy, ct);
    }

    private sealed class PartialDownloadFeature(LoggerDevice d) : IPartialDownloadFeature
    {
        public Task<DownloadPlan> ReadPlanAsync(CancellationToken ct = default) => d.ReadDownloadPlanAsync(ct);

        public IAsyncEnumerable<Sample> DownloadAsync(
            SampleRange range, IProgress<DownloadProgress>? progress = null, CancellationToken ct = default)
            => d.DownloadRangeAsync(range, progress, ct);
    }

    private sealed class CaptureEstimateFeature(LoggerDevice d) : ICaptureEstimateFeature
    {
        public Model.CaptureEstimate Estimate(LoggingConfig config, int storedSamples)
            => d.EstimateCapture(config, storedSamples);
    }

    private sealed class OffsetCalibrationFeature(LoggerDevice d) : IOffsetCalibrationFeature
    {
        public Task<Calibration> ReadAsync(CancellationToken ct = default) => d.ReadCalibrationAsync(ct);
        public Task SetAsync(Calibration calibration, CancellationToken ct = default) => d.SetCalibrationAsync(calibration, ct);
        public Task UnsetAsync(CancellationToken ct = default) => d.UnsetCalibrationAsync(ct);
    }

    private sealed class RegisterAccess(LoggerDevice d) : IRegisterAccess
    {
        public Task<ushort[]> ReadRegistersAsync(ushort address, ushort count, CancellationToken ct = default)
            => Task.Run(() => d.Modbus.ReadHoldingRegisters(address, count), ct);
    }
}
