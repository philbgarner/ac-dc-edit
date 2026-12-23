// A whole new project from a prompt-made level, for the New project dialog. It is built apart from the open project, so
// nothing is replaced until it is complete. Pure apart from ids.
import { createProject, type NewProjectOptions } from "../model/ops";
import { mergeItems } from "../model/items";
import { appendLevel } from "../model/levelBuild";
import { defaultNewLevelSettings } from "../model/levelSettings";
import type { GeneratedLevel } from "../model/roomGraph";
import type { PendingFurnish } from "../model/store";
import type { Project } from "../model/types";
import { briefProposal, type Density, type ParsedBrief } from "./briefFit";
import type { NewItem } from "./itemIdeas";
import type { Proposal } from "./proposal";

/** Everything a finished brief gives, ready to be put into a project. */
export interface PromptLevelBuild {
  brief: ParsedBrief;
  fit: { generated: GeneratedLevel; mapping: Map<string, number>; warnings: string[] };
  /** The ticked items, tinted for the final palette. */
  added: NewItem[];
  /** The brief's warnings, then the item warnings. */
  warnings: string[];
  seed: number;
  density: Density;
  avoid: string[];
  /** For Furnish. */
  theme: string;
}

export interface NewProjectBuild {
  project: Project;
  status: string | null;
  prompt?: { proposal: Proposal; furnish: PendingFurnish };
}

export function buildPromptProject(options: NewProjectOptions, build: PromptLevelBuild, spriteNames: readonly string[]): NewProjectBuild {
  const { brief, fit, added, seed, density, avoid } = build;
  const settings = options.level ?? defaultNewLevelSettings();
  const project = createProject({ ...options, title: options.title?.trim() || brief.title });
  project.levels = []; // the prompt's level takes the place of the empty "Level 1"
  project.items = mergeItems(project.items, added.map((n) => n.def)); // before the proposal, whose chests use them
  const { level, status } = appendLevel(project, brief.title.slice(0, 40) || "Level 1", settings.width, settings.height, fit.generated, settings);
  project.startLevelId = level.id; // also when the layout had no start cell
  const proposal = briefProposal(level, project, brief, fit.mapping, { seed, density, avoid, newItems: added });
  proposal.warnings = [...build.warnings, ...fit.warnings, ...proposal.warnings];
  return { project, status, prompt: { proposal, furnish: { levelId: level.id, theme: build.theme, avoid, density, spriteNames } } };
}
