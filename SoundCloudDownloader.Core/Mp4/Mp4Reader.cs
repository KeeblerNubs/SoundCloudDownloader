using System;
using System.Buffers.Binary;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;

namespace SoundCloudDownloader.Core.Mp4;

public readonly record struct Mp4Box(string Type, int Start, int Body, int End);

/// <summary>
/// Audio track description read from an fMP4 init segment.
/// </summary>
public sealed record Mp4InitInfo(
    uint TrackId,
    uint Timescale,
    int SampleRate,
    int Channels,
    byte[] Esds,
    uint DefaultDuration,
    uint DefaultSize
);

/// <summary>
/// Reads the parts of an MP4 stream needed to remux fragmented AAC (HLS fMP4 segments).
/// </summary>
public static class Mp4Reader
{
    public static List<Mp4Box> ListBoxes(byte[] data, int start = 0, int end = -1)
    {
        if (end < 0)
            end = data.Length;

        var boxes = new List<Mp4Box>();
        var position = start;
        while (position + 8 <= end)
        {
            long size = BinaryPrimitives.ReadUInt32BigEndian(data.AsSpan(position));
            var header = 8;
            if (size == 1)
            {
                if (position + 16 > end)
                    break;
                size = (long)BinaryPrimitives.ReadUInt64BigEndian(data.AsSpan(position + 8));
                header = 16;
            }
            else if (size == 0)
            {
                size = end - position;
            }

            if (size < header || position + size > end)
                break;

            boxes.Add(
                new Mp4Box(
                    ReadType(data, position + 4),
                    position,
                    position + header,
                    position + (int)size
                )
            );
            position += (int)size;
        }
        return boxes;
    }

    /// <summary>
    /// Reads the init segment (ftyp + moov) and returns the audio track description.
    /// </summary>
    public static Mp4InitInfo ParseInit(byte[] init)
    {
        var root = new Mp4Box("root", 0, 0, init.Length);
        var moov =
            Child(init, root, "moov")
            ?? throw new InvalidDataException("Init segment has no moov box");

        Mp4Box? audio = null;
        foreach (var trak in ListBoxes(init, moov.Body, moov.End).Where(b => b.Type == "trak"))
        {
            var mdia = Child(init, trak, "mdia");
            var hdlr = mdia is { } m ? Child(init, m, "hdlr") : null;
            if (hdlr is { } h && ReadType(init, h.Body + 8) == "soun")
            {
                audio = trak;
                break;
            }
        }
        var track = audio ?? throw new InvalidDataException("No audio track in init segment");

        var tkhd =
            Child(init, track, "tkhd") ?? throw new InvalidDataException("Audio track has no tkhd");
        var trackId = ReadU32(init, tkhd.Body + (init[tkhd.Body] == 1 ? 20 : 12));

        var mdia2 =
            Child(init, track, "mdia") ?? throw new InvalidDataException("Audio track has no mdia");
        var mdhd =
            Child(init, mdia2, "mdhd") ?? throw new InvalidDataException("Audio track has no mdhd");
        var timescale = ReadU32(init, mdhd.Body + (init[mdhd.Body] == 1 ? 20 : 12));

        var minf = Child(init, mdia2, "minf");
        var stbl = minf is { } mi ? Child(init, mi, "stbl") : null;
        var stsd = stbl is { } sb ? Child(init, sb, "stsd") : null;
        if (stsd is not { } sd)
            throw new InvalidDataException("Init segment has no sample description");

        var entry = ListBoxes(init, sd.Body + 8, sd.End).FirstOrDefault();
        if (entry.Type != "mp4a")
            throw new NotSupportedException(
                $"Unsupported audio codec in MP4 ({(string.IsNullOrEmpty(entry.Type) ? "none" : entry.Type)})"
            );

        var channels = (int)ReadU16(init, entry.Body + 16);
        var sampleRate = (int)(ReadU32(init, entry.Body + 24) >> 16);

        var esdsBox =
            Child(init, new Mp4Box("entry", 0, entry.Body + 28, entry.End), "esds")
            ?? throw new InvalidDataException("mp4a entry has no esds box");
        var esds = init[esdsBox.Start..esdsBox.End];

        var mvex = Child(init, moov, "mvex");
        var trex = mvex is { } mx
            ? ListBoxes(init, mx.Body, mx.End)
                .FirstOrDefault(b => b.Type == "trex" && ReadU32(init, b.Body + 4) == trackId)
            : (Mp4Box?)null;

        return new Mp4InitInfo(
            trackId,
            timescale,
            sampleRate,
            channels,
            esds,
            trex is { } t ? ReadU32(init, t.Body + 12) : 0,
            trex is { } t2 ? ReadU32(init, t2.Body + 16) : 0
        );
    }

