// File > New: the new project's title, play mode and first level, optionally made from a prompt (usePromptLevel). The open
// project is only read until the new one is complete; Create project then replaces it in one go.
import { useCallback, useState } from "react";
import type { EditorStore } from "../../model/store";
import type { PlayMode } from "../../model/types";
import type { AtlasBundle } from "../../engine/placeholderAtlas";
import { createProject } from "../../model/ops";
import { paletteChoices } from "../../model/levelSettings";
import { defaultNewGameForm, newGameOptions, openNewProject, setCopySettings } from "../../model/newGame";
import { buildPromptProject } from "../../llm/promptProject";
import { PLAY_MODE_OPTIONS } from "../../ui/labels";
import BarrowSettingsFields from "../barrow/BarrowSettingsFields";
import PromptLevelFields from "../barrow/PromptLevelFields";
import PromptResult from "../barrow/PromptResult";
import { usePromptLevel } from "../barrow/usePromptLevel";
import NewLevelSettingsFields from "../level/NewLevelSettingsFields";
import { Checkbox } from "../controls/Checkbox";
import { TextInput } from "../controls/Inputs";
import Modal from "../controls/Modal";
import { Row } from "../controls/Panel";
import { Select } from "../controls/Select";
import base from "../../styles/base.module.css";
import styles from "../../styles/barrow.module.css";

export default function NewGameModal({ store, atlas, onSave, onClose }: { store: EditorStore; atlas: AtlasBundle | null; onSave: () => void; onClose: () => void }) {
  const [form, setForm] = useState(defaultNewGameForm);
  const { fromPrompt } = form;
  const palettes = paletteChoices(store.project.levels);
  const options = () => newGameOptions(form, store.project);
  // The item request sees the draft, never the open project.
  const p = usePromptLevel({ size: form.level, palette: form.level.palette, project: () => createProject(options()), atlas });
  const { phase, error, barrow, stop } = p;

  const cancel = useCallback(() => { if (!stop()) onClose(); }, [stop, onClose]);

  function createEmpty() {
    openNewProject(store, { project: createProject(options()), status: null });
    onClose();
  }

  function createFromPrompt() {
    void p.build((b) => {
      openNewProject(store, buildPromptProject(options(), b, atlas?.spriteNames ?? []));
      onClose();
    });
  }

  const running = phase === "running";
  const footer = (
    <>
      <span className={`${base.grow} ${error && error !== "Cancelled." ? base.warn : base.muted}`}>{running ? p.busyText : (fromPrompt && error) || ""}</span>
      {fromPrompt && phase === "result" && (
        <>
          <button onClick={p.back}>Back</button>
          <button onClick={p.regenerate} title="Ask again with a new seed">Regenerate</button>
          <button onClick={createFromPrompt}>Create project</button>
        </>
      )}
      {fromPrompt && phase === "form" && <button disabled={!p.canGenerate} onClick={p.generate}>Generate</button>}
      {!fromPrompt && <button onClick={createEmpty}>Create project</button>}
      <button onClick={cancel} title={running ? "Stop the request" : "Close"}>Cancel</button>
    </>
  );

  return (
    <Modal title="New project" className={styles.promptModal} onClose={cancel} footer={footer}>
      <div className={styles.promptBody}>
        <div className={base.muted}>Creating the new project replaces the current one, including its autosave. This can't be undone.</div>
        <div><button onClick={onSave}>Save current project</button></div>
        <fieldset disabled={running} className={styles.promptFields}>
          <Row label="Title">
            <TextInput value={form.title} placeholder={fromPrompt ? "from the brief" : "Untitled dungeon"} onChange={(title) => setForm((f) => ({ ...f, title }))} />
          </Row>
          <Row label="Play mode" title="How time passes in the preview and the exported game">
            <Select<PlayMode> value={form.mode} options={PLAY_MODE_OPTIONS} onChange={(mode) => setForm((f) => ({ ...f, mode }))} />
          </Row>
          <NewLevelSettingsFields store={store} value={form.level} onChange={(level) => setForm((f) => ({ ...f, level }))} atlas={atlas} palettes={palettes} />
          <Checkbox
            label="Copy settings from the current project" title="Graphics, gameplay and fluids"
            checked={form.copySettings} onChange={(on) => setForm((f) => setCopySettings(f, on, store.project))}
          />
          <Checkbox label="Make the first level from a prompt" checked={fromPrompt} onChange={(on) => setForm((f) => ({ ...f, fromPrompt: on }))} />
        </fieldset>
        {fromPrompt && (
          <>
            {p.view === "result" && p.result ? <PromptResult p={p} palette={form.level.palette} atlas={atlas} /> : <PromptLevelFields p={p} />}
            <BarrowSettingsFields settings={barrow.settings} onChange={barrow.setSettings} health={barrow.health} onRecheck={barrow.recheck} />
          </>
        )}
      </div>
    </Modal>
  );
}
