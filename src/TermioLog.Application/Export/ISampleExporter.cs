using TermioLog.Hal.Model;

namespace TermioLog.Application.Export;

/// <summary>
/// Exports downloaded samples to some output format. Lives outside the HAL: the HAL returns
/// typed <see cref="Sample"/> collections and knows nothing about files or formats. The Console
/// picks an exporter and feeds it HAL results.
/// </summary>
public interface ISampleExporter
{
    /// <summary>File extension without the dot, e.g. "csv".</summary>
    string Extension { get; }

    Task ExportAsync(
        ExportMetadata metadata,
        IReadOnlyList<Sample> samples,
        Stream destination,
        CancellationToken ct = default);
}

/// <summary>Header information written alongside the samples.</summary>
public readonly record struct ExportMetadata(
    string LoggerName,
    string SerialNumber,
    ushort FirmwareVersion,
    DateTime? Start,
    TimeSpan Interval,
    bool HasHumidity,
    int TemperatureDecimals = 1,
    string? FirmwareText = null); // as the logger writes it (XML: 1.4.2); null on Modbus