    /// <summary>
    /// Extracts the audio samples from one media segment (one or more moof + mdat pairs).
    /// </summary>
    public static List<AudioSample> ParseFragmentSamples(byte[] segment, Mp4InitInfo info)
    {
        var samples = new List<AudioSample>();

        foreach (var moof in ListBoxes(segment).Where(b => b.Type == "moof"))
        {
            foreach (
                var traf in ListBoxes(segment, moof.Body, moof.End).Where(b => b.Type == "traf")
            )
            {
                long baseOffset = moof.Start;
                var defaultDuration = info.DefaultDuration;
                var defaultSize = info.DefaultSize;
                var trackId = info.TrackId;

                if (Child(segment, traf, "tfhd") is { } tfhd)
                {
                    var flags = ReadU32(segment, tfhd.Body) & 0xffffff;
                    var p = tfhd.Body + 4;
                    trackId = ReadU32(segment, p);
                    p += 4;
                    if ((flags & 0x1) != 0)
                    {
                        baseOffset = (long)BinaryPrimitives.ReadUInt64BigEndian(segment.AsSpan(p));
                        p += 8;
                    }
                    if ((flags & 0x2) != 0)
                        p += 4; // sample description index
                    if ((flags & 0x8) != 0)
                    {
                        defaultDuration = ReadU32(segment, p);
                        p += 4;
                    }
                    if ((flags & 0x10) != 0)
                    {
                        defaultSize = ReadU32(segment, p);
                    }
                }
                if (trackId != info.TrackId)
                    continue;

                long next = baseOffset;
                foreach (
                    var trun in ListBoxes(segment, traf.Body, traf.End).Where(b => b.Type == "trun")
                )
                {
                    var flags = ReadU32(segment, trun.Body) & 0xffffff;
                    var p = trun.Body + 4;
                    var count = ReadU32(segment, p);
                    p += 4;
                    if ((flags & 0x1) != 0)
                    {
                        next = baseOffset + BinaryPrimitives.ReadInt32BigEndian(segment.AsSpan(p));
                        p += 4;
                    }
                    if ((flags & 0x4) != 0)
                        p += 4; // first sample flags

                    for (var i = 0; i < count; i++)
                    {
                        var duration = defaultDuration;
                        var size = defaultSize;
                        if ((flags & 0x100) != 0)
                        {
                            duration = ReadU32(segment, p);
                            p += 4;
                        }
                        if ((flags & 0x200) != 0)
                        {
                            size = ReadU32(segment, p);
                            p += 4;
                        }
                        if ((flags & 0x400) != 0)
                            p += 4; // sample flags
                        if ((flags & 0x800) != 0)
                            p += 4; // composition time offset

                        if (size == 0 || duration == 0 || next + size > segment.Length)
                            throw new InvalidDataException(
                                "Malformed fragment: bad sample size or duration"
                            );

                        samples.Add(
                            new AudioSample(
                                new ReadOnlyMemory<byte>(segment, (int)next, (int)size),
                                duration
                            )
                        );
                        next += size;
                    }
                }
            }
        }
        return samples;
    }

    private static string ReadType(byte[] data, int offset) =>
        Encoding.Latin1.GetString(data, offset, 4);

    private static uint ReadU32(byte[] data, int offset) =>
        BinaryPrimitives.ReadUInt32BigEndian(data.AsSpan(offset));

    private static ushort ReadU16(byte[] data, int offset) =>
        BinaryPrimitives.ReadUInt16BigEndian(data.AsSpan(offset));

    private static Mp4Box? Child(byte[] data, Mp4Box parent, string type)
    {
        foreach (var box in ListBoxes(data, parent.Body, parent.End))
        {
            if (box.Type == type)
                return box;
        }
        return null;
    }
}
