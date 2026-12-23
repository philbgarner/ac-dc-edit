import { useMemo } from "react";
import { useLoader } from "@react-three/fiber";
import * as THREE from "three";
import fontMap from "../assets/font-map.json";

interface CharInfo {
  x: number;
  w: number;
  blank?: boolean;
}

interface Props {
  text: string;
  x: number;
  y: number;
  fg?: string;
  bg?: string;
  z?: number;
  onClick?: () => void;
  onMouseOver?: () => void;
  onMouseOut?: () => void;
}

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAG = /* glsl */ `
  uniform sampler2D fontTexture;
  uniform vec3 fgColor;
  uniform vec4 bgColor;
  varying vec2 vUv;
  void main() {
    vec4 s = texture2D(fontTexture, vUv);
    // Font ink: high alpha, dark pixel (r < 0.5).
    // Background: transparent or white.
    if (s.a > 0.5 && s.r < 0.5) {
      gl_FragColor = vec4(fgColor, 1.0);
    } else {
      gl_FragColor = bgColor;
    }
  }
`;

const chars = fontMap.chars as Record<string, CharInfo>;
const TW = fontMap.textureWidth;
const TH = fontMap.textureHeight;
const CH = fontMap.charHeight;

export default function PixelText({
  text,
  x,
  y,
  fg = "#ffffff",
  bg = "transparent",
  z = 1,
  onClick = () => {},
  onMouseOut = () => {},
  onMouseOver = () => {},
}: Props) {
  const texture = useLoader(THREE.TextureLoader, "/eighties-v1.png");

  const material = useMemo(() => {
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.needsUpdate = true;

    const fgC = new THREE.Color(fg);
    const bgC = new THREE.Color(bg === "transparent" ? "#000000" : bg);
    const bgAlpha = bg === "transparent" ? 0.0 : 1.0;

    return new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        fontTexture: { value: texture },
        fgColor: { value: fgC },
        bgColor: { value: new THREE.Vector4(bgC.r, bgC.g, bgC.b, bgAlpha) },
      },
      transparent: true,
      depthTest: false,
      side: THREE.DoubleSide,
    });
  }, [texture, fg, bg]);

  const geometry = useMemo(() => {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    let cursor = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const info: CharInfo = chars[ch] ?? fontMap.defaultChar;
      const cw = info.w;

      if (!info.blank) {
        const x0 = cursor;
        const x1 = cursor + cw;
        // y-down world: build quad with vertices ordered bottom→top in world-y
        // so the triangles are CCW in NDC (where y-down projection flips y).
        // Mesh origin is the top-left corner; y=CH is the bottom edge on screen.
        const y0 = CH; // world-bottom of quad (screen-bottom)
        const y1 = 0; // world-top of quad (screen-top)

        const u0 = info.x / TW;
        const u1 = (info.x + cw) / TW;
        const v0 = 0; // bottom of glyph (PNG row 7, flipY v=0)
        const v1 = CH / TH; // top of glyph   (PNG row 0, flipY v=1)

        const base = positions.length / 3;
        positions.push(x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y1, 0);
        uvs.push(u0, v0, u1, v0, u1, v1, u0, v1);
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }

      cursor += cw;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array(positions), 3),
    );
    geo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uvs), 2));
    geo.setIndex(indices);
    geo.computeBoundingSphere();
    return geo;
  }, [text]);

  return (
    <mesh
      geometry={geometry}
      material={material}
      position={[x, y, z]}
      onClick={onClick}
      onPointerOver={onMouseOver}
      onPointerOut={onMouseOut}
    />
  );
}
