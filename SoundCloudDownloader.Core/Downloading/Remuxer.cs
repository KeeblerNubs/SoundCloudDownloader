using System;
using System.Collections.Generic;
using System.IO;
using SoundCloudDownloader.Core.Mp4;

namespace SoundCloudDownloader.Core.Downloading;

/// <summary>
/// Turns downloaded HLS media segments into one list of raw AAC samples.
/// </summary>
public static class Remuxer
{
    public enum SegmentKind
    {
        MpegTs,
        Adts,
        FragmentedMp4,
    }

    public static SegmentKind DetectKind(byte[] segment)
    {
        if (segment.Length >= 189 && segment[0] == 0x47 && segment[188] == 0x47)
            return SegmentKind.MpegTs;
        if (segment.Length >= 2 && segment[0] == 0xff && (segment[1] & 0xf0) == 0xf0)
            return SegmentKind.Adts;
        return SegmentKind.FragmentedMp4;
    }

    /// <summary>
    /// Builds the audio content (samples and codec config). Tags and artwork are left for the caller.
    /// </summary>
    public static M4aContent Remux(byte[]? init, IReadOnlyList<byte[]> segments)
    {
        if (segments.Count == 0)
            throw new InvalidDataException("No media segments were downloaded");

        var kind = DetectKind(segments[0]);
        if (kind == SegmentKind.FragmentedMp4)
        {
            if (init is null)
                throw new InvalidDataException("Fragmented MP4 segments need an init segment");

            var info = Mp4Reader.ParseInit(init);
            var samples = new List<AudioSample>();
            foreach (var segment in segments)
                samples.AddRange(Mp4Reader.ParseFragmentSamples(segment, info));

            return new M4aContent
            {
                Samples = samples,
                Timescale = info.Timescale,
                SampleRate = info.SampleRate,
                Channels = info.Channels,
                Esds = info.Esds,
            };
        }

        var adtsSamples = new List<AudioSample>();
        AacConfig? config = null;
        foreach (var segment in segments)
        {
            var parsed =
                kind == SegmentKind.MpegTs
                    ? AacStream.DemuxTs(segment)
                    : AacStream.ParseAdts(segment);
            config ??= parsed.Config;
            foreach (var frame in parsed.Frames)
                adtsSamples.Add(new AudioSample(frame, AacStream.FrameSamples));
        }

        if (config is null)
            throw new InvalidDataException("No AAC frames found in media segments");

        return new M4aContent
        {
            Samples = adtsSamples,
            Timescale = (uint)config.SampleRate,
            SampleRate = config.SampleRate,
            Channels = config.Channels,
            Asc = M4aWriter.BuildAsc(config.ObjectType, config.SamplingIndex, config.Channels),
        };
    }
}
