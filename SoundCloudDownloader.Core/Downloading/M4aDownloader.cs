using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Gress;
using SoundCloudDownloader.Core.Mp4;
using SoundCloudDownloader.Core.Utils;
using SoundCloudExplode.Tracks;

namespace SoundCloudDownloader.Core.Downloading;

/// <summary>
/// Downloads a track's AAC HLS stream and saves it as a tagged .m4a file.
/// </summary>
internal static class M4aDownloader
{
    private const int SegmentConcurrency = 6;

    public static async Task DownloadAsync(
        string filePath,
        Track track,
        string clientId,
        IProgress<Percentage>? progress,
        CancellationToken cancellationToken
    )
    {
        var transcoding =
            PickAacTranscoding(track)
            ?? throw new InvalidOperationException(
                "This track has no AAC stream, so an .m4a file cannot be made from it"
            );

        var playlistUrl = await GetPlaylistUrlAsync(transcoding, clientId, cancellationToken);
        var playlistText = await Http.Client.GetStringAsync(playlistUrl, cancellationToken);
        var playlist = HlsPlaylist.Parse(playlistText, playlistUrl);

        progress?.Report(Percentage.FromFraction(0));
        var init = playlist.InitUri is { } initUri
            ? await Http.Client.GetByteArrayAsync(initUri, cancellationToken)
            : null;

        var count = playlist.Segments.Count;
        var segments = new byte[count][];
        var completed = 0;
        await Parallel.ForEachAsync(
            Enumerable.Range(0, count),
            new ParallelOptions
            {
                MaxDegreeOfParallelism = SegmentConcurrency,
                CancellationToken = cancellationToken,
            },
            async (index, token) =>
            {
                segments[index] = await Http.Client.GetByteArrayAsync(
                    playlist.Segments[index],
                    token
                );
                var done = Interlocked.Increment(ref completed);
                progress?.Report(Percentage.FromFraction(1.0 * done / count));
            }
        );

        var content = Remuxer.Remux(init, segments);
        content.Tags = TagsFrom(track);
        content.Artwork = await FetchArtworkAsync(track, cancellationToken);

        await File.WriteAllBytesAsync(filePath, M4aWriter.Build(content), cancellationToken);
    }

    // Full-length AAC HLS stream with the highest bitrate. Null when the track has no AAC stream.
    private static Transcoding? PickAacTranscoding(Track track)
    {
        IEnumerable<Transcoding> all = track.Media?.Transcodings ?? Enumerable.Empty<Transcoding>();
        var aac = all.Where(t =>
                string.Equals(t.Format?.Protocol, "hls", StringComparison.OrdinalIgnoreCase)
                && Regex.IsMatch(
                    $"{t.Preset} {t.Format?.MimeType}",
                    "aac|mp4a|m4a",
                    RegexOptions.IgnoreCase
                )
            )
            .ToList();
        if (aac.Count == 0)
            return null;

        var full = aac.Where(t => !t.Snipped).ToList();
        if (full.Count == 0)
            throw new InvalidOperationException("Only a preview of this track is available");

        return full.MaxBy(Bitrate);
    }

    private static int Bitrate(Transcoding transcoding)
    {
        var match = Regex.Match(transcoding.Preset ?? string.Empty, @"(\d+)k");
        return match.Success ? int.Parse(match.Groups[1].Value, CultureInfo.InvariantCulture) : 0;
    }

    private static async Task<Uri> GetPlaylistUrlAsync(
        Transcoding transcoding,
        string clientId,
        CancellationToken cancellationToken
    )
    {
        var transcodingUrl =
            transcoding.Url ?? throw new InvalidDataException("Transcoding has no URL");
        var separator = transcodingUrl.Query.Length > 0 ? "&" : "?";
        var url = $"{transcodingUrl}{separator}client_id={Uri.EscapeDataString(clientId)}";

        using var response = await Http.Client.GetAsync(url, cancellationToken);
        response.EnsureSuccessStatusCode();

        await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
        using var document = await JsonDocument.ParseAsync(
            stream,
            cancellationToken: cancellationToken
        );
        if (
            !document.RootElement.TryGetProperty("url", out var urlElement)
            || urlElement.GetString() is not { } value
        )
            throw new InvalidDataException("SoundCloud did not return a stream URL");

        return new Uri(value);
    }

    private static M4aTags TagsFrom(Track track) =>
        new()
        {
            Title = track.Title,
            Artist = track.PublisherMetadata?.Artist ?? track.User?.Username,
            Album = track.PlaylistName,
            Genre = track.Genre,
            Year = track.CreatedAt.Year.ToString(CultureInfo.InvariantCulture),
            Comment = track.PermalinkUrl?.ToString(),
            Description = track.Description,
        };

    private static async Task<byte[]?> FetchArtworkAsync(
        Track track,
        CancellationToken cancellationToken
    )
    {
        var url = track.ArtworkUrl?.ToString();
        if (url is null)
            return null;

        // Same size the Chrome extension uses; artwork is optional, so failures are ignored.
        url = Regex.Replace(url, @"-(large|small|original|t\d+x\d+)\.", "-t500x500.");
        try
        {
            return await Http.Client.GetByteArrayAsync(url, cancellationToken);
        }
        catch (Exception) when (!cancellationToken.IsCancellationRequested)
        {
            return null;
        }
    }
}
