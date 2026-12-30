import { useEffect, useRef, useState } from "react";
import type { SfxHandle } from "../../audio/player";
import { SFX_DEFAULTS, SFX_LIMITS, type SfxDef } from "../../model/sfx";
import type { EditorStore } from "../../model/store";
import { Checkbox } from "../controls/Checkbox";
import { FloatInput, IntInput } from "../controls/Inputs";
import { Row } from "../controls/Panel";
import { playInEditor } from "./playInEditor";
import base from "../../styles/base.module.css";

/** What handle.set() can't change while a sound plays. */
const fixedPart = (d: SfxDef) => JSON.stringify([d.sound, d.pitch, d.vary, d.lowpass !== undefined, d.highpass !== undefined]);

/** The settings of a sound, heard as they change while it plays. */
export default function SfxFields({ store, def, placed, held, ambient, onChange }: {
  store: EditorStore;
  def: SfxDef;
  /** It comes from a place, so it fades with distance. */
  placed: boolean;
  /** Its event lasts, so it can loop. */
  held: boolean;
  /** An ambient sound: it always loops. */
  ambient?: boolean;
  onChange: (def: SfxDef) => void;
}) {
  const [playing, setPlaying] = useState(false);
  const now = useRef<{ handle: SfxHandle; fixed: string; loop: boolean } | null>(null);
  const loop = ambient === true || def.loop === true;

  const play = (d: SfxDef) => {
    now.current?.handle.stop();
    const mine = { handle: playInEditor(store, d, loop), fixed: fixedPart(d), loop };
    now.current = mine;
    setPlaying(true);
    void mine.handle.ended.then(() => {
      if (now.current !== mine) return;
      now.current = null;
      setPlaying(false);
    });
  };
  const stop = () => now.current?.handle.stop();

  const key = JSON.stringify(def);
  useEffect(() => {
    const p = now.current;
    if (!p) return;
    if (p.fixed === fixedPart(def) && p.loop === loop) p.handle.set(def, 1);
    else play(def);
    // Only when a setting changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, loop]);
  useEffect(() => () => {
    const p = now.current;
    now.current = null;
    p?.handle.stop();
  }, []);

  const value = (k: keyof typeof SFX_LIMITS) => def[k] ?? SFX_DEFAULTS[k];
  const [minVolume, maxVolume] = SFX_LIMITS.volume;
  return (
    <>
      <Row label="Volume %" title="0 to 200%">
        <IntInput value={Math.round(value("volume") * 100)} min={minVolume * 100} max={maxVolume * 100} onChange={(v) => onChange({ ...def, volume: v / 100 })} />
      </Row>
      <Row label="Pitch" title="In semitones. Higher is also shorter, as with a tape played faster">
        <FloatInput value={value("pitch")} min={SFX_LIMITS.pitch[0]} max={SFX_LIMITS.pitch[1]} step={0.5} onChange={(pitch) => onChange({ ...def, pitch })} />
        <span className={base.muted}>higher is also shorter</span>
      </Row>
      <Row label="Vary ±" title="In semitones: a little different each time it plays">
        <FloatInput value={value("vary")} min={SFX_LIMITS.vary[0]} max={SFX_LIMITS.vary[1]} step={0.5} onChange={(vary) => onChange({ ...def, vary })} />
        <span className={base.muted}>different each time</span>
      </Row>
      <Row label="Low-pass (Hz)" title={`Muffles: cuts what is above. ${SFX_DEFAULTS.lowpass} = off`}>
        <IntInput value={value("lowpass")} min={SFX_LIMITS.lowpass[0]} max={SFX_LIMITS.lowpass[1]} onChange={(lowpass) => onChange({ ...def, lowpass })} />
        <span className={base.muted}>muffles</span>
      </Row>
      <Row label="High-pass (Hz)" title={`Thins: cuts what is below. ${SFX_DEFAULTS.highpass} = off`}>
        <IntInput value={value("highpass")} min={SFX_LIMITS.highpass[0]} max={SFX_LIMITS.highpass[1]} onChange={(highpass) => onChange({ ...def, highpass })} />
        <span className={base.muted}>thins</span>
      </Row>
      {placed && (
        <Row label="Fades out at" title="How far away (cells) it is silent. Nearer it is louder; walls don't muffle it">
          <IntInput value={value("range")} min={SFX_LIMITS.range[0]} max={SFX_LIMITS.range[1]} onChange={(range) => onChange({ ...def, range })} />
          <span className={base.muted}>cells</span>
        </Row>
      )}
      {held && (
        <Row label="Loop" title="Play over and over until it ends">
          <Checkbox checked={def.loop === true} onChange={(on) => onChange({ ...def, loop: on ? true : undefined })} />
        </Row>
      )}
      <div className={base.row}>
        <button onClick={() => (playing ? stop() : play(def))}>{playing ? "Stop" : "Play"}</button>
        <button onClick={() => onChange({ sound: def.sound })} title="Every setting back to its default">Reset</button>
      </div>
    </>
  );
}
