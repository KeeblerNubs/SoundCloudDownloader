using System;
using System.IO;
using System.Text.Json.Serialization;
using Cogwheel;
using CommunityToolkit.Mvvm.ComponentModel;
using SoundCloudDownloader.Framework;

namespace SoundCloudDownloader.Services;

[INotifyPropertyChanged]
public partial class SettingsService() : SettingsBase(GetFilePath(), SerializerContext.Default)
{
    private static string GetFilePath()
    {
        if (!OperatingSystem.IsMacOS())
            return Path.Combine(AppContext.BaseDirectory, "Settings.dat");

        var homeDir = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        if (string.IsNullOrWhiteSpace(homeDir))
            return Path.Combine(AppContext.BaseDirectory, "Settings.dat");

        var dir = Path.Combine(homeDir, "Library", "Application Support", "SoundCloudDownloader");
        Directory.CreateDirectory(dir);
        return Path.Combine(dir, "Settings.dat");
    }

    [ObservableProperty]
    public partial ThemeVariant Theme { get; set; }

    [ObservableProperty]
    public partial bool IsAutoUpdateEnabled { get; set; } = true;

    [ObservableProperty]
    public partial bool ShouldInjectTags { get; set; } = true;

    [ObservableProperty]
    public partial bool ShouldSkipExistingFiles { get; set; }

    [ObservableProperty]
    public partial string FileNameTemplate { get; set; } = "$title";

    [ObservableProperty]
    public partial int ParallelLimit { get; set; } = 5;

    [ObservableProperty]
    public partial string LastContainer { get; set; } = "M4a";
}

public partial class SettingsService
{
    [JsonSerializable(typeof(SettingsService))]
    private partial class SerializerContext : JsonSerializerContext;
}
