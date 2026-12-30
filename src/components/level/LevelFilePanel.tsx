import type { EditorStore } from "../../model/store";
import type { AtlasBundle } from "../../engine/placeholderAtlas";
import { isZip } from "../../export/gameZip";
import { buildLevelZip, LEVEL_ZIP_EXT, readLevelZip } from "../../export/projectZip";
import { downloadBlob, pickFiles, safeFilename } from "../../model/persistence";
import {
  exportLevelFile, levelFileFromJson, otherStartLevelIds, overwriteConfirmText, parseLevelFile, planLevelImport, serializeLevelFile, type PlayerStartChoice,
} from "../../model/levelFile";
import { Panel } from "../controls/Panel";
import base from "../../styles/base.module.css";

/** The active level as a file, a level from a file, and deleting the active level. */
export default function LevelFilePanel({ store, atlas }: { store: EditorStore; atlas: AtlasBundle | null }) {
  function exportLevel() {
    try {
      const name = store.level.name;
      const zip = buildLevelZip(safeFilename(name), serializeLevelFile(exportLevelFile(store.project, store.level.id))) as Uint8Array<ArrayBuffer>;
      downloadBlob(safeFilename(name) + LEVEL_ZIP_EXT, new Blob([zip], { type: "application/zip" }));
      store.setStatus(`Exported level "${name}"`);
    } catch (e) {
      alert(`Couldn't export level: ${(e as Error).message}`);
    }
  }

  async function importLevel() {
    const [picked] = await pickFiles(".zip,.json,application/zip,application/json", false);
    if (!picked) return;
    try {
      const bytes = new Uint8Array(await picked.arrayBuffer());
      const zip = isZip(bytes) ? readLevelZip(bytes) : null;
      const file = zip ? parseLevelFile(zip.data) : levelFileFromJson(new TextDecoder().decode(bytes));
      const plan = planLevelImport(store.project, file, atlas ? new Set(atlas.tileNames) : undefined);
      if (plan.target && !confirm(overwriteConfirmText(plan, file.level.name))) return;
      let choice: PlayerStartChoice | undefined;
      if (plan.playerStartConflict) {
        const where = otherStartLevelIds(store.project, plan).map((id) => store.levelById(id)?.name ?? id).join(", ");
        // Two confirms: OK on the first keeps the existing start, Cancel there asks about keeping the imported one.
        if (confirm(`"${file.level.name}" has a player start, and ${where} already has one.\n\nOK: keep the existing player start (the imported one is removed).\nCancel: go on to other choices.`)) choice = "keepExisting";
        else if (confirm(`Keep the imported player start instead (the one in ${where} is removed)?\n\nOK: keep the imported player start.\nCancel: cancel the whole import.`)) choice = "keepImported";
        else return;
      }
      store.importLevel(file, plan, choice);
      if (zip?.missing.length) store.setStatus(`${store.status}, warning: missing from the zip: ${zip.missing.join(", ")}`);
    } catch (e) {
      alert(`Couldn't import level: ${(e as Error).message}`);
    }
  }

  return (
    <Panel title="Level file">
      <div className={base.row}>
        <button title="Save the active level to its own zip, with the sounds and sky it uses" onClick={exportLevel}>Export level</button>
        <button title="Add a level from a file, or replace the same-named level" onClick={importLevel}>Import level</button>
      </div>
      {store.project.levels.length > 1 && (
        <div className={base.row}>
          <button
            title="Delete this level"
            onClick={() => {
              if (confirm(`Delete "${store.level.name}"? This can't be undone.`)) store.deleteLevel(store.level.id);
            }}
          >
            Delete level
          </button>
        </div>
      )}
    </Panel>
  );
}
