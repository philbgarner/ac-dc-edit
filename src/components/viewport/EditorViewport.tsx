import { useEffect, useRef } from "react";
import { isSpan, type EditorStore } from "../../model/store";
import type { CellRef, Level, Link } from "../../model/types";
import {
  brushFootprint, clipCells, floodCells, inBounds, lineCells, pointInPolygon, rectCells,
} from "../../model/ops";
import { createLiveLevel, floorY, TILE_SIZE, type LiveLevel } from "../../engine/liveLevel";
import { withPlacedItemSprites, type AtlasBundle } from "../../engine/placeholderAtlas";
import { PAL } from "../../palette";
import { SKY_CEIL } from "../../model/sky";
import { SVG_LABEL_SIZE, type UiFont } from "../../ui/uiFontPreference";
import { checkPaletteFor, resolvePaletteCheck } from "../../engine/paletteCheck";
import { lightOf } from "../../model/lights";
import { checkpointRange, defaultProps, getTrapType, isCheckpoint, isShrine, isTriggerType, npcLeashOf, npcMovementOf, npcRoomOf } from "../../traps/registry";
import { rollPath } from "../../traps/roll";
import { footprintCells, objectLabel, targetCells } from "../../traps/simulate";
import { effectiveDisplay } from "../../traps/target";
import { clipObjectCells, groupDelta, objectsInRect } from "../../model/multiSelect";
import { stackCounts } from "../../model/stack";
import { linkLabel } from "../../traps/linkEvents";
import { isGate } from "../../traps/gates";
import { commitFocused } from "../../ui/commitFocused";
import { isTyping } from "../../runtime/isTyping";
import base from "../../styles/base.module.css";
import styles from "../../styles/viewport.module.css";
import { effectsOf } from "../../model/spriteEffects";
import { ghostGlyph, objectCells } from "../../llm/proposal";

interface Props {
  store: EditorStore;
  atlas: AtlasBundle;
  uiFont: UiFont;
}

interface Cam {
  x: number;
  z: number;
  h: number;
}

type Drag =
  | { kind: "pan"; sx: number; sy: number; cam: Cam }
  | { kind: "paint"; last: CellRef }
  | { kind: "rect"; a: CellRef; b: CellRef }
  | { kind: "marquee"; a: CellRef; b: CellRef; additive: boolean }
  | { kind: "lasso"; pts: { x: number; y: number }[]; additive: boolean }
  /** Select tool from an empty cell: select the shown objects whose anchor cell is in the rectangle (additive: Shift). */
  | { kind: "objectRect"; a: CellRef; b: CellRef; additive: boolean }
  /** Moving objects (a group when the pressed one was already selected) by to - from. */
  | { kind: "move"; ids: string[]; from: CellRef; to: CellRef }
  /** explicit: the source was already selected on its cell; moved: the pointer left the pressed cell. */
  | { kind: "link"; from: string; to: CellRef; explicit: boolean; moved: boolean }
  /** Tripwire/area nodes: a new placement (id null) or moving one node of an existing object. */
  | { kind: "span"; id: string | null; footprint: "edge" | "area"; start: CellRef; end: CellRef; moving: "start" | "end" };

const MIN_H = 6;
const REBUILD_INTERVAL_MS = 120;
const MAX_H = 260;
/** Close enough to make out the object the view goes to. */
const FOCUS_H = 40;

/** Per-level camera positions survive level switches. */
const savedCams = new Map<string, Cam>();

