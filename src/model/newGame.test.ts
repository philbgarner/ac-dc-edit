import { describe, expect, it } from "vitest";
import type { NewProjectBuild } from "../llm/promptProject";
import type { Proposal } from "../llm/proposal";
import { defaultNewGameForm, newGameOptions, openNewProject, setCopySettings } from "./newGame";
import { createProject } from "./ops";
import { EditorStore } from "./store";

const proposal = (levelId: string, rows: Proposal["rows"] = [], warnings: string[] = []): Proposal =>
  ({ levelId, source: "generate", title: "T", notes: "", rows, roomText: [], warnings });

/** A store with an undo step and an open proposal. */
function busyStore() {
  const store = new EditorStore(createProject({ title: "Old" }));
  store.placeObject(1, 1);
  store.setProposal(proposal(store.level.id), { levelId: store.level.id, theme: "old", avoid: [], density: "rich", spriteNames: [] });
  expect(store.history.canUndo).toBe(true);
  return store;
}

function promptBuild(rows: Proposal["rows"], warnings: string[] = []): NewProjectBuild {
  const project = createProject({ title: "New" });
  const levelId = project.levels[0].id;
  return {
    project, status: "Generated it",
    prompt: { proposal: proposal(levelId, rows, warnings), furnish: { levelId, theme: "wet", avoid: ["fire"], density: "sparse", spriteNames: [] } },
  };
}

describe("the New project form", () => {
  it("starts from the built-in defaults", () => {
    expect(defaultNewGameForm()).toMatchObject({ title: "", mode: "auto", copySettings: false, fromPrompt: false, level: { width: 64, height: 64 } });
  });

  it("follows the current project's mode while settings are copied", () => {
    const form = { ...defaultNewGameForm(), title: "Mine", mode: "realtime" as const };
    const { gameplay } = createProject({ mode: "turnBased" });
    const on = setCopySettings(form, true, { gameplay });
    expect(on).toEqual({ ...form, copySettings: true, mode: "turnBased" });
    expect(on.level).toBe(form.level);
    expect(setCopySettings(on, false, { gameplay })).toEqual({ ...form, copySettings: false, mode: "auto" });
  });

  it("copies from the current project only when ticked", () => {
    const current = createProject();
    const form = defaultNewGameForm();
    expect(newGameOptions(form, current)).toEqual({ title: "", mode: "auto", level: form.level });
    expect(newGameOptions({ ...form, copySettings: true }, current).copyFrom).toBe(current);
  });
});

describe("openNewProject", () => {
  it("replaces the project and drops the old history and proposal", () => {
    const store = busyStore();
    const project = createProject({ title: "New" });
    openNewProject(store, { project, status: null });
    expect(store.project).toBe(project);
    expect(store.history.canUndo).toBe(false);
    expect(store.llmProposal).toBeNull();
    expect(store.pendingFurnish).toBeNull();
    expect(store.furnish).toBeNull();
    expect(store.status).toBe("New project");
  });

  it("shows a proposal with rows, then Furnish once it is discarded", () => {
    const store = busyStore();
    const built = promptBuild([{ key: "r0", roomId: 1, label: "Rat", objects: [], links: [], checked: true }]);
    openNewProject(store, built);
    expect(store.llmProposal).toBe(built.prompt!.proposal);
    expect(store.layout.workspace).toBe("rooms");
    expect(store.level.id).toBe(built.prompt!.proposal.levelId);
    expect(store.status).toBe("Generated it");
    expect(store.furnish).toBeNull();
    store.discardProposal();
    expect(store.furnish).toMatchObject({ levelId: store.level.id, theme: "wet", avoid: ["fire"], density: "sparse" });
  });

  it("opens Furnish at once when there is nothing to place", () => {
    const store = busyStore();
    openNewProject(store, promptBuild([], ["No room for it"]));
    expect(store.llmProposal).toMatchObject({ source: "furnish", rows: [] }); // the open session's own, not the prompt's
    expect(store.furnish).toMatchObject({ levelId: store.level.id, theme: "wet" });
    expect(store.status).toBe("Level created; nothing to place; No room for it");
  });
});
