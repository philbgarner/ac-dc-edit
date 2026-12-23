// Drives scripts/fxcheck/check.html in an already running headless Chromium over the DevTools
// protocol (Node's built-in WebSocket and fetch; no dependencies). Start the browser first, e.g.
// Playwright's headless shell:
//
//   chrome-headless-shell --no-sandbox --use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader \
//     --allow-file-access-from-files --remote-debugging-port=9333 about:blank
//
// then: node scripts/fxcheck/cdp.mjs file://$PWD/scripts/fxcheck/check.html#all 240000 shot
//
// It opens the page, prints its console, and each time the page logs "SNAP <i> <type>" (paused mid
// death animation) saves a screenshot `<prefix>_<i>_<type>.png` and lets the page carry on. It ends
// when the page logs DONE (or after the timeout, in ms), prints the page's log, and exits 0 only
// when the page reported "RESULT: PASS" and the water, bump, pour, corner, sky and light checks hold (below). Virtual time (--virtual-time-budget) doesn't work here: the
// game's load never resolves under it, so this waits in real time (SwiftShader is slow).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { inflateSync } from "node:zlib";

const [, , url, timeoutArg = "240000", prefix = "shot", portArg = "9333"] = process.argv;
if (!url) {
  console.error("usage: node scripts/fxcheck/cdp.mjs <page url> [timeout ms] [screenshot prefix] [debugging port]");
  process.exit(2);
}
const deadline = Date.now() + Number(timeoutArg);

const ver = await (await fetch(`http://127.0.0.1:${portArg}/json/version`)).json();
const ws = new WebSocket(ver.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const send = (method, params = {}, sessionId) => new Promise((res) => {
  const i = ++id;
  pending.set(i, res);
  ws.send(JSON.stringify({ id: i, method, params, sessionId }));
});
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result ?? d.error); pending.delete(d.id); return; }
  if (d.method === "Runtime.consoleAPICalled") console.log("console." + d.params.type + ":", d.params.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 1500));
  else if (d.method === "Runtime.exceptionThrown") console.log("EXCEPTION:", (d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text).slice(0, 1500));
  else if (d.method === "Log.entryAdded") console.log("log." + d.params.entry.level + ":", d.params.entry.text.slice(0, 1500), d.params.entry.url ?? "");
};
await new Promise((r) => (ws.onopen = r));
const { targetId } = await send("Target.createTarget", { url: "about:blank" });
const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
await send("Runtime.enable", {}, sessionId);
await send("Log.enable", {}, sessionId);
await send("Page.enable", {}, sessionId);
await send("Page.navigate", { url }, sessionId);

const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true }, sessionId))?.result?.value;
const pageLog = async () => (await evaluate('(document.getElementById("out")||{}).textContent || ""')) ?? "";

const shot = new Set();
let text = "";
while (Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 500));
  text = await pageLog();
  for (const m of text.matchAll(/SNAP (\d+) (\w+)/g)) {
    const key = `${m[1]}_${m[2]}`;
    if (shot.has(key)) continue;
    shot.add(key);
    // A couple of frames at the frozen pose before the capture.
    await new Promise((r) => setTimeout(r, 1500));
    const png = await send("Page.captureScreenshot", { format: "png" }, sessionId);
    if (png?.data) {
      const file = `${prefix}_${key}.png`;
      writeFileSync(file, Buffer.from(png.data, "base64"));
      console.log("screenshot:", file);
    }
    await evaluate("window.__fxResume = true");
  }
  if (/\[fx\] DONE/.test(text)) break;
}
console.log("PAGE LOG:\n" + text);
await send("Target.closeTarget", { targetId });
ws.close();