/** Keep a dragged node on the map. */
const clampCell = (lv: Level, c: CellRef): CellRef => ({
  x: Math.max(0, Math.min(lv.width - 1, c.x)),
  z: Math.max(0, Math.min(lv.height - 1, c.z)),
});

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export default function EditorViewport({ store, atlas, uiFont }: Props) {
  const uiFontRef = useRef<UiFont>(uiFont);
  useEffect(() => { uiFontRef.current = uiFont; }, [uiFont]);
  const hostRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const liveRef = useRef<LiveLevel | null>(null);
  const camRef = useRef<Cam>({ x: 0, z: 0, h: 40 });
  const dragRef = useRef<Drag | null>(null);
  const spaceRef = useRef(false);
  const levelId = store.level.id;
  /** Palette check (magenta = off-palette pixel): this view only, default on, never saved. */
  const paletteCheck = store.paletteCheck;
  /** The check as the renderer takes it, against the active level's palette; read by each new live level (a level switch keeps it). */
  const checkFor = (c: { on: boolean; tolerance: number }) => checkPaletteFor(resolvePaletteCheck(c.on, c.tolerance), store.activePalette);
  const paletteCheckRef = useRef(paletteCheck);
  paletteCheckRef.current = paletteCheck;
  /** The active level's palette as a key: the check follows palette edits. */
  const paletteKey = store.activePalette.join(",");
  const paletteKeyRef = useRef(paletteKey);
  paletteKeyRef.current = paletteKey;
  /** The level as the view draws it: chip-hidden kinds left out; placed Items show their catalogue item's (or coin pile's) sprite. */
  const drawn = (lv: Level) => withPlacedItemSprites(
    store.hiddenChips.size ? { ...lv, objects: lv.objects.filter(store.isObjectShown) } : lv,
    (id) => store.itemById(id), (n) => !!atlas.packed.getByName(n), store.coins,
  );
  /** Changes when a catalogue or coin sprite edit could change how a placed Item looks. */
  const itemLooks = () => store.project.items.map((i) => `${i.id}\u0000${i.sprite}\u0000${i.kind}`).join("\u0001") + JSON.stringify(store.project.coins);

  // ── Camera ───────────────────────────────────────────────────────────────────

  function applyCam() {
    const live = liveRef.current;
    if (!live) return;
    const c = camRef.current;
    const r = live.renderer;
    if (store.tilt) {
      r.setCameraMode("thirdPerson", { offset: { x: 0, y: c.h * 0.75, z: c.h * 0.6 }, target: { x: c.x, z: c.z } });
      r.setCameraOffset({ x: 0, y: c.h * 0.75, z: c.h * 0.6 });
    } else {
      r.setCameraMode("topDown", { topDownHeight: c.h, target: { x: c.x, z: c.z } });
      r.setTopDownHeight(c.h);
    }
    r.setCameraTarget(c.x, c.z);
    live.setObjectStyle(store.tilt ? "upright" : "flat", drawn(store.level));
    savedCams.set(store.level.id, { ...c });
  }

  /** Cells per screen pixel at the floor plane. */
  function cellsPerPixel(): number {
    const live = liveRef.current;
    const host = hostRef.current;
    if (!live || !host) return 0.05;
    const fov = (live.renderer.camera.fov * Math.PI) / 180;
    return (2 * camRef.current.h * Math.tan(fov / 2)) / (host.clientHeight || 1) / TILE_SIZE;
  }

  // Before the effect that builds a level, which takes the camera from `savedCams`.
  const { focus } = store;
  useEffect(() => {
    if (!focus || focus.levelId !== store.level.id) return;
    const { x, z } = focus;
    camRef.current = { x, z, h: Math.min(FOCUS_H, savedCams.get(focus.levelId)?.h ?? FOCUS_H) };
    savedCams.set(focus.levelId, { ...camRef.current });
    applyCam();
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Build the live atomic-core level for the active level ────────────────────

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    let live: LiveLevel | null = null;
    const level = store.level;
    const synced = { cells: -1, objects: -1, items: itemLooks(), mounts: "", chips: store.chipRev, sea: "" };
    // A wall-displayed checkpoint is a decal over a solid mount cell and a billboard otherwise, so
    // digging or painting that cell must rebuild the objects too.
    const mountsKey = (lv: Level) => lv.objects.filter(isShrine).map((o) => `${o.id}:${effectiveDisplay(lv, o)}`).join("|");
    const overlayKeys = new Map<string, string>();
    let raf = 0;
    let lastRebuild = 0;

    const cam = savedCams.get(level.id) ?? { x: level.width / 2, z: level.height / 2, h: Math.max(24, Math.min(MAX_H, level.height * 2.2)) };
    camRef.current = { ...cam };

    function setOverlay(name: string, key: string, build: () => { x: number; z: number; color: string; opacity?: number }[]) {
      if (!live || overlayKeys.get(name) === key) return;
      overlayKeys.set(name, key);
      live.setOverlay(name, build(), store.level);
    }

    function sync() {
      if (!live || store.level.id !== level.id) return;
      const lv = store.level;
      const revs = store.revsOf(lv.id);
      if (revs.cells !== synced.cells) {
        // Rebuilding geometry is the expensive part; mid-stroke, cap it to ~8/s.
        const now = performance.now();
        if (store.isStroking && now - lastRebuild < REBUILD_INTERVAL_MS) {
          setTimeout(schedule, REBUILD_INTERVAL_MS - (now - lastRebuild));
        } else {
          lastRebuild = now;
          synced.cells = revs.cells;
          live.syncCells(lv, store.project.tiles);
          overlayKeys.clear(); // heights may have moved overlay quads
        }
      }
      const items = itemLooks();
      const mounts = mountsKey(lv);
      if (revs.objects !== synced.objects || items !== synced.items || mounts !== synced.mounts || store.chipRev !== synced.chips) {
        synced.objects = revs.objects;
        synced.items = items;
        synced.mounts = mounts;
        synced.chips = store.chipRev;
        live.syncObjects(drawn(lv));
      }
      // The painted water and the sea the level starts with (a chip-hidden sea isn't drawn), on the terrain as last rebuilt.
      const hasSea = lv.objects.some((o) => o.trapType === "sea") || lv.cells.water.some((v) => v > 0);
      const sea = hasSea ? `${synced.cells}|${synced.objects}|${synced.chips}|${JSON.stringify([store.project.fluids, lv.fluidLooks])}` : "";
      if (sea !== synced.sea) {
        synced.sea = sea;
        live.syncSea(drawn(lv), store.fluids);
      }
      updateOverlays(lv);
    }

    function updateOverlays(lv: Level) {
      const r = store.revsOf(lv.id);
      setOverlay("rooms", `${r.cells}|${store.showRooms}|${JSON.stringify(Object.values(lv.rooms).map((x) => x.color))}`, () => {
        if (!store.showRooms) return [];
        const out = [];
        const { roomId, solid } = lv.cells;
        for (let i = 0; i < roomId.length; i++) {
          if (!roomId[i] || solid[i]) continue;
          out.push({ x: i % lv.width, z: Math.floor(i / lv.width), color: lv.rooms[roomId[i]]?.color ?? PAL.uiAccent, opacity: 0.28 });
        }
        return out;
      });
      // Sky cells look like the others from above, so they are tinted while a paint tool is active.
      const showSky = ["paint", "rectFill", "flood"].includes(store.tool);
      setOverlay("sky", `${r.cells}|${showSky}`, () => {
        if (!showSky) return [];
        const out = [];
        const { ceilH, solid } = lv.cells;
        for (let i = 0; i < ceilH.length; i++) if (!solid[i] && ceilH[i] === SKY_CEIL) out.push({ x: i % lv.width, z: Math.floor(i / lv.width), color: PAL.uiAccent, opacity: 0.18 });
        return out;
      });
      setOverlay("selection", `sel${store.selectionRev}`, () =>
        store.selection.map((c) => ({ ...c, color: PAL.selection, opacity: 0.4 })),
      );
      const sel = store.selectedObject;
      const def = getTrapType(sel?.trapType);
      setOverlay("footprint", sel && def && def.footprint !== "cell" && def.footprint !== "wall" ? `${r.objects}|${sel.id}` : "none", () =>
        sel && def && (def.footprint === "area" || def.footprint === "edge")
          ? footprintCells(sel).map((c) => ({ ...c, color: isTriggerType(def) ? PAL.trigger : PAL.trap, opacity: 0.35 }))
          : [],
      );
      // A selected checkpoint: the square it fires in (line of sight is checked in play).
      const cpRange = sel && isCheckpoint(sel) ? checkpointRange(sel) : -1;
      setOverlay("checkpointRange", sel && cpRange >= 0 ? `${r.objects}|${sel.id}|${sel.x},${sel.z}|${cpRange}` : "none", () => {
        if (!sel || cpRange < 0) return [];
        const out: { x: number; z: number; color: string; opacity: number }[] = [];
        for (let z = Math.max(0, sel.z - cpRange); z <= Math.min(lv.height - 1, sel.z + cpRange); z++)
          for (let x = Math.max(0, sel.x - cpRange); x <= Math.min(lv.width - 1, sel.x + cpRange); x++) out.push({ x, z, color: PAL.trigger, opacity: 0.2 });
        return out;
      });
      // Selected furniture that gives light: the cells its radius reaches (walls aren't taken into account).
      const light = sel ? lightOf(sel) : null;
      setOverlay("lightRadius", sel && light ? `${r.objects}|${sel.id}|${sel.x},${sel.z}|${light.radius}|${light.colour}` : "none", () => {
        if (!sel || !light) return [];
        const out: { x: number; z: number; color: string; opacity: number }[] = [];
        const reach = Math.ceil(light.radius);
        for (let z = Math.max(0, sel.z - reach); z <= Math.min(lv.height - 1, sel.z + reach); z++)
          for (let x = Math.max(0, sel.x - reach); x <= Math.min(lv.width - 1, sel.x + reach); x++)
            if (Math.hypot(x - sel.x, z - sel.z) < light.radius) out.push({ x, z, color: light.colour, opacity: 0.2 });
        return out;
      });
      // A selected NPC: the edge cells of where it may amble (its tether square, or its room's cells).
      const npcSel = sel?.kind === "npc" && npcMovementOf(sel) !== "stay" ? sel : undefined;
      const npcMove = npcSel ? npcMovementOf(npcSel) : "stay";
      const npcLeash = npcSel ? npcLeashOf(npcSel) : 0;
      const npcRoom = npcSel ? npcRoomOf(npcSel) : 0;
      setOverlay("npcArea", npcSel ? `${r.objects}|${npcSel.id}|${npcSel.x},${npcSel.z}|${npcMove}|${npcLeash}|${npcRoom}|${r.cells}` : "none", () => {
        if (!npcSel) return [];
        const out: { x: number; z: number; color: string; opacity: number }[] = [];
        const { roomId, solid } = lv.cells;
        const inRoom = (x: number, z: number) => x >= 0 && z >= 0 && x < lv.width && z < lv.height && roomId[z * lv.width + x] === npcRoom && !solid[z * lv.width + x];
        let roomHas = false;
        if (npcMove === "room" && npcRoom > 0) for (let i = 0; i < roomId.length && !roomHas; i++) roomHas = roomId[i] === npcRoom && !solid[i];
        if (roomHas) {
          for (let z = 0; z < lv.height; z++) for (let x = 0; x < lv.width; x++) {
            if (inRoom(x, z) && (!inRoom(x, z - 1) || !inRoom(x + 1, z) || !inRoom(x, z + 1) || !inRoom(x - 1, z))) out.push({ x, z, color: PAL.npc, opacity: 0.35 });
          }
          return out;
        }
        if (npcLeash <= 0) return out;
        const x0 = Math.max(0, npcSel.x - npcLeash), x1 = Math.min(lv.width - 1, npcSel.x + npcLeash);
        const z0 = Math.max(0, npcSel.z - npcLeash), z1 = Math.min(lv.height - 1, npcSel.z + npcLeash);
        for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
          if (x === x0 || x === x1 || z === z0 || z === z1) out.push({ x, z, color: PAL.npc, opacity: 0.35 });
        }
        return out;
      });
      // Target areas: every trap's (N), the selected trap's, and the trap being placed.
      setOverlay("targets", store.showTargets ? `${r.objects}|${r.cells}|${store.chipRev}` : "none", () =>
        store.showTargets ? lv.objects.filter(store.isObjectShown).flatMap((o) => targetCells(lv, o)).map((c) => ({ ...c, color: PAL.trapTarget, opacity: 0.22 })) : [],
      );
      const selShown = !!sel && store.isObjectShown(sel);
      setOverlay("target", sel?.kind === "trap" && selShown ? `${r.objects}|${r.cells}|${sel.id}` : "none", () =>
        sel?.kind === "trap" && selShown ? [
          ...targetCells(lv, sel).map((c) => ({ ...c, color: PAL.trapTarget, opacity: 0.45 })),
          ...rollPath(lv, sel).map((c) => ({ ...c, color: PAL.trapTarget, opacity: 0.25 })), // where a falling block's furniture rolls
        ] : [],
      );
      const h = store.hover;
      const placing = store.tool === "place" && store.place.kind === "trap" && h ? getTrapType(store.place.trapType) : undefined;
      setOverlay("placeTarget", placing && h ? `${r.cells}|${placing.id}|${h.x},${h.z}` : "none", () =>
        placing && h
          ? targetCells(lv, { id: "ghost", kind: "trap", trapType: placing.id, x: h.x, z: h.z, facing: 0, props: defaultProps(placing.params) })
              .map((c) => ({ ...c, color: PAL.trapTarget, opacity: 0.4 }))
          : [],
      );
      const g = ghostCells(lv);
      setOverlay("ghost", g.key, () => g.cells);
    }

    function ghostCells(lv: Level): { key: string; cells: { x: number; z: number; color: string; opacity: number }[] } {
      const h = store.hover;
      const d = dragRef.current;
      const color = store.brush.mode === "wall" ? PAL.ghostWall : store.brush.mode === "floor" ? PAL.uiAccent : PAL.ghostDig;
      const wrap = (key: string, cells: CellRef[], c: string = color) => ({ key, cells: cells.filter((k) => inBounds(lv, k.x, k.z)).map((k) => ({ ...k, color: c, opacity: 0.5 })) });
      if (store.pasting && store.pasteKind === "cells" && store.clipboard && h) return wrap(`paste${h.x},${h.z}`, clipCells(store.clipboard, h.x, h.z), PAL.selection);
      const sel = `s${store.selectionRev}`;
      if (d?.kind === "rect") return wrap(`rect${d.a.x},${d.a.z},${d.b.x},${d.b.z},${color},${sel}`, store.clipToSelection(rectCells(d.a, d.b)));
      if (d?.kind === "marquee") return wrap(`mq${d.a.x},${d.a.z},${d.b.x},${d.b.z}`, rectCells(d.a, d.b), PAL.selection);
      if (d?.kind === "objectRect") return wrap(`orect${d.a.x},${d.a.z},${d.b.x},${d.b.z}`, rectCells(d.a, d.b), PAL.selection);
      if (d?.kind === "span")
        return wrap(`span${d.start.x},${d.start.z},${d.end.x},${d.end.z}`, d.footprint === "edge" ? lineCells(d.start, d.end) : rectCells(d.start, d.end), PAL.trap);
      if (!h) return { key: "none", cells: [] };
      const b = store.brush;
      if (store.tool === "paint" || store.tool === "rectFill")
        return wrap(`brush${h.x},${h.z},${b.size},${b.shape},${color},${sel}`, store.clipToSelection(store.tool === "paint" ? brushFootprint(h.x, h.z, b.size, b.shape) : [h]));
      if (store.tool === "flood" && store.selectionMask)
        return wrap(`flood${h.x},${h.z},${color},${sel}`, store.clipToSelection([h]));
      if (store.pickTarget || ["place", "select", "link", "eyedropper", "flood"].includes(store.tool))
        return wrap(`cell${h.x},${h.z}`, [h], PAL.uiText);
      return { key: "none", cells: [] };
    }

    function schedule() {
      if (raf || cancelled) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        sync();
      });
    }

    const builtCheck = paletteCheckRef.current;
    const builtPalette = paletteKeyRef.current;
    createLiveLevel({
      container: host, level: drawn(level), atlas, tiles: store.project.tiles, mode: "edit", paletteCheck: checkFor(builtCheck),
      bumpAmount: store.project.graphics.bumpAmount ?? 1,
    }).then((l) => {
      if (cancelled) { l.destroy(); return; }
      // The box or the palette may have changed while the level was building.
      if (paletteCheckRef.current !== builtCheck || paletteKeyRef.current !== builtPalette) l.setPaletteCheck(checkFor(paletteCheckRef.current));
      l.setTopsVisible(store.showTops); // open-cell tops (U); solid tops always show
      l.setBumpAmount(store.project.graphics.bumpAmount ?? 1); // Graphics "Bump amount" may have changed while building
      live = l;
      liveRef.current = l;
      const revs = store.revsOf(level.id);
      synced.cells = revs.cells;
      synced.objects = revs.objects;
      applyCam();
      sync();
    });

    const unsub = store.subscribe(schedule);
    return () => {
      cancelled = true;
      unsub();
      if (raf) cancelAnimationFrame(raf);
      liveRef.current = null;
      live?.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [levelId, atlas]);

  // Palette check box / slider, or the level's palette → the live level (each new one reads the refs at creation).
  useEffect(() => liveRef.current?.setPaletteCheck(checkFor(paletteCheck)), [paletteCheck, paletteKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tilt toggle → camera mode.
  useEffect(() => applyCam(), [store.tilt]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tops toggle (U) → the open cells' caps (each new live level reads it at creation).
  useEffect(() => liveRef.current?.setTopsVisible(store.showTops), [store.showTops]);

  // Graphics "Bump amount" → the texture pack's height maps, live (each new live level reads it at creation).
  useEffect(() => liveRef.current?.setBumpAmount(store.project.graphics.bumpAmount ?? 1), [store.project.graphics.bumpAmount]);

  // ── Screen-space overlay (icons, link arrows, labels) ────────────────────────

  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const svg = svgRef.current;
      const live = liveRef.current;
      if (!svg || !live) return;
      const lv = store.level;
      const r = live.renderer;
      const at = (x: number, z: number) => r.worldToScreen(x, z, inBounds(lv, x, z) ? floorY(lv, x, z) + 0.05 : 0);
      const cellPx = 1 / cellsPerPixel();
      const labelPx = SVG_LABEL_SIZE[uiFontRef.current];
      const labelScale = labelPx / SVG_LABEL_SIZE.current; // bigger labels need bigger cells before they show
      const parts: string[] = [];
      // Links: one arrow per source/target pair (a trigger may hold several links to one target),
      // solid when every link is activate, with the links' labels stacked above its midpoint.
      const pairs = new Map<string, Link[]>();
      for (const l of lv.links) {
        const key = `${l.from}\u0000${l.to}`;
        const g = pairs.get(key);
        if (g) g.push(l);
        else pairs.set(key, [l]);
      }
      for (const group of pairs.values()) {
        const a = lv.objects.find((o) => o.id === group[0]!.from);
        const b = lv.objects.find((o) => o.id === group[0]!.to);
        if (!a || !b || !store.isObjectShown(a) || !store.isObjectShown(b)) continue;
        const pa = at(a.x, a.z), pb = at(b.x, b.z);
        if (!pa || !pb) continue;
        const sel = store.isSelected(a.id) || store.isSelected(b.id);
        // Links into a gate are its inputs: a solid arrow labelled "input" (their event and action are ignored).
        const intoGate = isGate(b);
        const solid = intoGate || group.every((l) => l.action === "activate");
        parts.push(`<line x1="${pa.x}" y1="${pa.y}" x2="${pb.x}" y2="${pb.y}" stroke="${PAL.link}" stroke-width="${sel ? 2.5 : 1.5}" stroke-dasharray="${solid ? "" : "5 3"}" marker-end="url(#arrow)" opacity="${sel ? 1 : 0.75}"/>`);
        // Labels only when cells are big enough for the font and the arrow is long enough to read them by.
        const length = Math.hypot(pb.x - pa.x, pb.y - pa.y);
        if (cellPx <= 18 * labelScale || length < 2 * labelPx) continue;
        const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2 - 3;
        (intoGate ? ["input"] : group.map(linkLabel)).forEach((label, i, all) => {
          const y = my - (all.length - 1 - i) * labelPx;
          parts.push(`<text x="${mx}" y="${y}" fill="${PAL.link}" font-size="${labelPx}" text-anchor="middle" stroke="#000" stroke-width="2.5" paint-order="stroke">${esc(label)}</text>`);
        });
      }
      // Tripwires and areas: outline between the start and end nodes, plus node handles.
      const d0 = dragRef.current;
      const spans: { start: CellRef; end: CellRef; footprint: "edge" | "area"; color: string; active: boolean }[] = [];
      for (const o of lv.objects) {
        const def = getTrapType(o.trapType);
        if (!o.to || !isSpan(def) || (d0?.kind === "span" && d0.id === o.id) || !store.isObjectShown(o)) continue;
        spans.push({ start: o, end: o.to, footprint: def.footprint, color: isTriggerType(def) ? PAL.trigger : PAL.trap, active: store.isSelected(o.id) });
      }
      if (d0?.kind === "span") spans.push({ start: d0.start, end: d0.end, footprint: d0.footprint, color: "#fff", active: true });
      for (const s of spans) {
        if (s.footprint === "edge") {
          const pa = at(s.start.x, s.start.z), pb = at(s.end.x, s.end.z);
          if (pa && pb) parts.push(`<line x1="${pa.x}" y1="${pa.y}" x2="${pb.x}" y2="${pb.y}" stroke="${s.color}" stroke-width="2" stroke-dasharray="2 2"/>`);
        } else {
          const x0 = Math.min(s.start.x, s.end.x), x1 = Math.max(s.start.x, s.end.x);
          const z0 = Math.min(s.start.z, s.end.z), z1 = Math.max(s.start.z, s.end.z);
          const pts = [at(x0, z0), at(x1, z0), at(x1, z1), at(x0, z1)];
          if (pts.every(Boolean)) parts.push(`<polygon points="${pts.map((p) => `${p!.x},${p!.y}`).join(" ")}" fill="none" stroke="${s.color}" stroke-width="1.5" stroke-dasharray="4 3"/>`);
        }
        const r = s.active ? 5 : 3;
        for (const n of [s.start, s.end]) {
          const p = at(n.x, n.z);
          if (p) parts.push(`<rect x="${p.x - r}" y="${p.y - r}" width="${2 * r}" height="${2 * r}" fill="${s.color}" stroke="#000" stroke-width="1"/>`);
        }
      }
      // Object icons
      const size = Math.max(9, Math.min(22, cellPx * 0.7));
      for (const o of lv.objects) {
        if (!store.isObjectShown(o)) continue;
        const p = at(o.x, o.z);
        if (!p) continue;
        const def = getTrapType(o.trapType);
        const fill =
          o.kind === "playerStart" ? PAL.playerStart
          : o.kind === "stairs" ? PAL.stairs
          : o.kind === "monster" ? PAL.monster
          : o.kind === "npc" ? PAL.npc
          : o.kind === "decoration" ? PAL.decoration
          : o.kind === "loot" ? PAL.loot
          : o.kind === "item" ? PAL.item
          : isGate(o) ? PAL.gate
          : isTriggerType(def) ? PAL.trigger : PAL.trap;
        const selected = store.isSelected(o.id);
        const hidden = o.props.hidden === true;
        parts.push(`<g transform="translate(${p.x},${p.y})">`);
        if (selected) parts.push(`<circle r="${size * 0.85}" fill="none" stroke="#fff" stroke-width="2"/>`);
        if (!store.tilt && hidden) {
          // Flat view: the floor decal is the icon; just flag hidden traps.
          parts.push(`<circle r="${size * 0.62}" fill="none" stroke="${fill}" stroke-width="1.5" stroke-dasharray="2 2"/>`);
        }
        const faces = o.kind === "playerStart" || o.kind === "monster" || o.kind === "npc" || o.kind === "decoration" || o.kind === "loot" || def?.footprint === "wall" || isShrine(o);
        if (!store.tilt && o.facing !== undefined && faces) {
          const ang = (o.facing * Math.PI) / 2;
          const dx = Math.sin(ang), dy = -Math.cos(ang);
          const r0 = size * 0.45, r1 = size * 0.95;
          parts.push(`<line x1="${dx * r0}" y1="${dy * r0}" x2="${dx * r1}" y2="${dy * r1}" stroke="#000" stroke-width="4" stroke-linecap="round"/>`);
          parts.push(`<line x1="${dx * r0}" y1="${dy * r0}" x2="${dx * r1}" y2="${dy * r1}" stroke="${fill}" stroke-width="2" stroke-linecap="round"/>`);
        }
        // Flat view: a small "fx" badge (top-left) on objects with an enabled sprite effect; the upright view draws the effects themselves.
        if (!store.tilt && effectsOf(o).some((e) => e.enabled)) parts.push(`<text x="${-size * 0.45}" y="${-size * 0.3}" fill="#fbf236" font-size="${labelPx}" text-anchor="end" stroke="#000" stroke-width="2.5" paint-order="stroke">fx</text>`);
        if (selected || cellPx > 34 * labelScale) parts.push(`<text y="${size + 6 + (labelPx - 10) * 0.8}" fill="#fff" font-size="${labelPx}" text-anchor="middle" stroke="#000" stroke-width="2.5" paint-order="stroke">${esc(objectLabel(o))}</text>`);
        parts.push(`</g>`);
      }
      // x-N badge on cells that hold two or more shown objects (same helper and filter as the Inspector list).
      for (const [i, n] of stackCounts(lv.objects, lv.width, store.isObjectShown)) {
        const p = at(i % lv.width, Math.floor(i / lv.width));
        if (!p) continue;
        parts.push(`<text x="${p.x + size * 0.45}" y="${p.y - size * 0.3}" fill="#fbf236" font-size="${labelPx}" stroke="#000" stroke-width="2.5" paint-order="stroke">\u00d7${n}</text>`);
      }
      // Drags
      const d = dragRef.current;
      if (d?.kind === "link") {
        const a = lv.objects.find((o) => o.id === d.from);
        const pa = a && at(a.x, a.z), pb = at(d.to.x, d.to.z);
        if (pa && pb) parts.push(`<line x1="${pa.x}" y1="${pa.y}" x2="${pb.x}" y2="${pb.y}" stroke="#fff" stroke-width="2" stroke-dasharray="4 3" marker-end="url(#arrow)"/>`);
      }
      if (d?.kind === "lasso" && d.pts.length > 1)
        parts.push(`<polygon points="${d.pts.map((p) => `${p.x},${p.y}`).join(" ")}" fill="${PAL.selection}" fill-opacity="0.15" stroke="${PAL.selection}" stroke-width="1.5"/>`);
      const ghostRing = (c: CellRef, stroke = "#fff") => {
        const p = at(c.x, c.z);
        if (p) parts.push(`<circle cx="${p.x}" cy="${p.y}" r="${size * 0.6}" fill="none" stroke="${stroke}" stroke-dasharray="3 2"/>`);
      };
      if (d?.kind === "move" && (d.to.x !== d.from.x || d.to.z !== d.from.z)) {
        // Dashed rings where every moved object lands (the delta clamped as the move will be).
        const want = new Set(d.ids);
        const moved = lv.objects.filter((o) => want.has(o.id));
        const k = groupDelta(lv, moved, d.to.x - d.from.x, d.to.z - d.from.z);
        for (const o of moved) ghostRing({ x: o.x + k.dx, z: o.z + k.dz });
      }
      // Object paste: rings where the copies land, the clip's top-left at the hovered cell.
      const hv = store.hover;
      if (store.pasting && store.pasteKind === "objects" && store.objectClipboard && hv)
        for (const c of clipObjectCells(store.objectClipboard, hv.x, hv.z)) if (inBounds(lv, c.x, c.z)) ghostRing(c);
      // LLM proposal: accent rings (with the glyph when a cell fits a label) for the checked rows, dashed lines for their links.
      const prop = store.llmProposal;
      if (prop && prop.levelId === lv.id) {
        for (const row of prop.rows) {
          if (!row.checked) continue;
          for (const o of row.objects) {
            for (const c of objectCells(o)) if (inBounds(lv, c.x, c.z)) ghostRing(c, PAL.uiAccent);
            const p = at(o.x, o.z);
            if (p && cellPx >= labelPx) parts.push(`<text x="${p.x}" y="${p.y}" fill="${PAL.uiAccent}" font-size="${labelPx}" text-anchor="middle" dominant-baseline="central" stroke="#000" stroke-width="2.5" paint-order="stroke">${esc(ghostGlyph(o))}</text>`);
          }
          for (const l of row.links) {
            const a = row.objects.find((o) => o.id === l.from), b = row.objects.find((o) => o.id === l.to);
            const pa = a && at(a.x, a.z), pb = b && at(b.x, b.z);
            if (pa && pb) parts.push(`<line x1="${pa.x}" y1="${pa.y}" x2="${pb.x}" y2="${pb.y}" stroke="${PAL.uiAccent}" stroke-width="1.5" stroke-dasharray="3 3" opacity="0.8"/>`);
          }
        }
      }
      svg.innerHTML =
        `<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${PAL.link}"/></marker></defs>` +
        parts.join("");
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Keyboard camera controls (space-drag pan, arrow-key pan) ─────────────────

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (isTyping(e.target) || store.preview || store.modalOpen) return;
      if (e.code === "Space") { spaceRef.current = true; e.preventDefault(); }
      const step = Math.max(1, camRef.current.h / 12);
      const c = camRef.current;
      if (e.ctrlKey || e.metaKey) return;
      if (e.code === "ArrowUp") c.z -= step;
      else if (e.code === "ArrowDown") c.z += step;
      else if (e.code === "ArrowLeft") c.x -= step;
      else if (e.code === "ArrowRight") c.x += step;
      else return;
      e.preventDefault();
      applyCam();
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space") spaceRef.current = false;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Pointer handling ─────────────────────────────────────────────────────────

  function pick(e: { clientX: number; clientY: number }): CellRef | null {
    return liveRef.current?.pick(e.clientX, e.clientY, store.level) ?? null;
  }

  function setHover(c: CellRef | null) {
    const h = store.hover;
    if (h?.x === c?.x && h?.z === c?.z) return;
    store.hover = c;
    store.changed();
  }

  function onPointerDown(e: React.PointerEvent) {
    // First, on any button: a half-typed field must commit to the object it belongs to, before this press changes the selection.
    commitFocused(document.activeElement as HTMLElement | null);
    const host = hostRef.current!;
    host.setPointerCapture(e.pointerId);
    if (e.button === 1 || e.button === 2 || (e.button === 0 && spaceRef.current)) {
      dragRef.current = { kind: "pan", sx: e.clientX, sy: e.clientY, cam: { ...camRef.current } };
      return;
    }
    if (e.button !== 0) return;
    const c = pick(e);
    if (!c) return;
    const lv = store.level;
    const additive = e.shiftKey;

    if (store.pickTarget) { if (inBounds(lv, c.x, c.z)) store.completePick(c.x, c.z); return; }
    if (store.pasting) { store.pasteAt(c.x, c.z); return; }

    switch (store.tool) {
      case "paint":
        store.beginStroke(`${store.brush.mode} stroke`);
        store.paintCells(brushFootprint(c.x, c.z, store.brush.size, store.brush.shape));
        dragRef.current = { kind: "paint", last: c };
        break;
      case "rectFill":
        dragRef.current = { kind: "rect", a: c, b: c };
        store.changed();
        break;
      case "flood":
        if (inBounds(lv, c.x, c.z)) {
          store.beginStroke(`${store.brush.mode} fill`);
          store.paintCells(floodCells(lv, c, store.selectionMask));
          store.endStroke();
        }
        break;
      case "eyedropper":
        store.eyedrop(c.x, c.z);
        break;
      case "marquee":
        dragRef.current = { kind: "marquee", a: c, b: c, additive };
        break;
      case "lasso": {
        const rect = host.getBoundingClientRect();
        dragRef.current = { kind: "lasso", pts: [{ x: e.clientX - rect.left, y: e.clientY - rect.top }], additive };
        break;
      }
      case "select": {
        // 1. Tripwire/area nodes drag on their own (the start node is the object's cell) and select
        //    only that object; a start node of an object in a multi-selection moves the group instead.
        const n = store.nodeAt(c.x, c.z);
        const nd = getTrapType(n?.object.trapType);
        const inGroup = !!n && store.selectedObjectIds.length > 1 && store.isSelected(n.object.id);
        if (n && n.object.to && isSpan(nd) && (n.node === "end" || !inGroup)) {
          store.selectObject(n.object.id);
          dragRef.current = { kind: "span", id: n.object.id, footprint: nd.footprint, start: { x: n.object.x, z: n.object.z }, end: { ...n.object.to }, moving: n.node };
          break;
        }
        const o = store.objectAt(c.x, c.z);
        // 2. Shift-click toggles the top shown object in or out of the selection.
        if (o && e.shiftKey) { store.selectObjects([o.id], "toggle"); break; }
        // 3. Drag an object: the whole selection when it is part of it, else just it.
        if (o) {
          if (!store.isSelected(o.id)) store.selectObject(o.id);
          dragRef.current = { kind: "move", ids: [...store.selectedObjectIds], from: c, to: c };
          break;
        }
        // 4. An empty cell: drag a selection rectangle.
        dragRef.current = { kind: "objectRect", a: c, b: c, additive };
        store.changed();
        break;
      }
      case "place": {
        const pd = store.place.kind === "trap" ? getTrapType(store.place.trapType) : undefined;
        // Tripwires/areas: press sets the start node, drag moves the end node, release places.
        // With an object selected, a click copies it (its own shape comes along), no drag; with
        // several selected, a click stamps the group.
        if (!store.selectedObject && store.selectedObjects.length < 2 && isSpan(pd) && inBounds(lv, c.x, c.z)) {
          dragRef.current = { kind: "span", id: null, footprint: pd.footprint, start: c, end: c, moving: "end" };
          store.changed();
        } else store.placeObject(c.x, c.z);
        break;
      }
      case "link": {
        // Start from the selected object when it is on this cell (an egg sharing its cell with the
        // monster under it), else the topmost one.
        // Monsters never fire links, so on a shared cell the source is the topmost object that isn't one
        // (an egg placed before the monster in it still starts the link).
        const sel = store.selectedObject;
        const here = store.objectsAt(c.x, c.z);
        // NPCs never fire links either.
        const explicit = !!sel && sel.x === c.x && sel.z === c.z && sel.kind !== "monster" && sel.kind !== "npc" && store.isObjectShown(sel);
        const o = explicit ? sel : [...here].reverse().find((k) => k.kind !== "monster" && k.kind !== "npc") ?? store.objectAt(c.x, c.z);
        if (o) {
          store.selectObject(o.id);
          dragRef.current = { kind: "link", from: o.id, to: c, explicit, moved: false };
        } else store.setStatus("Link: drag from a trigger onto its target. To link to an object sharing the cell (a monster in an egg), select the egg first, then drag onto its own cell");
        break;
      }
    }
  }

  function onPointerMove(e: React.PointerEvent) {
    const d = dragRef.current;
    if (d?.kind === "pan") {
      const k = cellsPerPixel();
      camRef.current = { ...d.cam, x: d.cam.x - (e.clientX - d.sx) * k, z: d.cam.z - (e.clientY - d.sy) * k };
      applyCam();
      return;
    }
    if (d?.kind === "lasso") {
      const rect = hostRef.current!.getBoundingClientRect();
      d.pts.push({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    }
    const c = pick(e);
    setHover(c);
    if (!c || !d) return;
    switch (d.kind) {
      case "paint":
        if (c.x !== d.last.x || c.z !== d.last.z) {
          const cells: CellRef[] = [];
          for (const p of lineCells(d.last, c)) cells.push(...brushFootprint(p.x, p.z, store.brush.size, store.brush.shape));
          store.paintCells(cells);
          d.last = c;
        }
        break;
      case "rect":
      case "marquee":
      case "objectRect":
        if (c.x !== d.b.x || c.z !== d.b.z) { d.b = c; store.changed(); }
        break;
      case "move":
        d.to = c;
        break;
      case "link":
        if (c.x !== d.to.x || c.z !== d.to.z) d.moved = true;
        d.to = c;
        break;
      case "span": {
        const k = clampCell(store.level, c);
        if (k.x !== d[d.moving].x || k.z !== d[d.moving].z) { d[d.moving] = k; store.changed(); }
        break;
      }
    }
  }

  function onPointerUp(e: React.PointerEvent) {
    const d = dragRef.current;
    dragRef.current = null;
    hostRef.current?.releasePointerCapture(e.pointerId);
    if (!d) return;
    const lv = store.level;
    switch (d.kind) {
      case "paint":
        store.endStroke();
        break;
      case "rect":
        store.beginStroke(`${store.brush.mode} rect`);
        store.paintCells(rectCells(d.a, d.b));
        store.endStroke();
        break;
      case "marquee": {
        // A plain click (no drag) drops an existing selection.
        if (!d.additive && d.a.x === d.b.x && d.a.z === d.b.z && store.selection.length) {
          store.setSelection([]);
          break;
        }
        const cells = rectCells(d.a, d.b);
        store.setSelection(d.additive ? [...store.selection, ...cells] : cells);
        break;
      }
      case "lasso": {
        const xs = d.pts.map((p) => p.x), ys = d.pts.map((p) => p.y);
        const tiny = Math.max(...xs) - Math.min(...xs) < 4 && Math.max(...ys) - Math.min(...ys) < 4;
        if (!d.additive && (d.pts.length < 3 || tiny)) {
          store.setSelection([]);
          break;
        }
        const live = liveRef.current;
        if (!live || d.pts.length < 3) break;
        const cells: CellRef[] = [];
        for (let z = 0; z < lv.height; z++)
          for (let x = 0; x < lv.width; x++) {
            const p = live.renderer.worldToScreen(x, z, floorY(lv, x, z));
            if (p && pointInPolygon(p.x, p.y, d.pts)) cells.push({ x, z });
          }
        store.setSelection(d.additive ? [...store.selection, ...cells] : cells);
        break;
      }
      case "objectRect": {
        // A plain click (no drag, no Shift) on an empty cell deselects.
        if (!d.additive && d.a.x === d.b.x && d.a.z === d.b.z) {
          store.selectObject(null);
          break;
        }
        const ids = objectsInRect(lv, d.a, d.b, store.isObjectShown).map((o) => o.id);
        store.selectObjects(ids, d.additive ? "add" : "replace");
        break;
      }
      case "move":
        store.moveObjects(d.ids, d.to.x - d.from.x, d.to.z - d.from.z);
        break;
      case "span":
        if (d.id) store.setSpan(d.id, d.start, d.end);
        else store.placeObject(d.start.x, d.start.z, d.end);
        break;
      case "link": {
        // The topmost object on the target cell other than the source (so an egg links to the monster under it).
        // A plain click (no drag) only links on its own cell when the source was selected first
        // (select the egg, then click it with the Link tool); otherwise a click just selects.
        const src = lv.objects.find((o) => o.id === d.from);
        const ownCell = !!src && src.x === d.to.x && src.z === d.to.z;
        if (ownCell && !d.explicit && !d.moved) break;
        const here = store.objectsAt(d.to.x, d.to.z).filter((o) => o.id !== d.from);
        const target = here[here.length - 1];
        if (target) store.addLink(d.from, target.id);
        break;
      }
    }
    store.changed();
  }

  function onWheel(e: React.WheelEvent) {
    const c = camRef.current;
    // Zoom toward the cursor: keep the cell under the pointer fixed.
    const before = pick(e);
    c.h = Math.max(MIN_H, Math.min(MAX_H, c.h * Math.pow(1.0015, e.deltaY)));
    applyCam();
    if (before && hostRef.current) {
      const rect = hostRef.current.getBoundingClientRect();
      const k = cellsPerPixel();
      const px = e.clientX - rect.left - rect.width / 2;
      const py = e.clientY - rect.top - rect.height / 2;
      if (!store.tilt) {
        c.x = before.x + 0.5 - px * k - 0.5;
        c.z = before.z + 0.5 - py * k - 0.5;
        applyCam();
      }
    }
  }

  function onDoubleClick(e: React.MouseEvent) {
    const c = pick(e);
    if (!c) return;
    const o = store.objectAt(c.x, c.z);
    const dest = o?.kind === "stairs" ? (o.props.destination as { levelId: string; x: number; z: number } | null) : null;
    if (dest && store.levelById(dest.levelId)) {
      savedCams.set(dest.levelId, { x: dest.x, z: dest.z, h: camRef.current.h });
      store.setActiveLevel(dest.levelId);
    }
  }

  const hint = store.pickTarget
    ? "Pick destination cell"
    : store.pasting
      ? store.pasteKind === "objects" ? "Click to paste the objects (Esc to cancel)" : "Click to paste"
      : store.selection.length && ["paint", "rectFill", "flood"].includes(store.tool)
        ? "Painting limited to selection (Esc to deselect)"
        : null;

  return (
    <>
      <div
        ref={hostRef}
        className={styles.viewport}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => !dragRef.current && setHover(null)}
        onWheel={onWheel}
        onDoubleClick={onDoubleClick}
        onContextMenu={(e) => e.preventDefault()}
        style={{ cursor: spaceRef.current ? "grab" : "crosshair" }}
      />
      <svg ref={svgRef} className={styles.overlay} />
      {hint && <div className={`${styles.viewHint} ${base.warn}`}>{hint}</div>}
    </>
  );
}
