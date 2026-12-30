// The Dungeon window's Loot section: what a level's loot is worth, by kind, and tools to make it more or less.
import { useState } from "react";
import type { EditorStore } from "../../model/store";
import type { Level, PlacedObject } from "../../model/types";
import { emptyContainers, groupTotal, itemsHeld, levelLoot, removeLoot, setCoins, takeItems, type HeldItem, type LootGroup } from "../../model/levelLoot";
import { objectLabel } from "../../traps/simulate";
import { Select } from "../controls/Select";
import { IntInput } from "../controls/Inputs";
import base from "../../styles/base.module.css";
import styles from "../../styles/level.module.css";

/** "1,234 gp" */
// eslint-disable-next-line react-refresh/only-export-components
export const gp = (n: number) => `${Math.round(n).toLocaleString("en")} gp`;

/** Where a line's worth comes from: "coins 1 gp, 3 × ring of protection 1,500 gp". Empty for coins or an item on the floor, which say it already. */
const partsOf = (g: LootGroup) => (g.key === "coins" || g.key.startsWith("item:") ? [] : [
  ...(g.coins > 0 ? [`coins ${gp(g.coins)}`] : []), ...(g.gems > 0 ? [`gems ${gp(g.gems)}`] : []), ...g.held.map((h) => `${h.count} × ${h.name} ${gp(h.worth)}`),
]).join(", ");

const MAX_TARGET = 1_000_000;

