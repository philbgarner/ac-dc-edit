// Rooms tab → "Decorate…" (monsters, loot, items and traps; furniture is FurnishPanel's job): sends the active level's selected rooms, their existing objects (fixed context) and
// the catalogue to barrow's /v1/level/decorate, validates the plan into a proposal and hands it to the Proposal
// panel. Without the endpoint, "Use the sample reply" runs the shipped sample through the same validation.
import { useEffect, useMemo, useRef, useState } from "react";
import type { EditorStore } from "../../model/store";
import Modal from "../controls/Modal";
import { Checkbox } from "../controls/Checkbox";
import { Row } from "../controls/Panel";
import { IntInput, TextInput } from "../controls/Inputs";
import BarrowSettingsFields from "./BarrowSettingsFields";
import { useBarrow } from "./useBarrow";
import { BarrowError, DECORATE_ROUTE, barrowDecorate, barrowErrorMessage } from "../../llm/barrowClient";
import { MAX_DECORATE_ROOMS, MAX_PLACEMENTS_CAP, buildDecorateRequest, parseDecoratePlan, remapSampleReply, suggestedPlacements, type DecorateOpts } from "../../llm/decorate";
import type { Proposal } from "../../llm/proposal";
import sampleResponse from "../../llm/fixtures/decorate-response.sample.json";
import { Select } from "../controls/Select";
import { DensityRow, SeedRow } from "./BarrowFields";
import { randomSeed } from "../../ui/labels";
import base from "../../styles/base.module.css";
import styles from "../../styles/barrow.module.css";

type Density = DecorateOpts["density"];
const DIFFICULTIES = ([1, 2, 3] as const).map((n) => ({ value: n, label: String(n) }));

