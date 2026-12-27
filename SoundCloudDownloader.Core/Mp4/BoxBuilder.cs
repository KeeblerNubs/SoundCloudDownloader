using System;
using System.Buffers.Binary;
using System.Collections.Generic;
using System.Text;

namespace SoundCloudDownloader.Core.Mp4;

/// <summary>
/// Helpers for writing big-endian ISO base media (MP4) boxes.
/// </summary>
public static class BoxBuilder
{
    public static byte[] Concat(params byte[][] parts)
    {
        var total = 0;
        foreach (var part in parts)
            total += part.Length;

        var result = new byte[total];
        var offset = 0;
        foreach (var part in parts)
        {
            part.CopyTo(result, offset);
            offset += part.Length;
        }

        return result;
    }

    // Latin-1 maps each character to one byte, so "\u00a9nam" yields the 0xA9 byte of an iTunes ©nam atom.
    public static byte[] Fourcc(string type) => Encoding.Latin1.GetBytes(type);

    public static byte[] U16(int value)
    {
        var result = new byte[2];
        BinaryPrimitives.WriteUInt16BigEndian(result, (ushort)value);
        return result;
    }

    public static byte[] U32(uint value)
    {
        var result = new byte[4];
        BinaryPrimitives.WriteUInt32BigEndian(result, value);
        return result;
    }

    public static byte[] Utf8(string text) => Encoding.UTF8.GetBytes(text);

    public static byte[] Zeros(int length) => new byte[length];

    public static byte[] PackU32(IEnumerable<uint> values)
    {
        var list = new List<uint>(values);
        var result = new byte[list.Count * 4];
        for (var i = 0; i < list.Count; i++)
            BinaryPrimitives.WriteUInt32BigEndian(result.AsSpan(i * 4), list[i]);
        return result;
    }

    public static byte[] Make(string type, params byte[][] payloads)
    {
        var body = Concat(payloads);
        var result = new byte[8 + body.Length];
        BinaryPrimitives.WriteUInt32BigEndian(result, (uint)result.Length);
        Fourcc(type).CopyTo(result, 4);
        body.CopyTo(result, 8);
        return result;
    }

    public static byte[] FullBox(string type, byte version, uint flags, params byte[][] payloads)
    {
        var header = new byte[] { version, (byte)(flags >> 16), (byte)(flags >> 8), (byte)flags };
        return Make(type, [header, .. payloads]);
    }
}
