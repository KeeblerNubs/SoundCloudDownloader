using System;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using Gress;
using SoundCloudExplode;
using SoundCloudExplode.Tracks;

namespace SoundCloudDownloader.Core.Downloading;

public class TrackDownloader(string? clientId)
{
    private readonly SoundCloudClient _soundcloud = new(clientId ?? string.Empty);
    private readonly string _clientId = clientId ?? string.Empty;

    public async Task DownloadAsync(
        string filePath,
        Track track,
        IProgress<Percentage>? progress = null,
        CancellationToken cancellationToken = default
    )
    {
        var dirPath = Path.GetDirectoryName(filePath);
        if (!string.IsNullOrWhiteSpace(dirPath))
            Directory.CreateDirectory(dirPath);

        // M4A needs the AAC stream and our own remux, so it bypasses the library's MP3 download.
        if (Path.GetExtension(filePath).Equals(".m4a", StringComparison.OrdinalIgnoreCase))
        {
            await M4aDownloader.DownloadAsync(
                filePath,
                track,
                _clientId,
                progress,
                cancellationToken
            );
            return;
        }

        await _soundcloud.DownloadAsync(
            track,
            filePath,
            progress?.ToDoubleBased(),
            null,
            cancellationToken
        );
    }
}
