// Pure helpers for scripts/bake-ascii-atlas.mjs (no file access, no dependencies), so tests can use them.
import { deflateSync } from "node:zlib";

const fail = (msg) => { throw new Error(`Malformed font file: ${msg}`); };

/**
 * Parse a Windows NE .FON holding one FONT resource (FNT v2 or v3).
 * Returns { width, height, firstChar, lastChar, glyph(code) } where glyph(code) is an array of
 * `height` rows, each an array of `width` 0/1 pixels, or null if the code is outside the font.
 */
export function parseFon(buf) {
  if (!(buf instanceof Uint8Array)) fail("not a byte buffer");
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  const need = (off, len, what) => { if (!Number.isInteger(off) || off < 0 || off + len > b.length) fail(`${what} is past the end of the file`); };
  need(0, 0x40, "the DOS header");
  if (b.readUInt16LE(0) !== 0x5a4d) fail("no MZ signature (is this a .FON?)");
  const ne = b.readUInt32LE(0x3c);
  need(ne, 0x40, "the NE header");
  if (b.toString("latin1", ne, ne + 2) !== "NE") fail("no NE signature (is this a Windows .FON?)");
  const tableOff = ne + b.readUInt16LE(ne + 0x24);
  need(tableOff, 2, "the resource table");
  const shift = b.readUInt16LE(tableOff);
  if (shift > 15) fail("bad resource alignment shift");
  let p = tableOff + 2;
  let fontOff = -1, fontLen = 0;
  for (;;) {
    need(p, 2, "the resource table");
    const type = b.readUInt16LE(p);
    if (type === 0) break;
    need(p, 8, "the resource table");
    const count = b.readUInt16LE(p + 2);
    p += 8;
    need(p, count * 12, "the resource table");
    if (type === 0x8008 && count > 0) {
      fontOff = b.readUInt16LE(p) << shift;
      fontLen = b.readUInt16LE(p + 2) << shift;
      break;
    }
    p += count * 12;
  }
  if (fontOff < 0) fail("no FONT resource (type 0x8008) found");
  need(fontOff, 118, "the FONT resource");
  fontLen = Math.min(fontLen, b.length - fontOff);
  const f = b.subarray(fontOff, fontOff + fontLen);
  if (f.length < 118) fail("FONT resource too short");
  const version = f.readUInt16LE(0);
  if (version !== 0x200 && version !== 0x300) fail(`unsupported FNT version 0x${version.toString(16)}`);
  const type = f.readUInt16LE(66);
  if (type & 1) fail("a vector font, not a bitmap font");
  const width = f.readUInt16LE(86);
  const height = f.readUInt16LE(88);
  const firstChar = f[95];
  const lastChar = f[96];
  if (width < 1 || height < 1 || width > 32 || height > 64) fail(`implausible glyph size ${width}x${height}`);
  if (lastChar < firstChar) fail("last character is before the first");
  const entry = version === 0x300 ? 6 : 4;
  const tableStart = version === 0x300 ? 148 : 118;
  const n = lastChar - firstChar + 1;
  if (tableStart + n * entry > f.length) fail("the character table is past the end of the resource");
  const bytesWide = Math.ceil(width / 8);
  return {
    width, height, firstChar, lastChar,
    glyph(code) {
      if (!Number.isInteger(code) || code < firstChar || code > lastChar) return null;
      const e = tableStart + (code - firstChar) * entry;
      const off = version === 0x300 ? f.readUInt32LE(e + 2) : f.readUInt16LE(e + 2);
      if (off + bytesWide * height > f.length) fail(`glyph ${code} bitmap is past the end of the resource`);
      const rows = [];
      for (let y = 0; y < height; y++) {
        const row = [];
        for (let x = 0; x < width; x++) {
          const byte = f[off + (x >> 3) * height + y];
          row.push((byte >> (7 - (x & 7))) & 1);
        }
        rows.push(row);
      }
      return rows;
    },
  };
}

/** Scale a 0/1 bitmap (rows of pixels) so each pixel is a `scale` x `scale` block. */
export function scaleBitmap(rows, scale) {
  const out = [];
  for (const row of rows) {
    const wide = [];
    for (const v of row) for (let i = 0; i < scale; i++) wide.push(v);
    for (let i = 0; i < scale; i++) out.push(wide.slice());
  }
  return out;
}

let crcTable;
function crc32(bytes) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (const x of bytes) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** Encode 8-bit RGBA pixels (width*height*4 bytes) as a PNG with no colour chunks. */
export function encodePng(width, height, rgba) {
  if (rgba.length !== width * height * 4) throw new Error("encodePng: pixel buffer size does not match the image size");
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8 bit, RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
