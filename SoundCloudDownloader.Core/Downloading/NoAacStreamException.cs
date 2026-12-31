using System;

namespace SoundCloudDownloader.Core.Downloading;

/// <summary>
/// The track has no AAC stream, so it cannot be saved as M4A.
/// </summary>
public sealed class NoAacStreamException(string message) : InvalidOperationException(message);
