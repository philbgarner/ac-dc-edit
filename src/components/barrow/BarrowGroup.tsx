import { useState } from "react";
import type { EditorStore } from "../../model/store";
import type { AtlasBundle } from "../../engine/placeholderAtlas";
import { Panel } from "../controls/Panel";
import DecorateModal from "./DecorateModal";
import FurnishPanel from "./FurnishPanel";
import ProposalPanel from "./ProposalPanel";
import base from "../../styles/base.module.css";

/** Where the barrow features for rooms start, then the open Furnish session or Proposal. */
export default function BarrowGroup({ store, atlas }: { store: EditorStore; atlas: AtlasBundle | null }) {
  const [decorating, setDecorating] = useState(false);
  const busy = store.llmProposal ? "Apply or discard the current proposal first" : undefined;
  return (
    <>
      <Panel title="Fill rooms with barrow">
        <div className={base.row}>
          <button
            disabled={!!busy || !atlas}
            title={busy ?? "Furnish this level's rooms by theme, with ideas from the local LLM (barrow)"}
            onClick={() => atlas && store.openFurnish({ levelId: store.level.id, theme: "", avoid: [], density: "moderate", spriteNames: atlas.spriteNames })}
          >
            Furnish…
          </button>
          <button
            disabled={!!busy}
            title={busy ?? "Ask the local LLM (barrow) for monsters, loot and traps for this level's rooms"}
            onClick={() => setDecorating(true)}
          >
            Decorate…
          </button>
        </div>
        {decorating && <DecorateModal store={store} onClose={() => setDecorating(false)} />}
      </Panel>
      {store.furnish && <FurnishPanel key={store.furnish.id} store={store} />}
      <ProposalPanel store={store} />
    </>
  );
}
