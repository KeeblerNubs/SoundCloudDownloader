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
- **macOS:** `SoundCloudDownloader-<version>-osx-universal.dmg` (Universal — Apple Silicon and Intel). Open the DMG, drag the app to Applications, and follow `HOW TO OPEN.txt` inside the DMG. Zips are also provided for `osx-arm64` and `osx-x64`.
- **Linux:** `SoundCloudDownloader.linux-x64.zip`

### macOS first launch

The macOS app is ad-hoc signed, not signed with a paid Apple Developer ID or notarized, so macOS quarantines downloads from a browser. After dragging `SoundCloudDownloader.app` to Applications, open Terminal and run:

```bash
xattr -dr com.apple.quarantine /Applications/SoundCloudDownloader.app
```

Then open the app normally. If macOS still reports it as damaged (for example on older releases), also re-sign it locally:

```bash
codesign --force --deep --sign - /Applications/SoundCloudDownloader.app
```

If you used one of the zips instead, unzip it, run `chmod +x SoundCloudDownloader`, then the same `xattr` command on the folder. On macOS, settings are stored at `~/Library/Application Support/SoundCloudDownloader/Settings.dat`.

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
