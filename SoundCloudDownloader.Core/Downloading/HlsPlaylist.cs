using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;

namespace SoundCloudDownloader.Core.Downloading;

/// <summary>
/// An HLS media playlist: optional init segment plus media segments, all absolute URLs.
/// </summary>
public sealed record HlsPlaylist(Uri? InitUri, IReadOnlyList<Uri> Segments)
{
    public static HlsPlaylist Parse(string text, Uri baseUri)
    {
        var lines = text.Split('\n')
            .Select(line => line.Trim())
            .Where(line => line.Length > 0)
            .ToList();

        if (lines.Count == 0 || lines[0] != "#EXTM3U")
            throw new FormatException("Not an HLS playlist");
        if (lines.Any(line => line.StartsWith("#EXT-X-STREAM-INF", StringComparison.Ordinal)))
            throw new FormatException("Expected a media playlist but got a master playlist");

        Uri? initUri = null;
        var segments = new List<Uri>();
        foreach (var line in lines)
        {
            if (line.StartsWith("#EXT-X-KEY", StringComparison.Ordinal))
            {
                // METHOD is an unquoted enumerated value, e.g. METHOD=AES-128.
                var method = Regex.Match(line, "METHOD=([A-Za-z0-9-]+)") is { Success: true } m
                    ? m.Groups[1].Value
                    : null;
                if (method is not null && method != "NONE")
                    throw new NotSupportedException(
                        $"Encrypted HLS stream ({method}) is not supported"
                    );
            }
            else if (line.StartsWith("#EXT-X-MAP", StringComparison.Ordinal))
            {
                if (line.Contains("BYTERANGE", StringComparison.Ordinal))
                    throw new NotSupportedException("Byte-range init segments are not supported");
                initUri = Resolve(
                    Attribute(line, "URI") ?? throw new FormatException("EXT-X-MAP has no URI"),
                    baseUri
                );
            }
            else if (line.StartsWith("#EXT-X-BYTERANGE", StringComparison.Ordinal))
            {
                throw new NotSupportedException("Byte-range segments are not supported");
            }
            else if (!line.StartsWith('#'))
            {
                segments.Add(Resolve(line, baseUri));
            }
        }

        if (segments.Count == 0)
            throw new FormatException("Playlist has no media segments");

        return new HlsPlaylist(initUri, segments);
    }

    private static string? Attribute(string line, string name)
    {
        var match = Regex.Match(line, $"{name}=\"([^\"]*)\"");
        return match.Success ? match.Groups[1].Value : null;
    }

    // Segment URIs can be relative and depend on the playlist's signed query string.
    private static Uri Resolve(string uri, Uri baseUri)
    {
        var url = new Uri(baseUri, uri);
        if (url.Query.Length == 0 && baseUri.Query.Length > 0 && url.Host == baseUri.Host)
        {
            var builder = new UriBuilder(url) { Query = baseUri.Query.TrimStart('?') };
            url = builder.Uri;
        }
        return url;
    }
}
