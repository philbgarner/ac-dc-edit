import { useEffect, useRef } from "react";
import type { TileDraft, PixelTool } from "../../pixelEditor/types";
import {
  ERASE_COLOR,
  fillRect,
  floodFill,
  hexToRgba,
  paintLine,
  paintPixel,
} from "../../pixelEditor/pixelOps";

interface Props {
  tile: TileDraft;
  tool: PixelTool;
  color: string;
  secondaryColor: string;
  /** Called just before a stroke/fill first modifies the tile (snapshot for undo). It may adopt `target` into the tile. */
  onBeforeChange?: () => void;
  onChange: () => void;
  /** The canvas drawn and painted (same size as the tile). Default `tile.canvas`; the height view passes the height layer. */
  target?: HTMLCanvasElement;
  /** Draw only: no tools, and onBeforeChange / onChange never fire. */
  readOnly?: boolean;
}

function pickZoom(width: number, height: number): number {
  const longest = Math.max(width, height);
  return Math.max(4, Math.min(32, Math.floor(480 / longest)));
}

function drawCheckerboard(ctx: CanvasRenderingContext2D, w: number, h: number, cell: number) {
  for (let y = 0; y < h; y += cell) {
    for (let x = 0; x < w; x += cell) {
      const even = ((x / cell) + (y / cell)) % 2 === 0;
      ctx.fillStyle = even ? "#2a2a2a" : "#3a3a3a";
      ctx.fillRect(x, y, cell, cell);
    }
  }
}

