using System.Globalization;
using TermioLog.Hal.Model;

namespace TermioLog.Application.Export;

/// <summary>
/// Saving one file per recording (as the web app's Data page does): the downloaded samples split
/// into their recordings, and each recording's file name from the output path and the start of
/// the recording (data.csv → data-20261214-0800.csv). Mirrors <c>recordingRuns</c> in
/// web/src/app/csv.ts.
/// </summary>
public static class RecordingFiles
{
    /// <summary>yyyyMMdd-HHmm of the first sample, as in the web app's file names.</summary>
    public const string StampFormat = "yyyyMMdd-HHmm";

    /// <summary>
    /// The recordings in <paramref name="samples"/>, in order: each run of samples with the same
    /// recording number (samples come oldest recording first). Empty for no samples.
    /// </summary>
    public static IReadOnlyList<IReadOnlyList<Sample>> Split(IReadOnlyList<Sample> samples)
    {
        var runs = new List<IReadOnlyList<Sample>>();
        List<Sample>? current = null;
        foreach (var s in samples)
        {
            if (current is null || current[^1].Recording != s.Recording)
            {
                current = [];
                runs.Add(current);
            }
            current.Add(s);
        }
        return runs;
    }

    /// <summary>
    /// The file for a recording that starts at <paramref name="start"/>: the output path with the
    /// start before the extension. A name already in <paramref name="taken"/> (two recordings
    /// started in the same minute) gets "-2", "-3"…; the name returned is added to it.
    /// </summary>
    public static string PathFor(string outPath, DateTime start, ISet<string> taken)
    {
        string dir = Path.GetDirectoryName(outPath) ?? "";
        string stem = Path.GetFileNameWithoutExtension(outPath);
        string ext = Path.GetExtension(outPath);
        if (ext.Length == 0) ext = ".csv";
        string baseName = $"{stem}-{start.ToString(StampFormat, CultureInfo.InvariantCulture)}";
        string path = Path.Combine(dir, baseName + ext);
        for (int n = 2; !taken.Add(path); n++)
            path = Path.Combine(dir, $"{baseName}-{n}{ext}");
        return path;
    }
}
