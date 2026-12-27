using System;
using System.Collections.Generic;
using static SoundCloudDownloader.Core.Mp4.BoxBuilder;

namespace SoundCloudDownloader.Core.Mp4;

/// <summary>
/// One raw AAC access unit (no ADTS header) and its duration in track timescale units.
/// </summary>
public readonly record struct AudioSample(ReadOnlyMemory<byte> Data, uint Duration);

public sealed class M4aTags
{
    public string? Title { get; set; }
    public string? Artist { get; set; }
    public string? Album { get; set; }
    public string? Genre { get; set; }
    public string? Year { get; set; }
    public string? Comment { get; set; }
    public string? Description { get; set; }
    public uint? Bpm { get; set; }
    public string? Isrc { get; set; }
    public string? Key { get; set; }
}

public sealed class M4aContent
{
    public IReadOnlyList<AudioSample> Samples { get; set; } = [];
    public uint Timescale { get; set; }
    public int SampleRate { get; set; }
    public int Channels { get; set; }

    /// <summary>Full esds box, copied from the source when available.</summary>
    public byte[]? Esds { get; set; }

    /// <summary>AudioSpecificConfig, used to build esds when <see cref="Esds"/> is null.</summary>
    public byte[]? Asc { get; set; }

    public M4aTags Tags { get; set; } = new();

    /// <summary>JPEG or PNG cover art.</summary>
    public byte[]? Artwork { get; set; }
}

/// <summary>
/// Builds a flat (faststart) M4A file: ftyp, moov (with iTunes metadata), mdat.
/// </summary>
public static class M4aWriter
{
    private static readonly byte[] UnityMatrix = PackU32(
        [0x00010000u, 0u, 0u, 0u, 0x00010000u, 0u, 0u, 0u, 0x40000000u]
    );

    /// <summary>AudioSpecificConfig: 5-bit object type, 4-bit sampling index, 4-bit channels, 3 zero bits.</summary>
    public static byte[] BuildAsc(int objectType, int samplingIndex, int channels) =>
        new byte[]
        {
            (byte)((objectType << 3) | (samplingIndex >> 1)),
            (byte)(((samplingIndex & 1) << 7) | (channels << 3)),
        };

    public static byte[] BuildEsds(byte[] asc)
    {
        var specificInfo = Descriptor(0x05, asc);
        var decoderConfig = Descriptor(
            0x04,
            Concat(new byte[] { 0x40, 0x15 }, Zeros(3), U32(0), U32(0), specificInfo)
        );
        var syncLayer = Descriptor(0x06, new byte[] { 0x02 });
        return FullBox(
            "esds",
            0,
            0,
            Descriptor(0x03, Concat(U16(1), new byte[] { 0 }, decoderConfig, syncLayer))
        );
    }

    public static byte[] Build(M4aContent content)
    {
        if (content.Samples.Count == 0)
            throw new InvalidOperationException("No audio samples to write");

        var esds =
            content.Esds
            ?? BuildEsds(
                content.Asc ?? throw new InvalidOperationException("Missing AudioSpecificConfig")
            );

        ulong totalDuration = 0;
        var totalBytes = 0;
        foreach (var sample in content.Samples)
        {
            totalDuration += sample.Duration;
            totalBytes += sample.Data.Length;
        }
        if (totalDuration > uint.MaxValue)
            throw new InvalidOperationException("Track is too long for an M4A file");

        var ftyp = Make(
            "ftyp",
            Fourcc("M4A "),
            U32(0),
            Fourcc("M4A "),
            Fourcc("mp42"),
            Fourcc("isom")
        );

        // The moov size does not depend on the offset value, so measure it with a placeholder first.
        var probe = BuildMoov(content, esds, (uint)totalDuration, 0);
        var dataOffset = ftyp.Length + probe.Length + 8; // +8 for the mdat header
        var moov = BuildMoov(content, esds, (uint)totalDuration, dataOffset);

        var mdatBody = new byte[totalBytes];
        var position = 0;
        foreach (var sample in content.Samples)
        {
            sample.Data.Span.CopyTo(mdatBody.AsSpan(position));
            position += sample.Data.Length;
        }

        return Concat(ftyp, moov, Make("mdat", mdatBody));
    }

    private static byte[] Descriptor(byte tag, byte[] payload)
    {
        var lengthBytes = new List<byte> { (byte)(payload.Length & 0x7f) };
        var rest = payload.Length >> 7;
        while (rest > 0)
        {
            lengthBytes.Insert(0, (byte)((rest & 0x7f) | 0x80));
            rest >>= 7;
        }
        return Concat(new[] { tag }, lengthBytes.ToArray(), payload);
    }

    private static byte[] Mp4aEntry(int channels, int sampleRate, byte[] esds)
    {
        // The 16.16 fixed-point sample rate field cannot hold rates above 65535 Hz.
        var rateField = sampleRate <= 0xffff ? (uint)sampleRate * 65536u : 0u;
        return Make(
            "mp4a",
            Zeros(6),
            U16(1), // data reference index
            Zeros(8),
            U16(channels),
            U16(16), // sample size
            U16(0),
            U16(0),
            U32(rateField),
            esds
        );
    }

