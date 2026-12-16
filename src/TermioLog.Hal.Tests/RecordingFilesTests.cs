using TermioLog.Application.Export;
using TermioLog.Hal.Model;
using Xunit;

namespace TermioLog.Hal.Tests;

public class RecordingFilesTests
{
    private static readonly DateTime T0 = new(2026, 12, 14, 8, 0, 0);

    private static Sample At(int recording, int index) => new(recording, index, T0.AddMinutes(index), 4.5f, null);

    [Fact]
    public void Split_gives_each_recording_in_order()
    {
        Assert.Empty(RecordingFiles.Split([]));
        var runs = RecordingFiles.Split([At(1, 1), At(1, 2), At(2, 1), At(3, 1), At(3, 2)]);
        Assert.Equal([1, 2, 3], runs.Select(r => r[0].Recording));
        Assert.Equal([2, 1, 2], runs.Select(r => r.Count));
    }

    [Fact]
    public void One_recording_is_one_run()
    {
        var samples = Enumerable.Range(1, 5).Select(i => At(1, i)).ToList();
        Assert.Equal(samples, Assert.Single(RecordingFiles.Split(samples)));
    }

    [Fact]
    public void A_file_per_recording_is_named_after_its_start()
    {
        var taken = new HashSet<string>();
        string dir = Path.Combine("out", "fridge");
        Assert.Equal(Path.Combine(dir, "data-20261214-0800.csv"), RecordingFiles.PathFor(Path.Combine(dir, "data.csv"), T0, taken));
        Assert.Equal(Path.Combine(dir, "data-20261215-1730.csv"), RecordingFiles.PathFor(Path.Combine(dir, "data.csv"), new DateTime(2026, 12, 15, 17, 30, 59), taken));
        // Two recordings started in the same minute do not overwrite each other.
        Assert.Equal(Path.Combine(dir, "data-20261214-0800-2.csv"), RecordingFiles.PathFor(Path.Combine(dir, "data.csv"), T0.AddSeconds(30), taken));
        Assert.Equal("data-20261214-0800.csv", RecordingFiles.PathFor("data", T0, new HashSet<string>()));
    }
}