/** A non-interlaced 8-bit RGB or RGBA PNG (what Chrome's screenshots are) as RGBA pixels. */
function decodePng(buf) {
  let pos = 8, width = 0, height = 0, type = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), kind = buf.toString("ascii", pos + 4, pos + 8), body = buf.subarray(pos + 8, pos + 8 + len);
    if (kind === "IHDR") { width = body.readUInt32BE(0); height = body.readUInt32BE(4); type = body[9]; if (body[8] !== 8 || body[12] !== 0) throw new Error("unsupported PNG"); }
    else if (kind === "IDAT") idat.push(body);
    else if (kind === "IEND") break;
    pos += 12 + len;
  }
  const bpp = type === 6 ? 4 : type === 2 ? 3 : 0;
  if (!bpp) throw new Error(`unsupported PNG colour type ${type}`);
  const raw = inflateSync(Buffer.concat(idat)), stride = width * bpp, out = Buffer.alloc(width * height * 4);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? line[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      line[i] = (line[i] + (f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0)) & 255;
    }
    for (let x = 0; x < width; x++) for (let k = 0; k < 4; k++) out[(y * width + x) * 4 + k] = k < bpp ? line[x * bpp + k] : 255;
    prev = line;
  }
  return { width, height, data: out };
}
const pixel = (img, x, y) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 3)];

