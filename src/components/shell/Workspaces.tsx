import type { ReactNode } from "react";
import type { EditorStore } from "../../model/store";
import type { AtlasBundle } from "../../engine/placeholderAtlas";
import { WORKSPACES, type Workspace } from "../../model/layoutPrefs";
import MusicSection from "../audio/MusicSection";
import SfxPanel from "../audio/SfxPanel";
import BarrowGroup from "../barrow/BarrowGroup";
import ColourPalettePanel from "../level/ColourPalettePanel";
import LevelFilePanel from "../level/LevelFilePanel";
import LevelSettingsPanel from "../level/LevelSettingsPanel";
import RoomsPanel from "../level/RoomsPanel";
import ObjectPalette from "../objects/ObjectPalette";
import BrushPanel from "../paint/BrushPanel";
import CoinsPanel from "../project/CoinsPanel";
import FluidsPanel from "../project/FluidsPanel";
import GameplayPanel from "../project/GameplayPanel";
import GraphicsPanel from "../project/GraphicsPanel";
import ItemsPanel from "../project/ItemsPanel";
import { panelId, tabId } from "./tabIds";
import styles from "../../styles/shell.module.css";

/**
 * The left column: one pane per tab. Every pane stays mounted and is only hidden, so nothing typed or
 * running is lost (closing FurnishPanel cancels every barrow request it waits for).
 */
export default function Workspaces({ store, atlas }: { store: EditorStore; atlas: AtlasBundle | null }) {
  const panes: Record<Workspace, ReactNode> = {
    map: <BrushPanel store={store} atlas={atlas} />,
    rooms: <><RoomsPanel store={store} /><BarrowGroup store={store} atlas={atlas} /></>,
    objects: <ObjectPalette store={store} />,
    level: <><LevelSettingsPanel store={store} atlas={atlas} /><ColourPalettePanel store={store} /><LevelFilePanel store={store} atlas={atlas} /></>,
    project: <><GameplayPanel store={store} /><GraphicsPanel store={store} /><FluidsPanel store={store} atlas={atlas} /><ItemsPanel store={store} atlas={atlas} /><CoinsPanel store={store} atlas={atlas} /></>,
    audio: <><SfxPanel store={store} /><MusicSection store={store} /></>,
  };
  return (
    <div className={styles.workspaces}>
      {WORKSPACES.map((w) => (
        <div key={w} id={panelId(w)} role="tabpanel" aria-labelledby={tabId(w)} className={styles.pane} hidden={w !== store.layout.workspace}>{panes[w]}</div>
      ))}
    </div>
  );
}
