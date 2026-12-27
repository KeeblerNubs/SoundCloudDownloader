// Helpers for writing big-endian ISO base media (MP4) boxes.

const utf8Encoder = new TextEncoder();

export function concat(parts) {
  let total = 0;
  for (const part of parts) total += part.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

// Four-character code. Each character maps to one byte, so "\u00a9nam" produces
// the 0xA9 byte used by iTunes metadata atoms such as ©nam.
export function fourcc(type) {
  const out = new Uint8Array(4);
  for (let i = 0; i < 4; i++) out[i] = type.charCodeAt(i) & 0xff;
  return out;
}

export function utf8(text) {
  return utf8Encoder.encode(text);
}

export function u8(...values) {
  return Uint8Array.from(values);
}

export function u16(value) {
  const out = new Uint8Array(2);
  new DataView(out.buffer).setUint16(0, value);
  return out;
}

export function u32(value) {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value >>> 0);
  return out;
}

// Packs unsigned 32-bit numbers into one buffer.
export function packU32(values) {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  values.forEach((value, i) => view.setUint32(i * 4, value >>> 0));
  return out;
}

export function zeros(length) {
  return new Uint8Array(length);
}

export function box(type, ...payloads) {
  const body = concat(payloads);
  const out = new Uint8Array(8 + body.byteLength);
  new DataView(out.buffer).setUint32(0, out.byteLength);
  out.set(fourcc(type), 4);
  out.set(body, 8);
  return out;
}

export function fullBox(type, version, flags, ...payloads) {
  const header = u8(version, (flags >>> 16) & 0xff, (flags >>> 8) & 0xff, flags & 0xff);
  return box(type, header, ...payloads);
}