// Water checks (the foam checks follow the flow check): the paused frames match (the per-turn easing and flow froze), and a rim pixel and a
// deep pixel of the settled water differ (two level bands). Pixel positions come from the page's WATERPX line.
const waterFails = [];
const pauseA = `${prefix}_11_pauseA.png`, pauseB = `${prefix}_12_pauseB.png`, waterShot = `${prefix}_10_water.png`;
if (shot.has("11_pauseA") && shot.has("12_pauseB") && existsSync(pauseA) && existsSync(pauseB)) {
  const a = decodePng(readFileSync(pauseA)), b = decodePng(readFileSync(pauseB));
  // Only the game (640x400 at the page's top left): the page log beside it changes between snaps.
  let same = a.width === b.width && a.height === b.height;
  for (let y = 0; same && y < Math.min(400, a.height); y++) {
    const row = (img) => img.data.subarray(y * img.width * 4, (y * img.width + Math.min(640, img.width)) * 4);
    same = row(a).equals(row(b));
  }
  console.log(`water pause check: the two paused frames ${same ? "match" : "DIFFER"}`);
  if (!same) waterFails.push("the paused frames differ (the fluid easing didn't freeze)");
} else waterFails.push("no pause snaps");
const px = text.match(/WATERPX (\d+) (\d+) (\d+) (\d+)/);
if (shot.has("10_water") && existsSync(waterShot) && px) {
  const img = decodePng(readFileSync(waterShot));
  const rim = pixel(img, +px[1], +px[2]), deep = pixel(img, +px[3], +px[4]);
  const diff = rim.reduce((s, v, i) => s + Math.abs(v - deep[i]), 0);
  console.log(`water band check: rim ${rim.join(",")} vs deep ${deep.join(",")} (difference ${diff})`);
  if (diff < 60) waterFails.push("the rim and deep water look the same (no band switch)");
} else waterFails.push("no water snap");
// Flow check: the deep water's top cycles its frames, so some pair of the three unpaused snaps
// differs over the basin's middle (a box around the deep pixel).
const flowFiles = ["13_flowA", "14_flowB", "15_flowC"].map((k) => `${prefix}_${k}.png`);
if (px && flowFiles.every((f) => existsSync(f))) {
  const imgs = flowFiles.map((f) => decodePng(readFileSync(f)));
  const cx = +px[3], cy = +px[4];
  const boxDiff = (a, b) => {
    let n = 0;
    for (let y = Math.max(0, cy - 30); y < Math.min(a.height, cy + 30); y++) for (let x = Math.max(0, cx - 120); x < Math.min(a.width, cx + 120); x++) {
      const p = pixel(a, x, y), q = pixel(b, x, y);
      if (Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) > 30) n++;
    }
    return n;
  };
  const diffs = [boxDiff(imgs[0], imgs[1]), boxDiff(imgs[1], imgs[2])];
  console.log(`water flow check: changed pixels over the deep water ${diffs.join(", ")}`);
  if (diffs.every((d) => d < 20)) waterFails.push("the deep water's flow frames never changed");
} else waterFails.push("no flow snaps");
// Foam checks: while the first turn's water falls into the pit, the pit shows the white foam (as
// neutral grey under the shading; the water's bands are blue and cyan, so the settled water shot has
// none), its frames cycle (some pair of the three unpaused snaps differs), and paused they freeze. All in
// a box around the FOAMPX pixel.
const fpx = text.match(/FOAMPX (\d+) (\d+)/);
const foamFiles = ["17_foamA", "18_foamB", "19_foamC"].map((k) => `${prefix}_${k}.png`);
if (fpx && foamFiles.every((f) => existsSync(f))) {
  const imgs = foamFiles.map((f) => decodePng(readFileSync(f)));
  const cx = +fpx[1], cy = +fpx[2];
  const inBox = (img, fn) => {
    for (let y = Math.max(0, cy - 32); y < Math.min(img.height, cy + 32); y++) for (let x = Math.max(0, cx - 200); x < Math.min(img.width, cx + 200); x++) fn(x, y);
  };
  const boxDiff = (a, b) => {
    let n = 0;
    inBox(a, (x, y) => {
      const p = pixel(a, x, y), q = pixel(b, x, y);
      if (Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) > 30) n++;
    });
    return n;
  };
  const greys = (img) => {
    let n = 0;
    inBox(img, (x, y) => { const p = pixel(img, x, y); if (p[0] > 70 && Math.abs(p[0] - p[1]) < 16 && Math.abs(p[1] - p[2]) < 16) n++; });
    return n;
  };
  const foamGreys = greys(imgs[0]);
  const settledGreys = existsSync(waterShot) ? greys(decodePng(readFileSync(waterShot))) : -1;
  console.log(`foam check: foam pixels around the pit ${foamGreys} mid-pour, ${settledGreys} on the settled water`);
  if (settledGreys < 0) waterFails.push("no settled water shot to compare the foam with");
  else if (foamGreys < 300 || foamGreys < settledGreys * 4) waterFails.push("no foam where the water pours into the pit");
  const diffs = [boxDiff(imgs[0], imgs[1]), boxDiff(imgs[1], imgs[2])];
  console.log(`foam flow check: changed pixels around the pit ${diffs.join(", ")}`);
  if (diffs.every((d) => d < 20)) waterFails.push("the foam frames never changed");
} else waterFails.push("no foam snaps");
const foamPA = `${prefix}_20_foamPauseA.png`, foamPB = `${prefix}_21_foamPauseB.png`;
if (existsSync(foamPA) && existsSync(foamPB) && shot.has("20_foamPauseA") && shot.has("21_foamPauseB")) {
  const a = decodePng(readFileSync(foamPA)), b = decodePng(readFileSync(foamPB));
  let same = a.width === b.width && a.height === b.height;
  for (let y = 0; same && y < Math.min(400, a.height); y++) {
    const row = (img) => img.data.subarray(y * img.width * 4, (y * img.width + Math.min(640, img.width)) * 4);
    same = row(a).equals(row(b));
  }
  console.log(`foam pause check: the two paused frames ${same ? "match" : "DIFFER"}`);
  if (!same) waterFails.push("the paused foam frames differ (the foam didn't freeze)");
} else waterFails.push("no foam pause snaps");
if (waterFails.length) console.log("water checks FAILED: " + waterFails.join("; "));

