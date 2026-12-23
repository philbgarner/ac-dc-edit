import { useMemo, type ReactNode } from "react";
import * as THREE from "three";
import PixelText from "./PixelText";

interface Props {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Shorthand for a single line of body text, inset by `padding`. Use `children` for anything more complex. */
  text?: string;
  fg?: string;
  borderColor?: string;
  /** 1px pixel-art outline drawn just outside the border. Pass `null` to omit it. */
  outlineColor?: string | null;
  borderThickness?: number;
  outlineThickness?: number;
  bgColor?: string;
  /** [top, bottom] — overrides `bgColor` with a vertical gradient when given. */
  bgGradient?: [string, string];
  /** Diagonal pixel-notch size cut from each corner. */
  cornerRadius?: number;
  /** Inset for `text`/`children` from the inner edge of the border. Defaults to a snug fit around the border. */
  padding?: number;
  z?: number;
  children?: ReactNode;
}

type Point = [number, number];

// Rectangle with each corner chamfered by `corner` world units (= pixels) —
// the classic single-pixel-notch "rounded" corner from 1990s pixel-art UI.
function notchedRectPoints(w: number, h: number, corner: number): Point[] {
  const c = Math.max(0, Math.min(corner, Math.min(w, h) / 2));
  return [
    [c, 0],
    [w - c, 0],
    [w, c],
    [w, h - c],
    [w - c, h],
    [c, h],
    [0, h - c],
    [0, c],
  ];
}

function buildFillGeometry(
  w: number,
  h: number,
  corner: number,
  topColor: THREE.Color,
  bottomColor: THREE.Color,
) {
  const pts = notchedRectPoints(w, h, corner);
  const positions: number[] = [w / 2, h / 2, 0];
  const colors: number[] = [];
  const centerColor = topColor.clone().lerp(bottomColor, 0.5);
  colors.push(centerColor.r, centerColor.g, centerColor.b);

  for (const [px, py] of pts) {
    positions.push(px, py, 0);
    const t = h === 0 ? 0 : py / h;
    const c = topColor.clone().lerp(bottomColor, t);
    colors.push(c.r, c.g, c.b);
  }

  const indices: number[] = [];
  for (let i = 0; i < pts.length; i++) {
    indices.push(0, i + 1, ((i + 1) % pts.length) + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute(
    "position",
    new THREE.BufferAttribute(new Float32Array(positions), 3),
  );
  geo.setAttribute(
    "color",
    new THREE.BufferAttribute(new Float32Array(colors), 3),
  );
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

export default function Panel({
  x,
  y,
  width,
  height,
  text,
  fg = "#f8f8f8",
  borderColor = "#8890c8",
  outlineColor = "#000000",
  borderThickness = 2,
  outlineThickness = 1,
  bgColor = "#101038",
  bgGradient,
  cornerRadius = 2,
  padding,
  z = 0,
  children,
}: Props) {
  const outlineInset = outlineColor ? outlineThickness : 0;
  const fillInset = outlineInset + borderThickness;
  const pad = padding ?? fillInset + 2;

  const outlineGeo = useMemo(() => {
    if (!outlineColor) return null;
    const col = new THREE.Color(outlineColor);
    return buildFillGeometry(width, height, cornerRadius, col, col);
  }, [width, height, cornerRadius, outlineColor]);

  const borderW = Math.max(width - 2 * outlineInset, 0);
  const borderH = Math.max(height - 2 * outlineInset, 0);
  const borderGeo = useMemo(() => {
    const col = new THREE.Color(borderColor);
    return buildFillGeometry(
      borderW,
      borderH,
      Math.max(cornerRadius - outlineInset, 0),
      col,
      col,
    );
  }, [borderW, borderH, cornerRadius, outlineInset, borderColor]);

  const fillW = Math.max(width - 2 * fillInset, 0);
  const fillH = Math.max(height - 2 * fillInset, 0);
  const fillGeo = useMemo(() => {
    const top = new THREE.Color(bgGradient ? bgGradient[0] : bgColor);
    const bottom = new THREE.Color(bgGradient ? bgGradient[1] : bgColor);
    return buildFillGeometry(
      fillW,
      fillH,
      Math.max(cornerRadius - fillInset, 0),
      top,
      bottom,
    );
  }, [fillW, fillH, cornerRadius, fillInset, bgColor, bgGradient]);

  return (
    <group position={[x, y, z]}>
      {outlineGeo && (
        <mesh geometry={outlineGeo} renderOrder={0}>
          <meshBasicMaterial
            vertexColors
            depthTest={false}
            depthWrite={false}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}
      <mesh
        geometry={borderGeo}
        renderOrder={1}
        position={[outlineInset, outlineInset, 0.001]}
      >
        <meshBasicMaterial
          vertexColors
          depthTest={false}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>
      <mesh
        geometry={fillGeo}
        renderOrder={2}
        position={[fillInset, fillInset, 0.002]}
      >
        <meshBasicMaterial
          vertexColors
          depthTest={false}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>
      {text !== undefined && (
        <PixelText text={text} x={pad} y={pad} fg={fg} bg="transparent" z={0.01} />
      )}
      {children}
    </group>
  );
}
