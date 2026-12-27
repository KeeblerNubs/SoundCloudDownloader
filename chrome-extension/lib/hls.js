// Parses an HLS media playlist (.m3u8) into an init segment URL and segment URLs.

function attribute(line, name) {
  const match = new RegExp(`${name}="([^"]*)"`).exec(line);
  return match ? match[1] : null;
}

function resolveUrl(uri, baseUrl) {
  const url = new URL(uri, baseUrl);
  const base = new URL(baseUrl);
  // Segment URIs can be relative and rely on the playlist's signed query string.
  if (!url.search && base.search && url.origin === base.origin) url.search = base.search;
  return url.href;
}

/**
 * @param {string} text playlist contents
 * @param {string} baseUrl URL the playlist was fetched from
 * @returns {{initUrl: string|null, segments: {url: string, duration: number}[]}}
 */
export function parseMediaPlaylist(text, baseUrl) {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines[0] !== '#EXTM3U') throw new Error('not an HLS playlist');
  if (lines.some((line) => line.startsWith('#EXT-X-STREAM-INF'))) {
    throw new Error('expected a media playlist but got a master playlist');
  }

  let initUri = null;
  let pendingDuration = 0;
  const segments = [];
  for (const line of lines) {
    if (line.startsWith('#EXT-X-KEY')) {
      const method = attribute(line, 'METHOD') ?? /METHOD=([A-Z0-9-]+)/.exec(line)?.[1];
      if (method && method !== 'NONE') throw new Error(`encrypted HLS stream (${method}) is not supported`);
    } else if (line.startsWith('#EXT-X-MAP')) {
      if (line.includes('BYTERANGE')) throw new Error('byte-range init segments are not supported');
      initUri = attribute(line, 'URI');
    } else if (line.startsWith('#EXT-X-BYTERANGE')) {
      throw new Error('byte-range segments are not supported');
    } else if (line.startsWith('#EXTINF')) {
      pendingDuration = parseFloat(line.slice('#EXTINF:'.length));
    } else if (!line.startsWith('#')) {
      segments.push({ url: resolveUrl(line, baseUrl), duration: pendingDuration });
      pendingDuration = 0;
    }
  }

  if (segments.length === 0) throw new Error('playlist has no media segments');
  return {
    initUrl: initUri ? resolveUrl(initUri, baseUrl) : null,
    segments,
  };
}