// Bump check: with the texture pack's height the wall is bump-lit, so the snaps with the bump amount
// at 1 and at 0 differ inside the BUMPPX box (x y w h), and a NORMAL_MAP atlas shader compiled.
const bumpFails = [];
const bpx = text.match(/BUMPPX (\d+) (\d+) (\d+) (\d+)/);
const bumpOn = `${prefix}_22_bumpOn.png`, bumpOffShot = `${prefix}_23_bumpOff.png`;
if (bpx && shot.has("22_bumpOn") && shot.has("23_bumpOff") && existsSync(bumpOn) && existsSync(bumpOffShot)) {
  const a = decodePng(readFileSync(bumpOn)), b = decodePng(readFileSync(bumpOffShot));
  const [bx, by, bw, bh] = bpx.slice(1).map(Number);
  let n = 0;
  for (let y = by; y < Math.min(a.height, by + bh); y++) for (let x = bx; x < Math.min(a.width, bx + bw); x++) {
    const p = pixel(a, x, y), q = pixel(b, x, y);
    if (Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) > 12) n++;
  }
  console.log(`bump check: ${n} pixels of the wall change between bump amount 1 and 0`);
  if (n < 200) bumpFails.push("the wall looks the same with the bump amount at 1 and 0");
} else bumpFails.push("no bump snaps");
const bumpShaders = Number((text.match(/SHADERS: \{[^\n]*?"bump":(\d+)/) ?? [])[1] ?? 0);
console.log(`bump shader check: ${bumpShaders} NORMAL_MAP shader(s) compiled`);
if (!bumpShaders) bumpFails.push("no NORMAL_MAP atlas shader (uBumpAmount) compiled");
if (bumpFails.length) console.log("bump checks FAILED: " + bumpFails.join("; "));

// Pour check: a Water source on the ceiling draws a foam stream after its first turn, so pourNone and
// pourA differ inside the POURPX box (x y w h), and the stream scrolls, so pourA and pourB differ too.
const pourFails = [];
const ppx = text.match(/POURPX (\d+) (\d+) (\d+) (\d+)/);
const pourShots = ["24_pourNone", "25_pourA", "26_pourB"].map((k) => `${prefix}_${k}.png`);
if (ppx && ["24_pourNone", "25_pourA", "26_pourB"].every((k) => shot.has(k)) && pourShots.every((f) => existsSync(f))) {
  const [none, a, b] = pourShots.map((f) => decodePng(readFileSync(f)));
  const [px, py, pw, ph] = ppx.slice(1).map(Number);
  const changed = (u, v) => {
    let n = 0;
    for (let y = py; y < Math.min(u.height, py + ph); y++) for (let x = px; x < Math.min(u.width, px + pw); x++) {
      const p = pixel(u, x, y), q = pixel(v, x, y);
      if (Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) > 30) n++;
    }
    return n;
  };
  const appeared = changed(none, a), moved = changed(a, b);
  console.log(`pour check: ${appeared} pixels change when the stream starts, ${moved} between two unpaused snaps`);
  if (appeared < 300) pourFails.push("no stream from the ceiling source");
  if (moved < 20) pourFails.push("the stream doesn't animate");
} else pourFails.push("no pour snaps");
if (pourFails.length) console.log("pour checks FAILED: " + pourFails.join("; "));

// Corner shading check: between strength 0 and 1 the first CORNERPX box (the wall at the room's corner)
// gets darker, and the second (the middle of the same wall) doesn't change at all.
const cornerFails = [];
const cpx = text.match(/CORNERPX (\d+) (\d+) (\d+) (\d+) (\d+) (\d+) (\d+) (\d+)/);
const cornerShots = ["27_cornerOff", "28_cornerOn"];
if (cpx && cornerShots.every((k) => shot.has(k) && existsSync(`${prefix}_${k}.png`))) {
  const [off, on] = cornerShots.map((k) => decodePng(readFileSync(`${prefix}_${k}.png`)));
  const n = cpx.slice(1).map(Number);
  const compare = ([bx, by, bw, bh]) => {
    let changed = 0, lighter = 0;
    for (let y = by; y < by + bh; y++) for (let x = bx; x < bx + bw; x++) {
      const p = pixel(off, x, y), q = pixel(on, x, y);
      if (p.some((v, i) => v !== q[i])) changed++;
      if (p.some((v, i) => q[i] > v)) lighter++;
    }
    return { changed, lighter };
  };
  const corner = compare(n.slice(0, 4)), flat = compare(n.slice(4));
  console.log(`corner shading check: ${corner.changed} of ${n[2] * n[3]} pixels change at the corner (${corner.lighter} lighter), ${flat.changed} in the middle of the wall`);
  if (corner.changed < (n[2] * n[3]) / 2 || corner.lighter) cornerFails.push("the room's corner doesn't darken");
  if (flat.changed) cornerFails.push("the middle of the wall changes");
} else cornerFails.push("no corner snaps");
if (cornerFails.length) console.log("corner shading checks FAILED: " + cornerFails.join("; "));

