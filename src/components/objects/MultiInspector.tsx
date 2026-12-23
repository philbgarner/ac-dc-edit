import type { EditorStore } from "../../model/store";
import type { Facing } from "../../model/types";
import { commonFields, fieldDisabled, fieldValue, MIXED, selectionSummary, sharedValue } from "../../model/multiSelect";
import { paramEdit } from "../../traps/registry";
import { scaleOf } from "../../engine/liveLevel";
import type { AtlasBundle } from "../../engine/placeholderAtlas";
import { Panel, Row } from "../controls/Panel";
import { IntInput, TextInput } from "../controls/Inputs";
import { ParamField } from "./ParamField";
import { Select } from "../controls/Select";
import { FACINGS } from "../../ui/labels";
import base from "../../styles/base.module.css";
import styles from "../../styles/objects.module.css";

/** Cell-unit offset ↔ whole percent for the inputs. */
const pct = (v?: number) => Math.round((v ?? 0) * 100);

/**
 * The Inspector for 2+ selected objects: a per-type summary (click narrows the selection), then
 * only the fields every object shares. Each change applies to all of them as one undo step; values
 * that differ show "mixed". Links, warnings and per-object buttons stay single-object.
 */
export default function MultiInspector({ store, atlas }: { store: EditorStore; atlas: AtlasBundle | null }) {
  const objects = store.selectedObjects;
  const ids = objects.map((o) => o.id);
  const primary = store.primaryObject ?? objects[objects.length - 1];
  const { fixed, params } = commonFields(objects);
  const summary = selectionSummary(objects);
  const num = (v: unknown) => (v === MIXED ? { value: 0, mixed: true } : { value: v as number, mixed: false });

  const name = sharedValue(objects, (o) => String(o.props.name ?? ""));
  const facing = sharedValue(objects, (o) => o.facing ?? 0);
  const scale = num(sharedValue(objects, (o) => Math.round(scaleOf(o) * 100)));
  const offX = num(sharedValue(objects, (o) => pct(o.offsetX)));
  const offZ = num(sharedValue(objects, (o) => pct(o.offsetZ)));
  const offY = num(sharedValue(objects, (o) => pct(o.offsetY)));

  return (
    <Panel title={`${objects.length} selected`} extra={<button title="Delete them all (Del)" onClick={() => store.deleteObjects(ids)}>Delete</button>}>
      <div className={base.list}>
        {summary.map((g) => (
          <div key={g.label} className={styles.summaryItem} title={`Select only the ${g.label} objects`} onClick={() => store.selectObjects(g.ids, "replace")}>
            <span className={base.grow}>{g.label}</span>
            <span className={base.muted}>{g.ids.length}</span>
          </div>
        ))}
      </div>
      <div className={base.help}>Changes apply to every selected object. Drag one to move them all; Shift+R rotates, Ctrl+C copies them.</div>
      {fixed.includes("name") && (
        <Row label="Name">
          <TextInput value={name === MIXED ? "" : name} mixed={name === MIXED} placeholder="(type default)" onChange={(v) => store.updatePropsMany(ids, { name: v })} />
        </Row>
      )}
      {fixed.includes("facing") && (
        <Row label="Facing" title="Direction the objects face (Shift+R turns them all)">
          <Select
            className={base.grow} value={facing === MIXED ? 0 : facing} mixed={facing === MIXED}
            options={FACINGS.map((label, i) => ({ value: i, label }))}
            onChange={(f) => store.updateObjectsMany(ids, { facing: f as Facing }, `facing ${ids.length} objects`)}
          />
        </Row>
      )}
      {fixed.includes("scale") && (
        <Row label="Scale %" title="Sprite size in percent (10 to 400). It grows up from the floor; billboards only">
          <IntInput value={scale.value} mixed={scale.mixed} min={10} max={400} onChange={(v) => store.updateObjectsMany(ids, { scale: v / 100 }, `scale ${ids.length} objects`)} />
        </Row>
      )}
      {fixed.includes("offsets") && (
        <>
          <Row label="Offset % E / S" title="Visual shift within the cell, in percent of a cell (east, south). Negative = west / north.">
            <IntInput value={offX.value} mixed={offX.mixed} min={-50} max={50} onChange={(v) => store.updateObjectsMany(ids, { offsetX: v / 100 }, `offset ${ids.length} objects`)} />
            <IntInput value={offZ.value} mixed={offZ.mixed} min={-50} max={50} onChange={(v) => store.updateObjectsMany(ids, { offsetZ: v / 100 }, `offset ${ids.length} objects`)} />
          </Row>
          <Row label="Offset % up" title="Visual height, in percent of a cell (e.g. 30 sits it on a table)">
            <IntInput value={offY.value} mixed={offY.mixed} min={-100} max={300} onChange={(v) => store.updateObjectsMany(ids, { offsetY: v / 100 }, `offset ${ids.length} objects`)} />
          </Row>
        </>
      )}
      {params.map((p) => {
        const v = fieldValue(objects, p.key);
        return (
          <ParamField
            key={p.key} param={p} value={v === MIXED ? undefined : v} mixed={v === MIXED}
            onChange={(nv) => store.updatePropsMany(ids, paramEdit(objects[0].trapType, p.key, nv))}
            store={store} objectId={primary?.id ?? ""} atlas={atlas} disabled={fieldDisabled(objects, p.key)}
          />
        );
      })}
      {params.length === 0 && <div className={base.muted}>No shared properties</div>}
    </Panel>
  );
}
