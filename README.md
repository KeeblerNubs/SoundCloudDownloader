# SoundCloudDownloader

![Made in Guyana](https://img.shields.io/badge/made_in-guyana-ffd700.svg?labelColor=0057b7)
[![Release](https://img.shields.io/github/release/KeeblerNubs/SoundCloudDownloader.svg)](https://github.com/KeeblerNubs/SoundCloudDownloader/releases)

> 🟡 **Project status**: maintenance mode

**SoundCloudDownloader** is an application that lets you download tracks from Soundcloud.
You can copy-paste URL of any track or playlist and download it directly to a format of your choice.

This application uses [**SoundCloudExplode**](https://github.com/jerry08/SoundCloudExplode) under the hood to interact with Soundcloud.

## Download

- 🟢 **[Stable release](https://github.com/KeeblerNubs/SoundCloudDownloader/releases/latest)**

Each release includes zips for:

- Windows 10 and 11: `SoundCloudDownloader.win-x64.zip` (most PCs), `win-arm64`, `win-x86`
- Linux: `SoundCloudDownloader.linux-x64.zip`
- macOS: `SoundCloudDownloader.osx-arm64.zip` (Apple Silicon) and `SoundCloudDownloader.osx-x64.zip` (Intel)

### macOS first launch

The macOS app is not signed or notarized, so macOS blocks it the first time. To open it:

1. Unzip the file and open Terminal in that folder.
2. Run `chmod +x SoundCloudDownloader` and then `xattr -dr com.apple.quarantine .`
3. Start it with `./SoundCloudDownloader`, or right-click the file, choose **Open**, and confirm.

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
