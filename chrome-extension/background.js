// Service worker: resolves the track, downloads its AAC HLS stream, builds the M4A and saves it.
import {
  resolveTrack,
  pickAacTranscoding,
  getPlaylistUrl,
  tagsFromTrack,
  artworkUrl,
  fetchBytes,
  fetchOk,
  fileNameFor,
} from './lib/soundcloud.js';
import { parseMediaPlaylist } from './lib/hls.js';
import { remux } from './lib/remux.js';
import { buildM4a } from './lib/mp4-writer.js';

const SEGMENT_CONCURRENCY = 6;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'download') return false;

  const tabId = sender.tab?.id;
  const progress = (text) => {
    if (tabId !== undefined) chrome.tabs.sendMessage(tabId, { type: 'status', text }).catch(() => {});
  };

  downloadTrack(message.pageUrl, message.clientId, progress)
    .then((result) => sendResponse({ ok: true, ...result }))
    .catch((error) => sendResponse({ ok: false, error: error?.message ?? String(error) }));
  return true; // keep the channel open for the async response
});

async function downloadTrack(pageUrl, clientId, progress) {
  if (!clientId) {
    throw new Error('No SoundCloud client id found on this page. Reload the track and try again.');
  }

  progress('Resolving track…');
  const track = await resolveTrack(pageUrl, clientId);
  const transcoding = pickAacTranscoding(track);
  if (!transcoding) {
    throw new Error('This track has no AAC stream, so an .m4a file cannot be made from it');
  }

  const playlistUrl = await getPlaylistUrl(transcoding, track, clientId);
  const playlistText = await (await fetchOk(playlistUrl, 'Playlist request')).text();
  const playlist = parseMediaPlaylist(playlistText, playlistUrl);

  const init = playlist.initUrl ? await fetchBytes(playlist.initUrl) : null;
  const segments = await mapWithLimit(playlist.segments, SEGMENT_CONCURRENCY, async (segment, index, done) => {
    const bytes = await fetchBytes(segment.url);
    progress(`Downloading audio ${done()}/${playlist.segments.length}…`);
    return bytes;
  });

  progress('Building M4A…');
  const audio = remux({ init, segments });
  const tags = tagsFromTrack(track);
  const artUrl = artworkUrl(track);
  const artwork = artUrl ? await fetchBytes(artUrl).catch(() => null) : null;
  const bytes = buildM4a({ ...audio, tags, artwork });

  const filename = `${fileNameFor(tags)}.m4a`;
  progress('Saving…');
  await saveBytes(bytes, filename);
  return { filename };
}

// Runs fn over items with at most `limit` requests in flight. Results keep input order.
async function mapWithLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  let completed = 0;
  const done = () => ++completed;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index, done);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

// chrome.downloads needs a URL, and service workers cannot create blob URLs,
// so the bytes go to an offscreen document that makes the blob URL.
async function saveBytes(bytes, filename) {
  if (!(await chrome.offscreen.hasDocument())) {
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['BLOBS'],
      justification: 'Create a blob URL for the generated M4A file so chrome.downloads can save it.',
    });
  }

  // One runtime message is capped at 64 MiB, so send the file in chunks.
  // slice() copies only the range; a subarray would clone the whole buffer each time.
  const id = crypto.randomUUID();
  for (let start = 0; start < bytes.byteLength; start += CHUNK_BYTES) {
    await chrome.runtime.sendMessage({
      target: 'offscreen',
      type: 'chunk',
      id,
      bytes: bytes.slice(start, start + CHUNK_BYTES),
    });
  }

  const response = await chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'makeBlobUrl',
    id,
    mimeType: 'audio/mp4',
  });
  if (!response?.url) throw new Error(response?.error ?? 'could not prepare the file for saving');
  await chrome.downloads.download({ url: response.url, filename, saveAs: false, conflictAction: 'uniquify' });
}

const CHUNK_BYTES = 16 * 1024 * 1024;
