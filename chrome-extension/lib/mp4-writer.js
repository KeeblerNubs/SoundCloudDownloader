// Builds a flat (faststart) M4A file: ftyp + moov (with iTunes metadata) + mdat.
import { box, fullBox, concat, u8, u16, u32, zeros, packU32, fourcc, utf8 } from './bytes.js';

const UNITY_MATRIX = packU32([0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000]);

// AudioSpecificConfig: 5-bit object type, 4-bit sampling index, 4-bit channel count, 3 zero bits.
export function buildAsc(objectType, samplingIndex, channels) {
  return u8((objectType << 3) | (samplingIndex >> 1), ((samplingIndex & 1) << 7) | (channels << 3));
}

function descriptor(tag, payload) {
  const lengthBytes = [payload.length & 0x7f];
  let rest = payload.length >> 7;
  while (rest > 0) {
    lengthBytes.unshift((rest & 0x7f) | 0x80);
    rest >>= 7;
  }
  return concat([u8(tag), u8(...lengthBytes), payload]);
}

// esds box carrying an MPEG-4 elementary stream descriptor for AAC.
export function buildEsds(asc) {
  const specificInfo = descriptor(0x05, asc);
  const decoderConfig = descriptor(
    0x04,
    concat([u8(0x40, 0x15), zeros(3), u32(0), u32(0), specificInfo])
  );
  const syncLayer = descriptor(0x06, u8(0x02));
  return fullBox('esds', 0, 0, descriptor(0x03, concat([u16(1), u8(0), decoderConfig, syncLayer])));
}

function audioSampleEntry(channels, sampleRate, esds) {
  // The 16.16 fixed-point sample rate field cannot hold rates above 65535 Hz.
  const rateField = sampleRate <= 0xffff ? sampleRate * 65536 : 0;
  return box(
    'mp4a',
    zeros(6),
    u16(1), // data reference index
    zeros(8),
    u16(channels),
    u16(16), // sample size
    u16(0),
    u16(0),
    u32(rateField),
    esds
  );
}

const TEXT_ATOMS = {
  title: '\u00a9nam',
  artist: '\u00a9ART',
  album: '\u00a9alb',
  albumArtist: 'aART',
  genre: '\u00a9gen',
  year: '\u00a9day',
  comment: '\u00a9cmt',
  description: 'desc',
};

function textItem(type, value) {
  return box(type, box('data', u32(1), u32(0), utf8(value)));
}

function freeformItem(name, value) {
  return box(
    '----',
    fullBox('mean', 0, 0, utf8('com.apple.iTunes')),
    fullBox('name', 0, 0, utf8(name)),
    box('data', u32(1), u32(0), utf8(value))
  );
}

function artworkItem(image) {
  const isPng = image[0] === 0x89 && image[1] === 0x50;
  return box('covr', box('data', u32(isPng ? 14 : 13), u32(0), image));
}

function buildIlst(tags, artwork) {
  const items = [];
  for (const [key, atom] of Object.entries(TEXT_ATOMS)) {
    const value = tags[key];
    if (value !== undefined && value !== null && `${value}`.length > 0) {
      items.push(textItem(atom, `${value}`));
    }
  }
  const bpm = Math.round(Number(tags.bpm));
  if (bpm > 0 && bpm <= 0xffff) items.push(box('tmpo', box('data', u32(21), u32(0), u16(bpm))));
  if (tags.isrc) items.push(freeformItem('ISRC', `${tags.isrc}`));
  if (tags.key) items.push(freeformItem('initialkey', `${tags.key}`));
  if (artwork && artwork.byteLength > 0) items.push(artworkItem(artwork));
  return box('ilst', ...items);
}

function buildUdta(tags, artwork) {
  const hdlr = fullBox('hdlr', 0, 0, zeros(4), fourcc('mdir'), fourcc('appl'), zeros(8), u8(0));
  return box('udta', fullBox('meta', 0, 0, hdlr, buildIlst(tags, artwork)));
}

// Run-length encodes sample durations for the stts box.
function sttsRuns(samples) {
  const runs = [];
  for (const { duration } of samples) {
    const last = runs[runs.length - 1];
    if (last && last[1] === duration) last[0] += 1;
    else runs.push([1, duration]);
  }
  return runs;
}