export default function PixelCanvas({ tile, tool, color, secondaryColor, onBeforeChange, onChange, target, readOnly }: Props) {
  const displayRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const draggingRef = useRef(false);
  const lastPixelRef = useRef<{ x: number; y: number } | null>(null);
  const anchorRef = useRef<{ x: number; y: number } | null>(null);
  // Captured on mousedown so a drag stroke keeps using the button that started it,
  // regardless of which color is "active" — mousemove events don't report which
  // button initiated the drag, only mousedown/mouseup do.
  const strokeColorRef = useRef(ERASE_COLOR);

  const zoom = pickZoom(tile.width, tile.height);
  const dispW = tile.width * zoom;
  const dispH = tile.height * zoom;

  function redraw() {
    const disp = displayRef.current;
    if (!disp) return;
    const ctx = disp.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, dispW, dispH);
    drawCheckerboard(ctx, dispW, dispH, Math.max(4, zoom / 2));
    ctx.drawImage(target ?? tile.canvas, 0, 0, tile.width, tile.height, 0, 0, dispW, dispH);
    if (zoom >= 6) {
      ctx.strokeStyle = "rgba(255,255,255,0.12)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let gx = 0; gx <= tile.width; gx++) {
        ctx.moveTo(gx * zoom + 0.5, 0);
        ctx.lineTo(gx * zoom + 0.5, dispH);
      }
      for (let gy = 0; gy <= tile.height; gy++) {
        ctx.moveTo(0, gy * zoom + 0.5);
        ctx.lineTo(dispW, gy * zoom + 0.5);
      }
      ctx.stroke();
    }
  }

  useEffect(() => {
    redraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tile, target, zoom, tile.width, tile.height]);

  function getPixelAt(e: React.MouseEvent): { x: number; y: number } {
    const overlay = overlayRef.current!;
    const rect = overlay.getBoundingClientRect();
    const scaleX = overlay.width / rect.width;
    const scaleY = overlay.height / rect.height;
    const px = Math.floor(((e.clientX - rect.left) * scaleX) / zoom);
    const py = Math.floor(((e.clientY - rect.top) * scaleY) / zoom);
    return {
      x: Math.max(0, Math.min(tile.width - 1, px)),
      y: Math.max(0, Math.min(tile.height - 1, py)),
    };
  }

  function clearOverlay() {
    const overlay = overlayRef.current;
    if (!overlay) return;
    const ctx = overlay.getContext("2d");
    ctx?.clearRect(0, 0, dispW, dispH);
  }

  function drawMarqueePreview(a: { x: number; y: number }, b: { x: number; y: number }) {
    const overlay = overlayRef.current;
    if (!overlay) return;
    const ctx = overlay.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, dispW, dispH);
    const minX = Math.min(a.x, b.x) * zoom;
    const minY = Math.min(a.y, b.y) * zoom;
    const w = (Math.abs(a.x - b.x) + 1) * zoom;
    const h = (Math.abs(a.y - b.y) + 1) * zoom;
    ctx.strokeStyle = "#4080ff";
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1;
    ctx.strokeRect(minX + 0.5, minY + 0.5, w - 1, h - 1);
  }

  function tileCtx(): CanvasRenderingContext2D | null {
    return (target ?? tile.canvas).getContext("2d");
  }

  function handleMouseDown(e: React.MouseEvent) {
    if (readOnly) return;
    const pos = getPixelAt(e);
    // onBeforeChange runs first: it may adopt the target canvas into the tile (a new height layer).
    if (tool !== "marquee") onBeforeChange?.();
    const ctx = tileCtx();
    if (!ctx) return;
    draggingRef.current = true;

    if (tool === "marquee") {
      anchorRef.current = pos;
      drawMarqueePreview(pos, pos);
      return;
    }
    if (tool === "floodFill") {
      floodFill(ctx, pos.x, pos.y, hexToRgba(color));
      redraw();
      onChange();
      draggingRef.current = false;
      return;
    }
    // Left click paints with the primary color, right click with the secondary one.
    const paintColor =
      tool === "eraser" ? ERASE_COLOR : hexToRgba(e.button === 2 ? secondaryColor : color);
    strokeColorRef.current = paintColor;
    paintPixel(ctx, pos.x, pos.y, paintColor);
    lastPixelRef.current = pos;
    redraw();
  }

  function handleMouseMove(e: React.MouseEvent) {
    if (readOnly || !draggingRef.current) return;
    const pos = getPixelAt(e);
    const ctx = tileCtx();
    if (!ctx) return;

    if (tool === "marquee") {
      if (anchorRef.current) drawMarqueePreview(anchorRef.current, pos);
      return;
    }
    if (tool === "brush" || tool === "eraser") {
      const last = lastPixelRef.current ?? pos;
      paintLine(ctx, last.x, last.y, pos.x, pos.y, strokeColorRef.current);
      lastPixelRef.current = pos;
      redraw();
    }
  }

  function handleMouseUp(e: React.MouseEvent) {
    if (readOnly || !draggingRef.current) return;
    draggingRef.current = false;

    if (tool === "marquee" && anchorRef.current) {
      const pos = getPixelAt(e);
      onBeforeChange?.();
      const ctx = tileCtx();
      if (!ctx) return;
      fillRect(ctx, anchorRef.current.x, anchorRef.current.y, pos.x, pos.y, hexToRgba(color));
      anchorRef.current = null;
      clearOverlay();
      redraw();
      onChange();
      return;
    }
    if (tool === "brush" || tool === "eraser") {
      lastPixelRef.current = null;
      onChange();
    }
  }

  function handleMouseLeave() {
    if (readOnly) return;
    if (tool === "marquee" && draggingRef.current) {
      draggingRef.current = false;
      anchorRef.current = null;
      clearOverlay();
    } else if (draggingRef.current) {
      draggingRef.current = false;
      lastPixelRef.current = null;
      onChange();
    }
  }

  return (
    <div style={{ position: "relative", width: dispW, height: dispH, flexShrink: 0 }}>
      <canvas
        ref={displayRef}
        width={dispW}
        height={dispH}
        style={{ position: "absolute", top: 0, left: 0, imageRendering: "pixelated" }}
      />
      <canvas
        ref={overlayRef}
        width={dispW}
        height={dispH}
        style={{ position: "absolute", top: 0, left: 0, cursor: readOnly ? "default" : "crosshair" }}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseLeave}
        onContextMenu={(e) => e.preventDefault()}
      />
    </div>
  );
}