// Sky check: in each of the six directions the left half of that direction's image shows its colour and
// the right half the darker one, so no image is swapped, mirrored or the wrong way up.
const skyFails = [];
const skyLines = [...text.matchAll(/SKYPX (\w+) #(\w{6}) (\d+) (\d+) (\d+) (\d+)/g)];
if (skyLines.length !== 6) skyFails.push(`${skyLines.length} of 6 sky snaps`);
skyLines.forEach(([, name, hex, lx, ly, rx, ry], i) => {
  const file = `${prefix}_${29 + i}_sky_${name}.png`;
  if (!shot.has(`${29 + i}_sky_${name}`) || !existsSync(file)) return void skyFails.push(`no snap looking ${name}`);
  const img = decodePng(readFileSync(file)), want = [0, 2, 4].map((k) => parseInt(hex.slice(k, k + 2), 16));
  const left = pixel(img, +lx, +ly), right = pixel(img, +rx, +ry);
  const near = (p, scale) => p.every((v, k) => Math.abs(v - want[k] * scale) < 12);
  const ok = near(left, 1) && near(right, 0.5);
  console.log(`sky check: ${name} shows ${left.join(",")} and ${right.join(",")}, want ${want.join(",")} and half of it: ${ok ? "ok" : "WRONG"}`);
  if (!ok) skyFails.push(`the wrong image, or a turned one, looking ${name}`);
});
if (skyFails.length) console.log("sky checks FAILED: " + skyFails.join("; "));

// Light check: putting the torch out darkens its own room (the monster in it too) and nothing gets
// lighter; the next room, behind a closed door, is the same pixel for pixel; opening the door lights it.
const lightFails = [];
const lightNames = ["35_light_west_lit", "36_light_west_out", "37_light_east_lit", "38_light_east_out", "39_light_east_open"];
if (lightNames.every((k) => shot.has(k) && existsSync(`${prefix}_${k}.png`))) {
  const [westLit, westOut, eastLit, eastOut, eastOpen] = lightNames.map((k) => decodePng(readFileSync(`${prefix}_${k}.png`)));
  const change = (from, to) => {
    let darker = 0, lighter = 0, red = 0; // red: darker pixels of the monster placeholder's disc
    for (let y = 0; y < 400; y++) for (let x = 0; x < 640; x++) {
      const p = pixel(from, x, y), q = pixel(to, x, y);
      if (q.some((v, i) => v < p[i])) { darker++; if (p[0] > 90 && p[1] < p[0] / 3 && p[2] < p[0] / 3) red++; }
      if (q.some((v, i) => v > p[i])) lighter++;
    }
    return { darker, lighter, red };
  };
  const west = change(westLit, westOut), east = change(eastLit, eastOut), open = change(eastOut, eastOpen);
  console.log(`light check: torch out: ${west.darker} pixels darker (${west.red} of the monster), ${west.lighter} lighter; behind the closed door ${east.darker + east.lighter} change; door open: ${open.lighter} lighter`);
  if (west.darker < 50000 || west.lighter) lightFails.push("the torch's room doesn't just darken");
  if (west.red < 20) lightFails.push("the monster near the torch isn't lit by it");
  if (east.darker || east.lighter) lightFails.push("light passes the wall or the closed door");
  if (open.lighter < 500) lightFails.push("no light through the open door");
} else lightFails.push("no light snaps");
if (lightFails.length) console.log("light checks FAILED: " + lightFails.join("; "));

const pass = /RESULT: PASS/.test(text) && waterFails.length === 0 && bumpFails.length === 0 && pourFails.length === 0 && cornerFails.length === 0 && skyFails.length === 0 && lightFails.length === 0;
if (!/\[fx\] DONE/.test(text)) console.log("fxcheck: timed out before the page finished");
process.exit(pass ? 0 : 1);
