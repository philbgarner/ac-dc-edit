import { useState } from "react";
import type { EditorStore } from "../../model/store";
import { isSectionOpen } from "../../model/layoutPrefs";
import { findPlace, placeGroups, placeKey, recentPlace, type PlaceEntry } from "../../model/placeGroups";
import { Panel } from "../controls/Panel";
import { Section } from "../controls/Section";
import base from "../../styles/base.module.css";
import styles from "../../styles/objects.module.css";

const GROUPS = placeGroups();

/** The types the Place tool can put on the map: a find box, the last few used, then every type in groups. */
export default function ObjectPalette({ store }: { store: EditorStore }) {
  const [query, setQuery] = useState("");
  const activeKey = store.tool === "place" ? placeKey(store.place) : null;
  const choose = (e: PlaceEntry) => {
    store.place = e.spec;
    // Deselect, so the Place tool places this type rather than copying the selected object.
    store.selectedObjectIds = [];
    store.setTool("place");
    store.noteRecent(e.key);
  };
  const grid = (entries: readonly PlaceEntry[]) => (
    <div className={base.grid2}>
      {entries.map((e) => (
        <button key={e.key} className={`${styles.palBtn} ${e.key === activeKey ? base.active : ""}`} title={e.description ? `${e.label}: ${e.description}` : e.label} onClick={() => choose(e)}>
          <span className={styles.palIcon} style={{ color: e.key === activeKey ? undefined : e.colour }}>{e.icon}</span> {e.label}
        </button>
      ))}
    </div>
  );

  const finding = query.trim() !== "";
  const found = findPlace(GROUPS, query);
  const recent = recentPlace(GROUPS, store.layout.recent);
  return (
    <Panel title="Place">
      <div className={base.row}>
        <input
          className={base.grow} value={query} placeholder="Find an object" aria-label="Find an object" title="Words from its name or description. Enter picks the first; Escape clears"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && found.length) choose(found[0]);
            else if (e.key !== "Escape") return;
            setQuery("");
            e.currentTarget.blur();
          }}
        />
      </div>
      {finding && (found.length ? grid(found) : <div className={base.muted}>No objects match.</div>)}
      {!finding && (
        <>
          {recent.length > 0 && <><div className={base.palGroup}>Recent</div>{grid(recent)}</>}
          {GROUPS.map((g) => {
            const id = `objects.${g.id}` as const;
            const open = isSectionOpen(store.layout, id);
            const active = open ? undefined : g.entries.find((e) => e.key === activeKey);
            return (
              <Section
                key={g.id} open={open} onToggle={(on) => store.setSectionOpen(id, on)} summary={g.entries.length}
                title={active ? <>{g.title} <span className={base.muted}>· {active.label}</span></> : g.title}
              >
                {grid(g.entries)}
              </Section>
            );
          })}
        </>
      )}
    </Panel>
  );
}
