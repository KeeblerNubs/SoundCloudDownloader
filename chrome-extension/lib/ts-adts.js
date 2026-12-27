// Extracts raw AAC access units from ADTS streams and MPEG-TS segments.

const TS_PACKET_SIZE = 188;
const PMT_STREAM_TYPE_AAC_ADTS = 0x0f;
const AAC_FRAME_SAMPLES = 1024;
const SAMPLE_RATES = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350,
];

/**
 * Splits an ADTS byte stream into raw AAC frames.
 * @param {Uint8Array} data
 * @returns {{frames: Uint8Array[], config: null | {objectType: number, samplingIndex: number, sampleRate: number, channels: number}}}
 */
export function parseAdts(data) {
  const frames = [];
  let config = null;
  let p = 0;
  while (p + 7 <= data.length) {
    // Syncword 0xFFF with layer bits 00.
    if (data[p] !== 0xff || (data[p + 1] & 0xf6) !== 0xf0) {
      p++;
      continue;
    }
    const headerSize = data[p + 1] & 1 ? 7 : 9; // low bit set means no CRC
    const frameLength = ((data[p + 3] & 0x03) << 11) | (data[p + 4] << 3) | (data[p + 5] >> 5);
    if (frameLength < headerSize || p + frameLength > data.length) break;

    if (!config) {
      const profile = data[p + 2] >> 6;
      const samplingIndex = (data[p + 2] >> 2) & 0x0f;
      const channels = ((data[p + 2] & 0x01) << 2) | (data[p + 3] >> 6);
      if (SAMPLE_RATES[samplingIndex] === undefined) {
        throw new Error(`invalid ADTS sampling index ${samplingIndex}`);
      }
      if (channels === 0) throw new Error('ADTS program config elements are not supported');
      config = {
        objectType: profile + 1,
        samplingIndex,
        sampleRate: SAMPLE_RATES[samplingIndex],
        channels,
      };
    }

    frames.push(data.subarray(p + headerSize, p + frameLength));
    p += frameLength;
  }
  return { frames, config };
}

function parsePat(payload) {
  const s = 1 + payload[0]; // skip pointer field
  const sectionLength = ((payload[s + 1] & 0x0f) << 8) | payload[s + 2];
  const end = Math.min(payload.length, s + 3 + sectionLength - 4);
  for (let i = s + 8; i + 4 <= end; i += 4) {
    const programNumber = (payload[i] << 8) | payload[i + 1];
    if (programNumber !== 0) return ((payload[i + 2] & 0x1f) << 8) | payload[i + 3];
  }
  return null;
}

function parsePmt(payload) {
  const s = 1 + payload[0];
  const sectionLength = ((payload[s + 1] & 0x0f) << 8) | payload[s + 2];
  const programInfoLength = ((payload[s + 10] & 0x0f) << 8) | payload[s + 11];
  const end = Math.min(payload.length, s + 3 + sectionLength - 4);
  let i = s + 12 + programInfoLength;
  while (i + 5 <= end) {
    const streamType = payload[i];
    const pid = ((payload[i + 1] & 0x1f) << 8) | payload[i + 2];
    const infoLength = ((payload[i + 3] & 0x0f) << 8) | payload[i + 4];
    if (streamType === PMT_STREAM_TYPE_AAC_ADTS) return pid;
    i += 5 + infoLength;
  }
  return null;
}

function concat(parts) {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/**
 * Demuxes the AAC elementary stream from an MPEG-TS segment.
 * @param {Uint8Array} bytes
 */
export function demuxTs(bytes) {
  let pmtPid = null;
  let audioPid = null;
  const pes = new Map(); // pid -> payload chunks

  for (let off = 0; off + TS_PACKET_SIZE <= bytes.length; off += TS_PACKET_SIZE) {
    if (bytes[off] !== 0x47) continue;
    const pusi = (bytes[off + 1] & 0x40) !== 0;
    const pid = ((bytes[off + 1] & 0x1f) << 8) | bytes[off + 2];
    const control = (bytes[off + 3] >> 4) & 0x03;

    let start = off + 4;
    if (control & 0x2) start += 1 + bytes[start]; // adaptation field
    if (!(control & 0x1) || start >= off + TS_PACKET_SIZE) continue;
    const payload = bytes.subarray(start, off + TS_PACKET_SIZE);

    if (pid === 0) {
      if (pmtPid === null && pusi) pmtPid = parsePat(payload);
    } else if (pid === pmtPid) {
      if (audioPid === null && pusi) audioPid = parsePmt(payload);
    } else {
      let chunks = pes.get(pid);
      if (!chunks) pes.set(pid, (chunks = []));
      let data = payload;
      if (pusi && payload.length >= 9 && payload[0] === 0 && payload[1] === 0 && payload[2] === 1) {
        data = payload.subarray(9 + payload[8]); // strip the PES header
      }
      chunks.push(data);
    }
  }

  let chosen = audioPid !== null && pes.has(audioPid) ? audioPid : null;
  let parsed = null;
  if (chosen !== null) {
    parsed = parseAdts(concat(pes.get(chosen)));
  } else {
    // No PMT found: fall back to whichever PID carries ADTS frames.
    for (const [candidate, chunks] of pes) {
      const result = parseAdts(concat(chunks));
      if (result.frames.length > 0) {
        chosen = candidate;
        parsed = result;
        break;
      }
    }
  }
  if (!parsed || parsed.frames.length === 0) throw new Error('no AAC audio found in MPEG-TS segment');
  return parsed;
}

export { AAC_FRAME_SAMPLES };