export default function DecorateModal({ store, onClose }: { store: EditorStore; onClose: () => void }) {
  const level = store.level;
  const roomRows = useMemo(() => {
    const counts = new Map<number, number>();
    const { roomId, solid } = level.cells;
    for (let i = 0; i < roomId.length; i++) if (roomId[i] && !solid[i]) counts.set(roomId[i], (counts.get(roomId[i]) ?? 0) + 1);
    return Object.values(level.rooms)
      .filter((r) => (counts.get(r.id) ?? 0) > 0)
      .sort((a, b) => a.id - b.id)
      .map((r) => ({ id: r.id, name: r.name, type: r.type, cells: counts.get(r.id) ?? 0 }));
  }, [level]);

  const [prompt, setPrompt] = useState("");
  const [theme, setTheme] = useState("");
  const [avoid, setAvoid] = useState("");
  const [density, setDensity] = useState<Density>("moderate");
  const [difficulty, setDifficulty] = useState<1 | 2 | 3>(2);
  const [typedPlacements, setMaxPlacements] = useState<number | null>(null); // null: suggested for the ticked rooms
  const [allowTraps, setAllowTraps] = useState(true);
  const [seed, setSeed] = useState(randomSeed);
  const [selected, setSelected] = useState<Set<number>>(() => new Set(roomRows.slice(0, MAX_DECORATE_ROOMS).map((r) => r.id)));
  const maxPlacements = typedPlacements ?? suggestedPlacements(roomRows.reduce((n, r) => n + (selected.has(r.id) ? r.cells : 0), 0), density);
  const { settings, setSettings, health, healthOk, hasRoute, recheck } = useBarrow();
  const hasEndpoint = hasRoute(DECORATE_ROUTE);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [offerSample, setOfferSample] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    store.modalOpen = true;
    return () => {
      store.modalOpen = false;
      abortRef.current?.abort();
    };
  }, [store]);

  const opts = (): DecorateOpts => ({
    prompt: prompt.trim(), seed, model: settings.model, theme: theme.trim(),
    avoid: avoid.split(",").map((s) => s.trim()).filter((s) => s !== ""),
    density, difficulty, maxPlacements, allowTraps, roomIds: [...selected].sort((a, b) => a - b),
  });

  const toggleRoom = (id: number, on: boolean) => {
    const next = new Set(selected);
    if (on) {
      if (next.size >= MAX_DECORATE_ROOMS) { store.setStatus(`Decorate up to ${MAX_DECORATE_ROOMS} rooms at a time`); return; }
      next.add(id);
    } else next.delete(id);
    setSelected(next);
  };

  /** Hand a proposal to the panel, or stay open when it has nothing usable. */
  const finish = (p: Proposal) => {
    if (p.rows.length === 0 && p.roomText.length === 0) {
      setError("barrow proposed nothing usable");
      setNotes(p.warnings);
      return;
    }
    store.setProposal(p);
    onClose();
  };

  async function decorate() {
    abortRef.current?.abort();
    const c = new AbortController();
    abortRef.current = c;
    const o = opts();
    const { request, trimmed } = buildDecorateRequest(store.level, store.project, o);
    setNotes(trimmed);
    setError(null);
    setOfferSample(false);
    setRunning(true);
    try {
      const res = await barrowDecorate(settings, request, { signal: c.signal });
      if (c.signal.aborted) return;
      const p = parseDecoratePlan(res.plan, store.level, store.project, request, o.seed);
      p.warnings = [...res.warnings, ...p.warnings];
      setRunning(false);
      abortRef.current = null;
      finish(p);
    } catch (e) {
      if (c.signal.aborted) return;
      setRunning(false);
      setError(barrowErrorMessage(e, settings.url));
      if (e instanceof BarrowError && e.code === "not_found") setOfferSample(true);
    }
  }

  function runSample() {
    const o = opts();
    const { request, trimmed } = buildDecorateRequest(store.level, store.project, o);
    setNotes(trimmed);
    setError(null);
    const plan = remapSampleReply(sampleResponse.plan, request);
    const p = parseDecoratePlan(plan, store.level, store.project, request, o.seed);
    p.warnings = ["sample reply, not the model", ...p.warnings];
    finish(p);
  }

  const cancel = () => {
    if (running) {
      abortRef.current?.abort();
      abortRef.current = null;
      setRunning(false);
      setError("Cancelled.");
      return;
    }
    onClose();
  };

  const showSample = offerSample || (healthOk && !hasEndpoint);
  const footer = (
    <>
      <span className={`${base.grow} ${error && error !== "Cancelled." ? base.warn : base.muted}`}>{running ? "Asking barrow for a decoration plan…" : error ?? ""}</span>
      {showSample && <button disabled={running || selected.size === 0} title="Run the shipped sample plan through the same checks (no model)" onClick={runSample}>Use the sample reply</button>}
      <button disabled={running || !prompt.trim() || selected.size === 0} onClick={() => void decorate()}>Decorate</button>
      <button onClick={cancel} title={running ? "Stop the request" : "Close"}>Cancel</button>
    </>
  );

  return (
    <Modal title={`Decorate ${level.name}`} className={styles.promptModal} onClose={cancel} footer={footer}>
      <div className={styles.promptBody}>
        <fieldset disabled={running} className={styles.promptFields}>
          <label className={base.list}>
            <span>Prompt</span>
            <textarea className={styles.promptText} rows={4} value={prompt} placeholder="the ogre's lair: his guards and his hoard" onChange={(e) => setPrompt(e.target.value)} />
          </label>
          <Row label="Theme" title="Sent as the mood (optional)">
            <TextInput value={theme} placeholder="drowned crypt, recently flooded" onChange={setTheme} />
          </Row>
          <Row label="Avoid" title="Comma list of things to leave out (also filters the catalogue sent)">
            <TextInput value={avoid} placeholder="fire, bright magic" onChange={setAvoid} />
          </Row>
          <DensityRow value={density} onChange={setDensity} />
          <Row label="Difficulty">
            <Select<1 | 2 | 3> value={difficulty} options={DIFFICULTIES} onChange={setDifficulty} />
          </Row>
          <Row label="Max placements" title="The most objects and traps the plan may add; follows the density and the size of the ticked rooms until you type a number">
            <IntInput value={maxPlacements} min={1} max={MAX_PLACEMENTS_CAP} onChange={setMaxPlacements} />
          </Row>
          <Row label="Allow traps">
            <Checkbox checked={allowTraps} onChange={setAllowTraps} />
          </Row>
          <SeedRow value={seed} onChange={setSeed} title="The same seed asks barrow for the same plan, and picks the same cells" />
          <div>Rooms ({selected.size} of {roomRows.length})</div>
          {roomRows.length > MAX_DECORATE_ROOMS && <div className={base.muted}>Decorate up to {MAX_DECORATE_ROOMS} rooms at a time</div>}
          <div className={`${base.list} ${styles.proposalList}`}>
            {roomRows.length === 0 && <div className={base.muted}>This level has no rooms with open cells.</div>}
            {roomRows.map((r) => (
              <label key={r.id} className={base.row}>
                <Checkbox checked={selected.has(r.id)} onChange={(on) => toggleRoom(r.id, on)} />
                <span className={base.grow}>{r.name} · {r.type} · {r.cells} cells</span>
              </label>
            ))}
          </div>
        </fieldset>
        {healthOk && !hasEndpoint && <div className={base.warn}>This barrow has no decorate endpoint yet.</div>}
        {notes.length > 0 && (
          <ul className={base.muted}>{notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
        )}
        <BarrowSettingsFields settings={settings} onChange={setSettings} health={health} onRecheck={recheck} />
      </div>
    </Modal>
  );
}