export default function DungeonLoot({ store, onEdit }: { store: EditorStore; onEdit: () => void }) {
  const [levelId, setLevelId] = useState(store.level.id);
  const [chosen, setChosen] = useState<string | null>(null);
  const [typedTarget, setTarget] = useState<number | null>(null);
  const [percent, setPercent] = useState(50);
  const [said, setSaid] = useState("");
  const [undoable, setUndoable] = useState(0);

  const level = store.levelById(levelId) ?? store.level;
  const loot = levelLoot(store.project, level);
  const group = loot.groups.find((g) => g.key === chosen);
  const scope = group ? group.key : null;
  const { coins, gems, items } = group ?? loot;
  const worth = group ? groupTotal(group) : loot.total;
  const target = typedTarget ?? Math.round(worth);
  const held = itemsHeld(loot, scope);
  const canHoldCoins = scope === null ? loot.groups.some((g) => g.key.startsWith("loot:") || g.key === "coins") : scope.startsWith("loot:") || scope === "coins";
  const canEmpty = scope === null ? loot.groups.some((g) => g.key.startsWith("loot:")) : scope.startsWith("loot:");
  const canRemove = scope === null ? loot.groups.some((g) => g.key !== "drops") : scope !== "drops";

  function edit(label: string, change: (l: Level) => number, done: (n: number) => string) {
    const n = store.editLoot(label, level.id, change);
    setSaid(n ? done(n) : "Nothing to change there");
    setTarget(null);
    if (!n) return;
    setUndoable((k) => k + 1);
    onEdit();
  }
  const coinsTo = (label: string, wanted: number) => edit(label, (l) => setCoins(l, scope, Math.max(0, wanted)), (n) => {
    const now = levelLoot(store.project, level);
    const after = scope === null ? now.total : groupTotal(now.groups.find((g) => g.key === scope) ?? now);
    return `Changed the coins in ${n} place${n === 1 ? "" : "s"}: now about ${gp(after)}${wanted < 0 ? ", all of it gems and items" : ""}`;
  });

  function take(item: HeldItem, count: number) {
    let from: PlacedObject[] = [];
    edit(`take out ${item.name}`, (l) => (from = takeItems(store.project, l, scope, item.key, count)).length, (n) => {
      const o = from[0];
      return n === 1 ? `Took ${item.name} ${o.kind === "item" ? "off the floor" : `from the ${o.kind === "loot" && o.props.type ? String(o.props.type) : objectLabel(o)}`} at (${o.x}, ${o.z})` : `Took out ${n} × ${item.name}`;
    });
  }

  return (
    <div className={`${base.list} ${styles.dungeonLoot}`}>
      <div className={base.row}>
        <strong>Loot</strong>
        <Select
          className={base.grow} title="The level to look at" value={level.id} options={store.project.levels.map((l) => ({ value: l.id, label: l.name }))}
          onChange={(id) => { setLevelId(id); setChosen(null); setTarget(null); setSaid(""); }}
        />
      </div>
      <div title="The average of what the game rolls">About {gp(loot.total)}: coins {gp(loot.coins)}, gems {gp(loot.gems)}, items {gp(loot.items)}</div>
      {loot.missing > 0 && <div className={base.warn}>{loot.missing} item{loot.missing === 1 ? " is" : "s are"} no longer in the catalogue, so the party gets nothing for {loot.missing === 1 ? "it" : "them"}.</div>}
      <div className={styles.dungeonLootList}>
        {loot.groups.length === 0 && <div className={base.muted}>No loot on this level. Decorate… (Rooms tab) can add some.</div>}
        {loot.groups.map((g) => (
          <button
            key={g.key} className={`${styles.dungeonLootRow} ${g.key === scope ? styles.dungeonLootChosen : ""}`} aria-pressed={g.key === scope}
            title={g.key === scope ? "Use the tools on all the loot" : "Use the tools on these only"}
            onClick={() => { setChosen(g.key === scope ? null : g.key); setTarget(null); }}
          >
            <span className={base.grow}>
              {g.count} × {g.label}
              {partsOf(g) && <span className={`${base.muted} ${styles.dungeonLootParts}`}>{partsOf(g)}</span>}
            </span>
            <span>{gp(groupTotal(g))}</span>
          </button>
        ))}
      </div>
      {loot.groups.length > 0 && (
        <>
          <div className={base.muted}>Change {group ? `only: ${group.label}` : "all of it (click a line for one kind)"}</div>
          <div className={base.row}>
            <button disabled={!canHoldCoins || coins === 0} onClick={() => coinsTo("halve coins", coins / 2)}>Halve coins</button>
            <button disabled={!canHoldCoins || coins === 0} onClick={() => coinsTo("double coins", coins * 2)}>Double coins</button>
          </div>
          <div className={base.row} title="Changes the coins until it is worth about this; gems and items stay">
            <span>Worth</span>
            <IntInput value={target} min={0} max={MAX_TARGET} disabled={!canHoldCoins} onChange={setTarget} />
            <span>gp</span>
            <button disabled={!canHoldCoins} onClick={() => coinsTo("set loot worth", target - gems - items)}>Set</button>
          </div>
          <div className={base.row}>
            <IntInput value={percent} min={1} max={100} onChange={setPercent} />
            <span>%</span>
            <button
              disabled={!canEmpty} title="Take the coins and gems out of containers until this share is empty. Those with items stay as they are"
              onClick={() => edit("empty containers", (l) => emptyContainers(l, scope, percent, Math.random), (n) => `Emptied ${n} container${n === 1 ? "" : "s"}`)}
            >Empty</button>
            <button
              disabled={!canRemove} title="Take this share off the level. Keys, linked things and containers with items stay"
              onClick={() => edit("remove loot", (l) => removeLoot(store.project, l, scope, percent, Math.random), (n) => `Removed ${n} thing${n === 1 ? "" : "s"}`)}
            >Remove</button>
            <span className={base.grow} />
            <button disabled={undoable === 0} title="Take back the last change made here" onClick={() => { store.undo(); setUndoable((k) => k - 1); setTarget(null); setSaid("Undone"); onEdit(); }}>Undo</button>
          </div>
        </>
      )}
      {held.length > 0 && (
        <>
          <div className={base.muted}>Items{group ? ` in: ${group.label}` : ""}</div>
          <div className={styles.dungeonLootList}>
            {held.map((h) => (
              <div key={h.key} className={base.row}>
                <span className={base.grow}>{h.count} × {h.name}</span>
                <span>{gp(h.worth)}</span>
                <button title={`Take out one ${h.name}, the last placed`} onClick={() => take(h, 1)}>−1</button>
                <button title={`Take out every ${h.name}${group ? " of this kind of loot" : " on the level"}`} onClick={() => take(h, h.count)}>All</button>
              </div>
            ))}
          </div>
        </>
      )}
      {said && <div>{said}</div>}
    </div>
  );
}
