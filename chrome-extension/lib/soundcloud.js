// SoundCloud API helpers: track lookup, stream selection and tag mapping.

export const API_BASE = 'https://api-v2.soundcloud.com';

export async function fetchOk(url, what = 'Request') {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${what} failed with HTTP ${response.status}`);
  return response;
}

export async function fetchBytes(url) {
  const response = await fetchOk(url, 'Download');
  return new Uint8Array(await response.arrayBuffer());
}

async function fetchJson(url, what) {
  return (await fetchOk(url, what)).json();
}

/** Looks up a track by its public page URL using the client id taken from the page. */
export async function resolveTrack(pageUrl, clientId) {
  const url = new URL('/resolve', API_BASE);
  url.searchParams.set('url', pageUrl);
  url.searchParams.set('client_id', clientId);
  const track = await fetchJson(url.href, 'Track lookup');
  if (track.kind !== 'track') throw new Error('This page is not a single track');
  return track;
}

/**
 * Chooses the best full-length AAC HLS transcoding (the source of an M4A file).
 * Returns null when the track has no AAC stream.
 */
export function pickAacTranscoding(track) {
  const transcodings = track?.media?.transcodings ?? [];
  const aac = transcodings.filter(
    (t) =>
      t.format?.protocol === 'hls' &&
      /aac|mp4a|m4a/i.test(`${t.preset ?? ''} ${t.format?.mime_type ?? ''}`)
  );
  if (aac.length === 0) return null;

  const full = aac.filter((t) => !t.snipped);
  if (full.length === 0) throw new Error('Only a preview of this track is available');

  const bitrate = (t) => Number(/(\d+)k/.exec(t.preset ?? '')?.[1] ?? 0);
  return full.reduce((best, t) => (bitrate(t) > bitrate(best) ? t : best));
}

/** Exchanges a transcoding URL for the signed HLS playlist URL. */
export async function getPlaylistUrl(transcoding, track, clientId) {
  const url = new URL(transcoding.url);
  url.searchParams.set('client_id', clientId);
  if (track.track_authorization) url.searchParams.set('track_authorization', track.track_authorization);
  const data = await fetchJson(url.href, 'Stream lookup');
  if (!data.url) throw new Error('SoundCloud did not return a stream URL');
  return data.url;
}

/** Maps a SoundCloud track to the tag fields written into the M4A. */
export function tagsFromTrack(track) {
  const publisher = track.publisher_metadata ?? {};
  const bpm = Number(track.bpm);
  const createdYear = track.created_at ? new Date(track.created_at).getUTCFullYear() : undefined;
  return {
    title: track.title || undefined,
    artist: publisher.artist || track.user?.username || undefined,
    album: publisher.album_title || undefined,
    genre: track.genre || undefined,
    year: publisher.release_year ?? createdYear,
    comment: track.permalink_url || undefined,
    description: track.description || undefined,
    bpm: bpm > 0 ? bpm : undefined,
    key: track.key_signature || undefined,
    isrc: publisher.isrc || undefined,
  };
}

/** Cover art URL at 500x500, the size the desktop app uses. */
export function artworkUrl(track) {
  const url = track.artwork_url || track.user?.avatar_url;
  return url ? url.replace(/-(large|small|original|t\d+x\d+)\./, '-t500x500.') : null;
}

/** "Artist - Title" with characters Windows and macOS disallow removed. */
export function fileNameFor(tags) {
  const base = [tags.artist, tags.title].filter(Boolean).join(' - ') || 'track';
  const cleaned = base
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180)
    .replace(/[. ]+$/, '');
  return cleaned || 'track';
}
