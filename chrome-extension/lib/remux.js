// Turns downloaded HLS media segments into one list of raw AAC samples.
import { parseInit, parseFragmentSamples } from './mp4-reader.js';
import { parseAdts, demuxTs, AAC_FRAME_SAMPLES } from './ts-adts.js';
import { buildAsc } from './mp4-writer.js';

/** Guesses the container of a segment: 'ts' (MPEG-TS), 'adts' (raw AAC) or 'fmp4'. */
export function detectSegmentKind(segment) {
  if (segment.length >= 189 && segment[0] === 0x47 && segment[188] === 0x47) return 'ts';
  if (segment.length >= 2 && segment[0] === 0xff && (segment[1] & 0xf0) === 0xf0) return 'adts';
  return 'fmp4';
}

/**
 * @param {{init: Uint8Array|null, segments: Uint8Array[]}} input
 * @returns {{samples: {data: Uint8Array, duration: number}[], timescale: number, sampleRate: number, channels: number, esds?: Uint8Array, asc?: Uint8Array}}
 */
export function remux({ init, segments }) {
  if (!segments.length) throw new Error('no media segments were downloaded');
  const kind = detectSegmentKind(segments[0]);

  if (kind === 'fmp4') {
    if (!init) throw new Error('fragmented MP4 segments need an init segment');
    const info = parseInit(init);
    const samples = [];
    for (const segment of segments) {
      for (const sample of parseFragmentSamples(segment, info)) samples.push(sample);
    }
    return {
      samples,
      timescale: info.timescale,
      sampleRate: info.sampleRate,
      channels: info.channels,
      esds: info.esds,
    };
  }

  const samples = [];
  let config = null;
  for (const segment of segments) {
    const parsed = kind === 'ts' ? demuxTs(segment) : parseAdts(segment);
    if (!config && parsed.config) config = parsed.config;
    for (const data of parsed.frames) samples.push({ data, duration: AAC_FRAME_SAMPLES });
  }
  if (!config) throw new Error('no AAC frames found in media segments');
  return {
    samples,
    timescale: config.sampleRate,
    sampleRate: config.sampleRate,
    channels: config.channels,
    asc: buildAsc(config.objectType, config.samplingIndex, config.channels),
  };
}
