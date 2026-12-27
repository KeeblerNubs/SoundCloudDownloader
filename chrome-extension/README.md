# SoundCloud → VirtualDJ (M4A) Chrome extension

Adds a **⬇ M4A for VirtualDJ** button to SoundCloud track pages. Clicking it saves the
track as an `.m4a` (AAC) file named `Artist - Title.m4a`, with tags and cover art embedded
so VirtualDJ shows them in the browser and deck.

## Install (unpacked)

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select this `chrome-extension` folder.
3. Open any SoundCloud track page (`https://soundcloud.com/<artist>/<track>`) and click the button.
   The file is saved to your Downloads folder.

## What goes into the file

| Tag (M4A atom)      | Source                                              |
|---------------------|-----------------------------------------------------|
| Title (`©nam`)      | track title                                         |
| Artist (`©ART`)     | `publisher_metadata.artist`, else uploader name     |
| Album (`©alb`)      | `publisher_metadata.album_title`                    |
| Genre (`©gen`)      | track genre                                         |
| Year (`©day`)       | `publisher_metadata.release_year`, else upload year |
| Comment (`©cmt`)    | track permalink                                     |
| Description (`desc`)| track description                                   |
| BPM (`tmpo`)        | track `bpm`, when SoundCloud provides it            |
| ISRC (freeform)     | `publisher_metadata.isrc`, when present             |
| Initial key (freeform) | `key_signature`, when present (plain text, e.g. "A minor") |
| Cover art (`covr`)  | artwork at 500×500                                  |

Fields SoundCloud does not provide are left out. VirtualDJ analyses BPM and key itself when they are missing.

The file is a flat, faststart MP4 with the AAC audio copied as-is from SoundCloud's AAC stream.
Nothing is re-encoded, so quality matches the source stream (typically 160–256 kbps).

## How it works

1. The content script reads SoundCloud's public `client_id` from the page's own API requests.
2. The service worker resolves the track through `api-v2.soundcloud.com` and picks the best
   full-length AAC HLS stream. Tracks with only MP3 streams are refused, since they cannot become M4A.
3. It downloads the HLS playlist and segments, then remuxes them:
   - fragmented MP4 segments (init + `moof`/`mdat`),
   - MPEG-TS segments (AAC demuxed from PES/ADTS),
   - raw ADTS.
4. It writes the M4A (`lib/mp4-writer.js`), and an offscreen document turns the bytes into a blob URL for `chrome.downloads`.

## Limits

- Encrypted HLS streams (AES-128 / DRM) and byte-range playlists are rejected with a clear message.
- Previews (`snipped` transcodings) are refused rather than saved as if they were full tracks.
- Very long tracks are held in memory; a multi-hour mix may hit memory limits.
- This relies on SoundCloud's current web API (`api-v2`), which SoundCloud can change without notice.

## Tests

```bash
cd chrome-extension
npm test
```

Unit tests cover the parsers and tag mapping. Integration tests generate AAC with `ffmpeg`
(ADTS, MPEG-TS, fragmented MP4), remux it, and check that the decoded PCM matches the source
exactly and that `ffprobe` reads the tags and cover art. They are skipped if ffmpeg is not installed.

The live SoundCloud path (API lookup and stream download) has not been exercised against
soundcloud.com in this development environment, which cannot reach that site. Verify it on a real track before relying on it.
