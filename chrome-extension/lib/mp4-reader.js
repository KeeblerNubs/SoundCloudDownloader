// Reads the parts of an MP4 stream needed to remux fragmented AAC (HLS fMP4 segments).

function view(buf) {
  return new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
}

function typeAt(buf, offset) {
  return String.fromCharCode(buf[offset], buf[offset + 1], buf[offset + 2], buf[offset + 3]);
}

function u32At(buf, offset) {
  return view(buf).getUint32(offset);
}

/** Lists the boxes between start and end. Each entry: {type, start, body, end}. */
export function listBoxes(buf, start = 0, end = buf.length) {
  const dv = view(buf);
  const boxes = [];
  let pos = start;
  while (pos + 8 <= end) {
    let size = dv.getUint32(pos);
    let header = 8;
    if (size === 1) {
      size = Number(dv.getBigUint64(pos + 8));
      header = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < header || pos + size > end) break;
    boxes.push({ type: typeAt(buf, pos + 4), start: pos, body: pos + header, end: pos + size });
    pos += size;
  }
  return boxes;
}

function childOf(buf, parent, type) {
  return listBoxes(buf, parent.body, parent.end).find((b) => b.type === type) ?? null;
}

/**
 * Reads the init segment (ftyp + moov) and returns the audio track description.
 * @param {Uint8Array} init
 */
export function parseInit(init) {
  const root = { body: 0, end: init.length };
  const moov = childOf(init, root, 'moov');
  if (!moov) throw new Error('init segment has no moov box');

  let audio = null;
  for (const trak of listBoxes(init, moov.body, moov.end).filter((b) => b.type === 'trak')) {
    const mdia = childOf(init, trak, 'mdia');
    const hdlr = mdia && childOf(init, mdia, 'hdlr');
    if (hdlr && typeAt(init, hdlr.body + 8) === 'soun') {
      audio = trak;
      break;
    }
  }
  if (!audio) throw new Error('no audio track in init segment');

  const tkhd = childOf(init, audio, 'tkhd');
  const trackId = u32At(init, tkhd.body + (init[tkhd.body] === 1 ? 20 : 12));

  const mdia = childOf(init, audio, 'mdia');
  const mdhd = childOf(init, mdia, 'mdhd');
  const timescale = u32At(init, mdhd.body + (init[mdhd.body] === 1 ? 20 : 12));

  const minf = childOf(init, mdia, 'minf');
  const stbl = minf && childOf(init, minf, 'stbl');
  const stsd = stbl && childOf(init, stbl, 'stsd');
  if (!stsd) throw new Error('init segment has no sample description');
  const entry = listBoxes(init, stsd.body + 8, stsd.end)[0];
  if (!entry || entry.type !== 'mp4a') {
    throw new Error(`unsupported audio codec in MP4 (${entry?.type ?? 'none'})`);
  }
  const dv = view(init);
  const channels = dv.getUint16(entry.body + 16);
  const sampleRate = dv.getUint32(entry.body + 24) >>> 16;

  const esdsBox = childOf(init, { body: entry.body + 28, end: entry.end }, 'esds');
  if (!esdsBox) throw new Error('mp4a entry has no esds box');
  const esds = init.subarray(esdsBox.start, esdsBox.end);

  const mvex = childOf(init, moov, 'mvex');
  const trex = mvex
    ? listBoxes(init, mvex.body, mvex.end).find(
        (b) => b.type === 'trex' && u32At(init, b.body + 4) === trackId
      )
    : undefined;

  return {
    trackId,
    timescale,
    sampleRate,
    channels,
    esds,
    defaultDuration: trex ? u32At(init, trex.body + 12) : 0,
    defaultSize: trex ? u32At(init, trex.body + 16) : 0,
  };
}

/**
 * Extracts the audio samples from one media segment (one or more moof + mdat pairs).
 * @param {Uint8Array} segment
 * @param {ReturnType<typeof parseInit>} info
 * @returns {{data: Uint8Array, duration: number}[]}
 */
export function parseFragmentSamples(segment, info) {
  const dv = view(segment);
  const samples = [];

  for (const moof of listBoxes(segment).filter((b) => b.type === 'moof')) {
    for (const traf of listBoxes(segment, moof.body, moof.end).filter((b) => b.type === 'traf')) {
      let base = moof.start;
      let defaultDuration = info.defaultDuration;
      let defaultSize = info.defaultSize;
      let trackId = info.trackId;

      const tfhd = childOf(segment, traf, 'tfhd');
      if (tfhd) {
        const flags = u32At(segment, tfhd.body) & 0xffffff;
        let p = tfhd.body + 4;
        trackId = u32At(segment, p);
        p += 4;
        if (flags & 0x1) {
          base = Number(dv.getBigUint64(p));
          p += 8;
        }
        if (flags & 0x2) p += 4; // sample description index
        if (flags & 0x8) {
          defaultDuration = u32At(segment, p);
          p += 4;
        }
        if (flags & 0x10) {
          defaultSize = u32At(segment, p);
          p += 4;
        }
      }
      if (trackId !== info.trackId) continue;

      let next = base;
      for (const trun of listBoxes(segment, traf.body, traf.end).filter((b) => b.type === 'trun')) {
        const flags = u32At(segment, trun.body) & 0xffffff;
        let p = trun.body + 4;
        const count = u32At(segment, p);
        p += 4;
        if (flags & 0x1) {
          next = base + dv.getInt32(p);
          p += 4;
        }
        if (flags & 0x4) p += 4; // first sample flags

        for (let i = 0; i < count; i++) {
          let duration = defaultDuration;
          let size = defaultSize;
          if (flags & 0x100) {
            duration = u32At(segment, p);
            p += 4;
          }
          if (flags & 0x200) {
            size = u32At(segment, p);
            p += 4;
          }
          if (flags & 0x400) p += 4; // sample flags
          if (flags & 0x800) p += 4; // composition time offset

          if (!size || !duration || next + size > segment.length) {
            throw new Error('malformed fragment: bad sample size or duration');
          }
          samples.push({ data: segment.subarray(next, next + size), duration });
          next += size;
        }
      }
    }
  }
  return samples;
}
