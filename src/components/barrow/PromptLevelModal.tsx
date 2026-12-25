// "+ Level → From prompt…": asks the local barrow API for a dungeon brief, shows it, then fits it onto the
// BSP generator, creates the level with the brief's room names and hands the hazards, monsters and loot to
// the Proposal panel, with a Furnish session to follow. It can also ask for new items that suit the brief; the ticked
// ones join the catalogue when the level is created. Cancel aborts the request (or stops the fit between seeds).
// The form, the requests and the fit are usePromptLevel's, shared with the New project dialog.
import { useCallback, useEffect, useState } from "react";
import type { EditorStore } from "../../model/store";
import Modal from "../controls/Modal";
import BarrowSettingsFields from "./BarrowSettingsFields";
import PromptLevelFields from "./PromptLevelFields";
import PromptResult from "./PromptResult";
import { usePromptLevel } from "./usePromptLevel";
import { briefProposal } from "../../llm/briefFit";
import type { AtlasBundle } from "../../engine/placeholderAtlas";
import { paletteChoices, type NewLevelSettings } from "../../model/levelSettings";
import NewLevelSettingsFields from "../level/NewLevelSettingsFields";
import base from "../../styles/base.module.css";
import styles from "../../styles/barrow.module.css";

export default function PromptLevelModal({ store, atlas, initial, onClose }: { store: EditorStore; atlas: AtlasBundle | null; initial: NewLevelSettings; onClose: () => void }) {
  const [levelSettings, setLevelSettings] = useState<NewLevelSettings>(() => initial);
  const palettes = paletteChoices(store.project.levels);
  const p = usePromptLevel({ size: levelSettings, palette: levelSettings.palette, project: () => store.project, atlas });
  const { phase, error, barrow, stop } = p;

  useEffect(() => {
    store.modalOpen = true;
    return () => { store.modalOpen = false; };
  }, [store]);

  function createLevel() {
    if (store.llmProposal) { alert("Apply or discard the current proposal first."); return; }
    void p.build((b) => {
      store.addItems(b.added.map((n) => n.def)); // they stay in the catalogue whatever becomes of the proposal
      const level = store.addLevel(b.brief.title.slice(0, 40) || `Level ${store.project.levels.length + 1}`, levelSettings.width, levelSettings.height, b.fit.generated, {
        palette: levelSettings.palette, defaultTextures: levelSettings.defaultTextures,
      });
      const proposal = briefProposal(level, store.project, b.brief, b.fit.mapping, { seed: b.seed, density: b.density, avoid: b.avoid, newItems: b.added });
      proposal.warnings = [...b.warnings, ...b.fit.warnings, ...proposal.warnings];
      // Furnish opens with this level's theme after the proposal is applied or discarded (at once when it has no rows).
      const furnish = { levelId: level.id, theme: b.theme, avoid: b.avoid, density: b.density, spriteNames: atlas?.spriteNames ?? [] };
      if (proposal.rows.length) store.setProposal(proposal, furnish);
      else {
        store.openFurnish(furnish);
        store.setStatus(["Level created; nothing to place", ...proposal.warnings].join("; "));
      }
      onClose();
    });
  }

  const cancel = useCallback(() => { if (!stop()) onClose(); }, [stop, onClose]);

  const running = phase === "running";
  const levelFields = <NewLevelSettingsFields store={store} value={levelSettings} onChange={setLevelSettings} atlas={atlas} palettes={palettes} />;
  const footer = (
    <>
      <span className={`${base.grow} ${error && error !== "Cancelled." ? base.warn : base.muted}`}>{running ? p.busyText : error ?? ""}</span>
      {phase === "result" && (
        <>
          <button onClick={p.back}>Back</button>
          <button onClick={p.regenerate} title="Ask again with a new seed">Regenerate</button>
          <button onClick={createLevel}>Create level</button>
        </>
      )}
      {phase === "form" && <button disabled={!p.canGenerate} onClick={p.generate}>Generate</button>}
      <button onClick={cancel} title={running ? "Stop the request" : "Close"}>Cancel</button>
    </>
  );

  return (
    <Modal title="New level from a prompt" className={styles.promptModal} onClose={cancel} footer={footer}>
      <div className={styles.promptBody}>
        {p.view === "result" && p.result ? (
          <>
            <PromptResult p={p} palette={levelSettings.palette} atlas={atlas} />
            <fieldset disabled={running} className={styles.promptFields}>{levelFields}</fieldset>
          </>
        ) : (
          <PromptLevelFields p={p}>
            {levelFields}
            <div className={base.muted}>Rooms and corridors (BSP).</div>
          </PromptLevelFields>
        )}
        <BarrowSettingsFields settings={barrow.settings} onChange={barrow.setSettings} health={barrow.health} onRecheck={barrow.recheck} />
      </div>
    </Modal>
  );
}
