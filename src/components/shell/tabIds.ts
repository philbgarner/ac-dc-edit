import type { Workspace } from "../../model/layoutPrefs";

/** Element ids that tie a workspace tab (TopBar) to its panel (Workspaces). */
export const tabId = (w: Workspace) => `workspace-tab-${w}`;
export const panelId = (w: Workspace) => `workspace-${w}`;
