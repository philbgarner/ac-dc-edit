import { useState } from "react";
import type { EditorStore } from "../../model/store";
import { Checkbox } from "../controls/Checkbox";
import { IntInput } from "../controls/Inputs";
import type { AtlasBundle } from "../../engine/placeholderAtlas";
import { generateLevelContent } from "../../engine/generateLevel";
import { BSP_DEFAULTS, CAVE_DEFAULTS, type BspKnobs, type CaveKnobs } from "../../model/roomGraph";
import { PALETTE } from "../../palette";
import { levelSettingsFrom } from "../../model/levelSettings";
import PromptLevelModal from "../barrow/PromptLevelModal";
import { Select } from "../controls/Select";
import { InlineRename } from "../controls/InlineRename";
import { randomSeed } from "../../ui/labels";
import styles from "../../styles/shell.module.css";

export default function LevelTabs({ store, atlas, onDungeon }: { store: EditorStore; atlas: AtlasBundle | null; onDungeon: () => void }) {
  const [adding, setAdding] = useState(false);
  const [size, setSize] = useState({ w: 64, h: 64 });
  const [kind, setKind] = useState<"empty" | "bsp" | "cellular" | "prompt">("empty");
  const [bsp, setBsp] = useState<BspKnobs>(() => ({ ...BSP_DEFAULTS, seed: randomSeed() }));
  const [cave, setCave] = useState<CaveKnobs>(() => ({ ...CAVE_DEFAULTS, seed: randomSeed() }));
  const [generating, setGenerating] = useState(false);
  const [promptOpen, setPromptOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const levels = store.project.levels;

  async function createLevel() {
    const name = `Level ${levels.length + 1}`;
    if (kind === "prompt") {
      // Like Decorate…, never replace an open proposal: two proposals must not overlap.
      if (store.llmProposal) { alert("Apply or discard the current proposal first."); return; }
      setPromptOpen(true);
      return;
    }
    if (kind === "empty") {
      store.addLevel(name, size.w, size.h);
      setAdding(false);
      return;
    }
    setGenerating(true);
    try {
      const options = kind === "bsp" ? { generator: kind, ...bsp } : { generator: kind, ...cave };
      store.addLevel(name, size.w, size.h, await generateLevelContent(size.w, size.h, options, PALETTE));
      setAdding(false);
    } catch (e) {
      alert(`Couldn't generate the level: ${(e as Error).message}`);
    } finally {
      setGenerating(false);
    }
  }

  return (
    <>
      {levels.map((l) =>
        renaming === l.id ? (
          <InlineRename key={l.id} value={l.name} onDone={(name) => { if (name !== null) store.renameLevel(l.id, name); setRenaming(null); }} />
        ) : (
          <span
            key={l.id}
            className={`${styles.tab} ${l.id === store.level.id ? styles.tabActive : ""}`}
            title={`${l.name} (double-click to rename)`}
            onClick={() => store.setActiveLevel(l.id)}
            onDoubleClick={() => setRenaming(l.id)}
          >
            {l.id === store.project.startLevelId ? "★ " : ""}
            {l.name}
          </span>
        ),
      )}
      {adding ? (
        <>
          <IntInput value={size.w} min={8} max={256} onChange={(w) => setSize({ ...size, w })} />×
          <IntInput value={size.h} min={8} max={256} onChange={(h) => setSize({ ...size, h })} />
          <Select
            value={kind} onChange={setKind}
            title="Empty: solid rock to dig out. Rooms and Cave run atomic-core's dungeon generator. From prompt asks the local barrow model for a dungeon brief."
            options={[
              { value: "empty", label: "Empty" },
              { value: "bsp", label: "Rooms (BSP)" },
              { value: "cellular", label: "Cave" },
              { value: "prompt", label: "From prompt…", disabled: !!store.llmProposal, title: store.llmProposal ? "Apply or discard the current proposal first" : undefined },
            ]}
          />
          {kind === "bsp" && (
            <>
              <label title="The same seed and knobs give the same layout">
                seed <IntInput value={bsp.seed} min={0} max={999999} onChange={(seed) => setBsp({ ...bsp, seed })} />
              </label>
              <button title="Pick a fresh random seed" onClick={() => setBsp({ ...bsp, seed: randomSeed() })}>New seed</button>
              <label title="Smallest and largest room side, in cells">
                Rooms <IntInput value={bsp.minRoomSize} min={3} max={20} onChange={(minRoomSize) => setBsp({ ...bsp, minRoomSize })} />–
                <IntInput value={bsp.maxRoomSize} min={3} max={30} onChange={(maxRoomSize) => setBsp({ ...bsp, maxRoomSize })} />
              </label>
              <label title="Corridor width, in cells">
                Corridor <IntInput value={bsp.corridorWidth} min={1} max={3} onChange={(corridorWidth) => setBsp({ ...bsp, corridorWidth })} />
              </label>
            </>
          )}
          {kind === "cellular" && (
            <>
              <label title="The same seed and knobs give the same cave">
                seed <IntInput value={cave.seed} min={0} max={999999} onChange={(seed) => setCave({ ...cave, seed })} />
              </label>
              <button title="Pick a fresh random seed" onClick={() => setCave({ ...cave, seed: randomSeed() })}>New seed</button>
              <label title="Starting rock fill: higher gives tighter, smaller caves">
                Fill % <IntInput value={cave.fill} min={35} max={60} onChange={(fill) => setCave({ ...cave, fill })} />
              </label>
              <Checkbox title="Raise the ceiling toward the middle of each cave" checked={cave.vaultedCeiling} onChange={(on) => setCave({ ...cave, vaultedCeiling: on })} label="Vaulted ceiling" />
              <Checkbox title="Dip the floor in hollows inside each cave" checked={cave.sunkenFloor} onChange={(on) => setCave({ ...cave, sunkenFloor: on })} label="Sunken floor" />
            </>
          )}
          <button disabled={generating} onClick={() => void createLevel()}>Create</button>
          {promptOpen && (
            <PromptLevelModal store={store} atlas={atlas} initial={levelSettingsFrom(store.level, size.w, size.h)} onClose={() => { setPromptOpen(false); setAdding(false); }} />
          )}
          <button disabled={generating} title={generating ? "Generating…" : undefined} onClick={() => setAdding(false)}>Cancel</button>
        </>
      ) : (
        <>
          <button title="Add level" onClick={() => setAdding(true)}>+ Level</button>
          <button title="How the levels connect, and what is wrong with them" onClick={onDungeon}>Dungeon…</button>
        </>
      )}
    </>
  );
}
