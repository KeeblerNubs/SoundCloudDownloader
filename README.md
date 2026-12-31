# SoundCloudDownloader

![Made in Guyana](https://img.shields.io/badge/made_in-guyana-ffd700.svg?labelColor=0057b7)
[![Release](https://img.shields.io/github/release/KeeblerNubs/SoundCloudDownloader.svg)](https://github.com/KeeblerNubs/SoundCloudDownloader/releases)

> 🟡 **Project status**: maintenance mode

**SoundCloudDownloader** is an application that lets you download tracks from Soundcloud.
You can copy-paste URL of any track or playlist and download it directly to a format of your choice.

This application uses [**SoundCloudExplode**](https://github.com/jerry08/SoundCloudExplode) under the hood to interact with Soundcloud.

## Download

- 🟢 **[Stable release](https://github.com/KeeblerNubs/SoundCloudDownloader/releases/latest)**

Each release includes:

- **Windows 10 and 11:** `SoundCloudDownloader-<version>-Setup-x64.exe` (installer, recommended). Zips are also provided for `win-x64`, `win-arm64` and `win-x86`.
- **macOS:** `SoundCloudDownloader-<version>-osx-arm64.dmg` (Apple Silicon) or `...-osx-x64.dmg` (Intel). Open the DMG and drag the app to Applications. Zips are also provided.
- **Linux:** `SoundCloudDownloader.linux-x64.zip`

### macOS first launch

The macOS app is ad-hoc signed but not notarized by Apple, so the first launch needs one extra step:

1. Drag **SoundCloudDownloader** to Applications.
2. Open it. macOS says it can't be verified. Click **Done**.
3. Open **System Settings → Privacy & Security**, scroll to the message about SoundCloudDownloader, and click **Open Anyway**. Confirm once.

If macOS still says the app is damaged, run this in Terminal and open the app again:

```bash
xattr -dr com.apple.quarantine /Applications/SoundCloudDownloader.app
```


## Features

- Download tracks by URL
- Download tracks from playlists
- Download as M4A (AAC) with full tags for VirtualDJ; tracks without an AAC stream are saved as MP3 with the same tags
- Automatically inject media tags

## Screenshots

![list](.assets/list.png)
![single](.assets/single.png)
![multiple](.assets/multiple.png)

**This project was inspired by [YoutubeDownloader](https://github.com/Tyrrrz/YoutubeDownloader).**
