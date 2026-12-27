using System;
using System.Collections.Generic;
using System.IO;

namespace SoundCloudDownloader.Core.Mp4;

public sealed record AacConfig(int ObjectType, int SamplingIndex, int SampleRate, int Channels);

public sealed record AdtsResult(List<ReadOnlyMemory<byte>> Frames, AacConfig? Config);

/// <summary>
/// Extracts raw AAC access units from ADTS streams and MPEG-TS segments.
/// </summary>
public static class AacStream
{
    public const uint FrameSamples = 1024;

    private const int TsPacketSize = 188;
    private const byte PmtStreamTypeAacAdts = 0x0f;

    private static readonly int[] SampleRates =
    [
        96000,
        88200,
        64000,
        48000,
        44100,
        32000,
        24000,
        22050,
        16000,
        12000,
        11025,
        8000,
        7350,
    ];

    /// <summary>Splits an ADTS byte stream into raw AAC frames.</summary>
    public static AdtsResult ParseAdts(byte[] data)
    {
        var frames = new List<ReadOnlyMemory<byte>>();
        AacConfig? config = null;
        var p = 0;
        while (p + 7 <= data.Length)
        {
            // Syncword 0xFFF with layer bits 00.
            if (data[p] != 0xff || (data[p + 1] & 0xf6) != 0xf0)
            {
                p++;
                continue;
            }

            var headerSize = (data[p + 1] & 1) != 0 ? 7 : 9; // low bit set means no CRC
            var frameLength =
                ((data[p + 3] & 0x03) << 11) | (data[p + 4] << 3) | (data[p + 5] >> 5);
            if (frameLength < headerSize || p + frameLength > data.Length)
                break;

            if (config is null)
            {
                var profile = data[p + 2] >> 6;
                var samplingIndex = (data[p + 2] >> 2) & 0x0f;
                var channels = ((data[p + 2] & 0x01) << 2) | (data[p + 3] >> 6);
                if (samplingIndex >= SampleRates.Length)
                    throw new InvalidDataException($"Invalid ADTS sampling index {samplingIndex}");
                if (channels == 0)
                    throw new NotSupportedException(
                        "ADTS program config elements are not supported"
                    );

                config = new AacConfig(
                    profile + 1,
                    samplingIndex,
                    SampleRates[samplingIndex],
                    channels
                );
            }

            frames.Add(new ReadOnlyMemory<byte>(data, p + headerSize, frameLength - headerSize));
            p += frameLength;
        }
        return new AdtsResult(frames, config);
    }

    /// <summary>Demuxes the AAC elementary stream from an MPEG-TS segment.</summary>
    public static AdtsResult DemuxTs(byte[] bytes)
    {
        int? pmtPid = null;
        int? audioPid = null;
        var pes = new Dictionary<int, List<ReadOnlyMemory<byte>>>();

        for (var off = 0; off + TsPacketSize <= bytes.Length; off += TsPacketSize)
        {
            if (bytes[off] != 0x47)
                continue;

            var pusi = (bytes[off + 1] & 0x40) != 0;
            var pid = ((bytes[off + 1] & 0x1f) << 8) | bytes[off + 2];
            var control = (bytes[off + 3] >> 4) & 0x03;

            var start = off + 4;
            if ((control & 0x2) != 0)
                start += 1 + bytes[start]; // adaptation field
            if ((control & 0x1) == 0 || start >= off + TsPacketSize)
                continue;

            var payload = new ReadOnlyMemory<byte>(bytes, start, off + TsPacketSize - start);
            if (pid == 0)
            {
                if (pmtPid is null && pusi)
                    pmtPid = ParsePat(payload.Span);
            }
            else if (pmtPid is { } pmt && pid == pmt)
            {
                if (audioPid is null && pusi)
                    audioPid = ParsePmt(payload.Span);
            }
            else
            {
                if (!pes.TryGetValue(pid, out var chunks))
                {
                    chunks = [];
                    pes[pid] = chunks;
                }

                var data = payload;
                if (
                    pusi
                    && payload.Length >= 9
                    && payload.Span[0] == 0
                    && payload.Span[1] == 0
                    && payload.Span[2] == 1
                )
                {
                    // Strip the PES header.
                    var headerLength = 9 + payload.Span[8];
                    if (headerLength < payload.Length)
                        data = payload[headerLength..];
                }
                chunks.Add(data);
            }
        }

        if (audioPid is { } chosen && pes.TryGetValue(chosen, out var audioChunks))
        {
            var result = ParseAdts(Concat(audioChunks));
            if (result.Frames.Count > 0)
                return result;
        }

        // No PMT found: fall back to whichever PID carries ADTS frames.
        foreach (var chunks in pes.Values)
        {
            var result = ParseAdts(Concat(chunks));
            if (result.Frames.Count > 0)
                return result;
        }

        throw new InvalidDataException("No AAC audio found in MPEG-TS segment");
    }

    private static int? ParsePat(ReadOnlySpan<byte> payload)
    {
        var s = 1 + payload[0]; // skip the pointer field
        var sectionLength = ((payload[s + 1] & 0x0f) << 8) | payload[s + 2];
        var end = Math.Min(payload.Length, s + 3 + sectionLength - 4);
        for (var i = s + 8; i + 4 <= end; i += 4)
        {
            var programNumber = (payload[i] << 8) | payload[i + 1];
            if (programNumber != 0)
                return ((payload[i + 2] & 0x1f) << 8) | payload[i + 3];
        }
        return null;
    }

    private static int? ParsePmt(ReadOnlySpan<byte> payload)
    {
        var s = 1 + payload[0];
        var sectionLength = ((payload[s + 1] & 0x0f) << 8) | payload[s + 2];
        var programInfoLength = ((payload[s + 10] & 0x0f) << 8) | payload[s + 11];
        var end = Math.Min(payload.Length, s + 3 + sectionLength - 4);
        var i = s + 12 + programInfoLength;
        while (i + 5 <= end)
        {
            var streamType = payload[i];
            var pid = ((payload[i + 1] & 0x1f) << 8) | payload[i + 2];
            var infoLength = ((payload[i + 3] & 0x0f) << 8) | payload[i + 4];
            if (streamType == PmtStreamTypeAacAdts)
                return pid;
            i += 5 + infoLength;
        }
        return null;
    }

    private static byte[] Concat(List<ReadOnlyMemory<byte>> parts)
    {
        var total = 0;
        foreach (var part in parts)
            total += part.Length;

        var result = new byte[total];
        var offset = 0;
        foreach (var part in parts)
        {
            part.Span.CopyTo(result.AsSpan(offset));
            offset += part.Length;
        }
        return result;
    }
}