function buildMoov(options, totalDuration, dataOffset) {
  const { samples, timescale, sampleRate, channels, esds, tags = {}, artwork } = options;
  const durationMs = Math.round((totalDuration * 1000) / timescale);

  const stsd = fullBox('stsd', 0, 0, u32(1), audioSampleEntry(channels, sampleRate, esds));
  const runs = sttsRuns(samples);
  const stts = fullBox('stts', 0, 0, u32(runs.length), packU32(runs.flat()));
  // All samples live in one chunk, so one stsc entry covers them.
  const stsc = fullBox('stsc', 0, 0, u32(1), packU32([1, samples.length, 1]));
  const stsz = fullBox(
    'stsz',
    0,
    0,
    u32(0),
    u32(samples.length),
    packU32(samples.map((s) => s.data.byteLength))
  );
  const stco = fullBox('stco', 0, 0, u32(1), u32(dataOffset));
  const stbl = box('stbl', stsd, stts, stsc, stsz, stco);

  const dinf = box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1)));
  const minf = box('minf', fullBox('smhd', 0, 0, u16(0), u16(0)), dinf, stbl);
  const hdlr = fullBox(
    'hdlr',
    0,
    0,
    u32(0),
    fourcc('soun'),
    zeros(12),
    utf8('SoundHandler\0')
  );
  const mdhd = fullBox(
    'mdhd',
    0,
    0,
    u32(0),
    u32(0),
    u32(timescale),
    u32(totalDuration),
    u16(0x55c4), // language "und"
    u16(0)
  );
  const mdia = box('mdia', mdhd, hdlr, minf);

  const tkhd = fullBox(
    'tkhd',
    0,
    0x000007, // enabled | in movie | in preview
    u32(0),
    u32(0),
    u32(1),
    u32(0),
    u32(durationMs),
    zeros(8),
    u16(0),
    u16(0),
    u16(0x0100), // full volume
    u16(0),
    UNITY_MATRIX,
    u32(0),
    u32(0)
  );
  const trak = box('trak', tkhd, mdia);

  const mvhd = fullBox(
    'mvhd',
    0,
    0,
    u32(0),
    u32(0),
    u32(1000),
    u32(durationMs),
    u32(0x00010000),
    u16(0x0100),
    u16(0),
    zeros(8),
    UNITY_MATRIX,
    zeros(24),
    u32(2)
  );

  return box('moov', mvhd, trak, buildUdta(tags, artwork));
}

/**
 * Builds the M4A file bytes.
 * @param {object} input
 * @param {{data: Uint8Array, duration: number}[]} input.samples raw AAC access units (no ADTS header)
 * @param {number} input.timescale units per second for durations
 * @param {number} input.sampleRate
 * @param {number} input.channels
 * @param {Uint8Array} [input.esds] full esds box (taken from the source when available)
 * @param {Uint8Array} [input.asc] AudioSpecificConfig, used to build esds when esds is absent
 * @param {object} [input.tags] see tagsFromTrack in soundcloud.js
 * @param {Uint8Array|null} [input.artwork] JPEG or PNG cover art
 */
export function buildM4a(input) {
  const { samples } = input;
  if (!samples || samples.length === 0) throw new Error('no audio samples to write');
  const esds = input.esds ?? buildEsds(input.asc);
  const options = { ...input, esds };
  const totalDuration = samples.reduce((sum, s) => sum + s.duration, 0);

  const ftyp = box('ftyp', fourcc('M4A '), u32(0), fourcc('M4A '), fourcc('mp42'), fourcc('isom'));
  // The moov size does not depend on the offset value, so probe first, then write the real offset.
  const probe = buildMoov(options, totalDuration, 0);
  const dataOffset = ftyp.byteLength + probe.byteLength + 8; // +8 for the mdat header
  const moov = buildMoov(options, totalDuration, dataOffset);
  const mdat = box('mdat', concat(samples.map((s) => s.data)));
  return concat([ftyp, moov, mdat]);
}
