import { useRef, type KeyboardEvent } from "react";
import type { EditorStore } from "../../model/store";
import { WORKSPACE_LABELS, WORKSPACES } from "../../model/layoutPrefs";
import type { UiFont } from "../../ui/uiFontPreference";
import { TextInput } from "../controls/Inputs";
import { Menu, MenuItem } from "../controls/Menu";
import PreviewSplitButton from "./PreviewSplitButton";
import { panelId, tabId } from "./tabIds";
import base from "../../styles/base.module.css";
import controls from "../../styles/controls.module.css";
import styles from "../../styles/shell.module.css";

const FONTS: { id: UiFont; label: string; title: string }[] = [
  { id: "classic", label: "Font: IBM VGA", title: "IBM VGA pixel font (Classic)" },
  { id: "current", label: "Font: Current", title: "The previous monospace font (Current)" },
];

interface Props {
  store: EditorStore;
  uiFont: UiFont;
  onUiFont: (v: UiFont) => void;
  /** The texture pack has loaded. */
  canOpenTextures: boolean;
  onNew: () => void;
  onOpen: () => void;
  onSave: () => void;
  onExport: () => void;
  onTextures: () => void;
}

export default function TopBar({ store, uiFont, onUiFont, canOpenTextures, onNew, onOpen, onSave, onExport, onTextures }: Props) {
  const nothingSelected = !store.selection.length && !store.selectedObjectIds.length;
  return (
    <div className={styles.topBar}>
      <span className={styles.title}>Atomic Core Editor</span>
      <Menu label="File ▾" title="New, open, save and export">
        {(close) => {
          const run = (f: () => void) => () => { close(); f(); };
          return (
            <>
              <MenuItem onPick={run(onNew)}>New</MenuItem>
              <MenuItem onPick={run(onOpen)}>Open…</MenuItem>
              <MenuItem onPick={run(onSave)} shortcut="Ctrl+S" title="A zip with the project, its sounds, skies and texture pack">Save</MenuItem>
              <MenuItem onPick={run(onExport)} title="A zip with the game JSON and the texture pack (PNG + JSON), ready for the runtime">Export for game</MenuItem>
            </>
          );
        }}
      </Menu>
      <Menu label="Edit ▾" title="Cut, copy, paste and the editor's font" active={store.pasting}>
        {(close) => {
          const run = (f: () => void) => () => { close(); f(); };
          return (
            <>
              <MenuItem disabled={nothingSelected} onPick={run(() => store.cut())} shortcut="Ctrl+X" title="The cell selection, else the selected objects">Cut</MenuItem>
              <MenuItem disabled={nothingSelected} onPick={run(() => store.copy())} shortcut="Ctrl+C" title="The cell selection, else the selected objects">Copy</MenuItem>
              <MenuItem disabled={!store.canPaste} onPick={run(() => store.startPaste())} shortcut="Ctrl+V" title="Whichever was copied last">Paste</MenuItem>
              <div className={controls.menuSep} />
              {FONTS.map((f) => <MenuItem key={f.id} checked={uiFont === f.id} title={f.title} onPick={run(() => onUiFont(f.id))}>{f.label}</MenuItem>)}
            </>
          );
        }}
      </Menu>
      <div className={styles.projectTitle} title="The project's title">
        <TextInput value={store.project.meta.title} onChange={(v) => store.setTitle(v)} />
      </div>
      <button disabled={!store.history.canUndo} onClick={() => store.undo()} title="Ctrl+Z">Undo</button>
      <button disabled={!store.history.canRedo} onClick={() => store.redo()} title="Ctrl+Y / Ctrl+Shift+Z">Redo</button>
      <WorkspaceTabs store={store} />
      <span className={styles.spacer} />
      <button onClick={onTextures} disabled={!canOpenTextures} title="Texture pack & pixel editor">Textures…</button>
      <PreviewSplitButton store={store} />
    </div>
  );
}

/** The tabs that switch the left column. Left and Right move between them. */
function WorkspaceTabs({ store }: { store: EditorStore }) {
  const list = useRef<HTMLDivElement>(null);
  const active = store.layout.workspace;
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    // A clicked tab keeps the focus under the preview, where the arrow keys turn the party.
    if (!step || store.preview) return;
    // The map pans on the window's arrow keys.
    e.preventDefault();
    e.stopPropagation();
    const i = (WORKSPACES.indexOf(active) + step + WORKSPACES.length) % WORKSPACES.length;
    store.setWorkspace(WORKSPACES[i]);
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[i]?.focus();
  };
  return (
    <div ref={list} className={styles.workspaceTabs} role="tablist" aria-label="Workspaces" onKeyDown={onKeyDown}>
      {WORKSPACES.map((w) => (
        <button
          key={w} id={tabId(w)} role="tab" aria-selected={w === active} aria-controls={panelId(w)} tabIndex={w === active ? 0 : -1}
          className={w === active ? base.active : ""} onClick={() => store.setWorkspace(w)}
        >
          {WORKSPACE_LABELS[w]}
        </button>
      ))}
    </div>
  );
}
