/** The New project dialog's form, and opening what it built. Pure apart from the store passed in. */
import type { NewProjectBuild } from "../llm/promptProject";
import { defaultNewLevelSettings, type NewLevelSettings } from "./levelSettings";
import { DEFAULT_GAMEPLAY, effectiveMode, type NewProjectOptions } from "./ops";
import type { EditorStore } from "./store";
import type { PlayMode, Project } from "./types";

export interface NewGameForm {
  title: string;
  mode: PlayMode;
  level: NewLevelSettings;
  /** Copy graphics, gameplay and fluids from the open project. */
  copySettings: boolean;
  fromPrompt: boolean;
}

export function defaultNewGameForm(): NewGameForm {
  return { title: "", mode: effectiveMode(DEFAULT_GAMEPLAY), level: defaultNewLevelSettings(), copySettings: false, fromPrompt: false };
}

/** Tick or untick "Copy settings"; the mode field follows (it can still be changed after). */
export function setCopySettings(form: NewGameForm, on: boolean, current: Pick<Project, "gameplay">): NewGameForm {
  return { ...form, copySettings: on, mode: effectiveMode(on ? current.gameplay : DEFAULT_GAMEPLAY) };
}

export function newGameOptions(form: NewGameForm, current: Project): NewProjectOptions {
  return { title: form.title, mode: form.mode, level: form.level, ...(form.copySettings ? { copyFrom: current } : {}) };
}

/** Replace the open project with a finished one, then show its proposal, or Furnish when there is nothing to place. */
export function openNewProject(store: EditorStore, built: NewProjectBuild): void {
  store.replaceProject(built.project); // first: it clears the old proposal and Furnish session
  if (!built.prompt) {
    store.setStatus("New project");
    return;
  }
  const { proposal, furnish } = built.prompt;
  if (proposal.rows.length) {
    store.setProposal(proposal, furnish);
    store.setStatus(built.status ?? "New project");
  } else {
    store.openFurnish(furnish);
    store.setStatus(["Level created; nothing to place", ...proposal.warnings].join("; "));
  }
}