    private static byte[] BuildIlst(M4aTags tags, byte[]? artwork)
    {
        var items = new List<byte[]>();

        void Text(string atom, string? value)
        {
            if (!string.IsNullOrEmpty(value))
                items.Add(Make(atom, Make("data", U32(1), U32(0), Utf8(value))));
        }

        Text("\u00a9nam", tags.Title);
        Text("\u00a9ART", tags.Artist);
        Text("\u00a9alb", tags.Album);
        Text("\u00a9gen", tags.Genre);
        Text("\u00a9day", tags.Year);
        Text("\u00a9cmt", tags.Comment);
        Text("desc", tags.Description);

        if (tags.Bpm is { } bpm && bpm > 0 && bpm <= 0xffff)
            items.Add(Make("tmpo", Make("data", U32(21), U32(0), U16((int)bpm))));

        if (!string.IsNullOrEmpty(tags.Isrc))
            items.Add(Freeform("ISRC", tags.Isrc));

        if (!string.IsNullOrEmpty(tags.Key))
            items.Add(Freeform("initialkey", tags.Key));

        if (artwork is { Length: > 0 })
        {
            var isPng = artwork.Length > 1 && artwork[0] == 0x89 && artwork[1] == 0x50;
            items.Add(Make("covr", Make("data", U32(isPng ? 14u : 13u), U32(0), artwork)));
        }

        return Make("ilst", items.ToArray());
    }

    private static byte[] Freeform(string name, string value) =>
        Make(
            "----",
            FullBox("mean", 0, 0, Utf8("com.apple.iTunes")),
            FullBox("name", 0, 0, Utf8(name)),
            Make("data", U32(1), U32(0), Utf8(value))
        );

    private static byte[] BuildUdta(M4aTags tags, byte[]? artwork)
    {
        var hdlr = FullBox(
            "hdlr",
            0,
            0,
            Zeros(4),
            Fourcc("mdir"),
            Fourcc("appl"),
            Zeros(8),
            new byte[] { 0 }
        );
        return Make("udta", FullBox("meta", 0, 0, hdlr, BuildIlst(tags, artwork)));
    }

    private static byte[] BuildMoov(
        M4aContent content,
        byte[] esds,
        uint totalDuration,
        int dataOffset
    )
    {
        var timescale = content.Timescale;
        var durationMs = (uint)((ulong)totalDuration * 1000 / timescale);

        // Run-length encode sample durations for stts.
        var runs = new List<(uint Count, uint Delta)>();
        foreach (var sample in content.Samples)
        {
            if (runs.Count > 0 && runs[^1].Delta == sample.Duration)
                runs[^1] = (runs[^1].Count + 1, sample.Duration);
            else
                runs.Add((1, sample.Duration));
        }
        var sttsValues = new List<uint>();
        foreach (var (count, delta) in runs)
        {
            sttsValues.Add(count);
            sttsValues.Add(delta);
        }

        var sizes = new List<uint>(content.Samples.Count);
        foreach (var sample in content.Samples)
            sizes.Add((uint)sample.Data.Length);

        var stsd = FullBox(
            "stsd",
            0,
            0,
            U32(1),
            Mp4aEntry(content.Channels, content.SampleRate, esds)
        );
        var stts = FullBox("stts", 0, 0, U32((uint)runs.Count), PackU32(sttsValues));
        // All samples live in one chunk, so one stsc entry covers them.
        var stsc = FullBox("stsc", 0, 0, U32(1), PackU32([1u, (uint)content.Samples.Count, 1u]));
        var stsz = FullBox("stsz", 0, 0, U32(0), U32((uint)content.Samples.Count), PackU32(sizes));
        var stco = FullBox("stco", 0, 0, U32(1), U32((uint)dataOffset));
        var stbl = Make("stbl", stsd, stts, stsc, stsz, stco);

        var dinf = Make("dinf", FullBox("dref", 0, 0, U32(1), FullBox("url ", 0, 1)));
        var minf = Make("minf", FullBox("smhd", 0, 0, U16(0), U16(0)), dinf, stbl);
        var hdlr = FullBox("hdlr", 0, 0, U32(0), Fourcc("soun"), Zeros(12), Utf8("SoundHandler\0"));
        var mdhd = FullBox(
            "mdhd",
            0,
            0,
            U32(0),
            U32(0),
            U32(timescale),
            U32(totalDuration),
            U16(0x55c4), // language "und"
            U16(0)
        );
        var mdia = Make("mdia", mdhd, hdlr, minf);

        var tkhd = FullBox(
            "tkhd",
            0,
            0x000007, // enabled | in movie | in preview
            U32(0),
            U32(0),
            U32(1),
            U32(0),
            U32(durationMs),
            Zeros(8),
            U16(0),
            U16(0),
            U16(0x0100), // full volume
            U16(0),
            UnityMatrix,
            U32(0),
            U32(0)
        );
        var trak = Make("trak", tkhd, mdia);

        var mvhd = FullBox(
            "mvhd",
            0,
            0,
            U32(0),
            U32(0),
            U32(1000),
            U32(durationMs),
            U32(0x00010000),
            U16(0x0100),
            U16(0),
            Zeros(8),
            UnityMatrix,
            Zeros(24),
            U32(2)
        );

        return Make("moov", mvhd, trak, BuildUdta(content.Tags, content.Artwork));
    }
}
