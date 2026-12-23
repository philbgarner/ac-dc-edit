// Bakes the IBM BIOS 8x8 bitmap font into src/assets/asciiAtlas.png + asciiAtlas.json.
// Run by hand with `npm run bake:ascii`; the outputs are committed. No dependencies.
// (Fallback if the .FON reader ever fails: read Px437_IBM_BIOS.ttf with opentype.js, as a dev dependency only.)
// The name rule ("ascii/" + decimal code padded to 3) is repeated here because this script can't import
// TypeScript; src/engine/asciiGlyphs.test.ts checks the committed JSON against src/engine/asciiGlyphs.ts.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseFon, scaleBitmap, encodePng } from "./bake-ascii-lib.mjs";

const SCALE = 8;
const COLS = 23;
const root = fileURLToPath(new URL("..", import.meta.url));
const fonPath = `${root}src/assets/fonts/Bm437_IBM_BIOS.FON`;
const CREDIT = "ASCII glyph sprites: IBM BIOS 8x8 font from the Ultimate Oldschool PC Font Pack v2.2 by VileR (c) 2016-2020, CC BY-SA 4.0, https://int10h.org/oldschool-pc-fonts/";

try {
  const font = parseFon(readFileSync(fonPath));
  if (font.width !== 8 || font.height !== 8) throw new Error(`Malformed font file: expected an 8x8 font, got ${font.width}x${font.height}`);
  if (font.firstChar > 1 || font.lastChar < 254) throw new Error(`Malformed font file: characters ${font.firstChar}..${font.lastChar} do not cover 1..254`);
  const codes = [];
  for (let c = 1; c <= 254; c++) if (c !== 32) codes.push(c);
  const w = font.width * SCALE, h = font.height * SCALE;
  const rowsN = Math.ceil(codes.length / COLS);
  const W = COLS * w, H = rowsN * h;
  const rgba = new Uint8Array(W * H * 4);
  const frames = {};
  codes.forEach((code, i) => {
    const gx = (i % COLS) * w, gy = Math.floor(i / COLS) * h;
    const bmp = font.glyph(code);
    if (!bmp) throw new Error(`Malformed font file: no glyph for code ${code}`);
    scaleBitmap(bmp, SCALE).forEach((row, y) => row.forEach((v, x) => {
      if (!v) return;
      const o = ((gy + y) * W + gx + x) * 4;
      rgba[o] = rgba[o + 1] = rgba[o + 2] = rgba[o + 3] = 255;
    }));
    frames[`ascii/${String(code).padStart(3, "0")}`] = {
      frame: { x: gx, y: gy, w, h }, rotated: false, trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w, h }, sourceSize: { w, h }, pivot: { x: 0.5, y: 0.5 },
    };
  });
  writeFileSync(`${root}src/assets/asciiAtlas.png`, encodePng(W, H, rgba));
  const json = { frames, meta: { image: "asciiAtlas.png", size: { w: W, h: H }, scale: 1, credits: CREDIT } };
  writeFileSync(`${root}src/assets/asciiAtlas.json`, JSON.stringify(json, null, 2) + "\n");
  console.log(`Baked ${codes.length} glyphs, ${W}x${H}`);
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
