// Make examples/basic.html work straight from disk (file://, no server):
// browsers block fetch() there, so the runtime and the sample dungeon are
// shipped as plain <script> files next to the page. Run after build:runtime.
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";

copyFileSync("dist-runtime/Roguelike-runtime.iife.js", "examples/Roguelike-runtime.iife.js");
copyFileSync("types/Roguelike-runtime.d.ts", "dist-runtime/Roguelike-runtime.d.ts");
const game = JSON.parse(readFileSync("examples/dungeon.json", "utf8"));
writeFileSync(
  "examples/dungeon.js",
  `// Generated from dungeon.json by scripts/build-examples.mjs, so basic.html can load it from file://.\nwindow.Roguelike_GAME = ${JSON.stringify(game)};\n`,
);
console.log("examples: copied the runtime, emitted its types, and wrapped dungeon.json as dungeon.js");
