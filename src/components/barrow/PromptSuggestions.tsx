// A row of clickable prompt suggestions. They start from a built-in list without asking anything; "New ideas"
// and a chip's ↻ ask barrow to phrase new ones, and fall back to the built-in list when it can't answer.
import { useEffect, useState } from "react";
import { BarrowError, barrowSuggest, type SuggestContext, type SuggestKind } from "../../llm/barrowClient";
import type { BarrowSettings } from "../../llm/barrowSettings";
import type { RequestQueue } from "../../llm/requestQueue";
import { buildSuggestRequest, drawIngredients, freshBuiltIns, parseSuggestions } from "../../llm/suggestions";
import { randomSeed } from "../../ui/labels";
import styles from "../../styles/barrow.module.css";

const COUNT = 3;

interface Chip { text: string; waiting: boolean; fallback: boolean }

export default function PromptSuggestions({ kind, value, context, avoid, shown, onShown, onPick, queue, settings, canAsk }: {
  kind: SuggestKind;
  /** What the box holds now, so ↶ can bring back what was typed before a pick. */
  value: string;
  context: SuggestContext;
  avoid: readonly string[];
  /** Everything shown this session: never suggested again while there is something new. */
  shown: readonly string[];
  onShown: (texts: string[]) => void;
  onPick: (text: string) => void;
  queue: RequestQueue;
  settings: BarrowSettings;
  /** barrow is up and lists the suggest route. */
  canAsk: boolean;
}) {
  const [chips, setChips] = useState<Chip[]>(() =>
    freshBuiltIns(kind, COUNT, randomSeed(), avoid, shown).map((text) => ({ text, waiting: false, fallback: false })));

  useEffect(() => {
    onShown(chips.map((c) => c.text));
    // Only the first row: later ones are reported when they arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const replace = (at: readonly number[], texts: readonly string[], fallback: boolean) => {
    setChips((old) => old.map((c, i) => {
      const text = texts[at.indexOf(i)];
      return at.includes(i) ? { text: text ?? c.text, waiting: false, fallback: text !== undefined ? fallback : c.fallback } : c;
    }));
    onShown([...texts]);
  };

  async function refresh(at: number[]) {
    const seed = randomSeed();
    const now = chips.map((c) => c.text);
    const builtIns = (n: number, more: readonly string[] = []) => freshBuiltIns(kind, n, seed, avoid, [...shown, ...more], [...now, ...more]);
    if (!canAsk) { replace(at, builtIns(at.length), true); return; }
    setChips((old) => old.map((c, i) => (at.includes(i) ? { ...c, waiting: true } : c)));
    try {
      const req = buildSuggestRequest(kind, context, drawIngredients(kind, at.length, seed, avoid), [...shown], seed, settings.model);
      if (!req.ingredients.length) { replace(at, [], true); return; }
      const res = await queue.add(`suggest:${kind}`, (signal) => barrowSuggest(settings, req, { signal }));
      const got = parseSuggestions(res.suggestions, [...shown, ...now], avoid).slice(0, at.length);
      replace(at.slice(0, got.length), got, false);
      if (got.length < at.length) replace(at.slice(got.length), builtIns(at.length - got.length, got), true);
    } catch (e) {
      const stopped = e instanceof BarrowError && e.code === "aborted";
      replace(at, stopped ? [] : builtIns(at.length), true);
    }
  }

  const [typed, setTyped] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const pick = (text: string) => {
    if (value !== picked) setTyped(value.trim() ? value : null);
    setPicked(text);
    onPick(text);
  };
  const busy = chips.some((c) => c.waiting);
  return (
    <div className={styles.chipRow}>
      {chips.map((c, i) => (
        <span key={i} className={styles.promptChip}>
          <button type="button" className={styles.promptChipText} title={c.fallback ? `${c.text}\nBuilt-in idea (barrow didn't answer)` : c.text} onClick={() => pick(c.text)}>
            {c.waiting ? "… " : ""}{c.text}
          </button>
          <button type="button" disabled={c.waiting} title="Replace this suggestion" aria-label="Replace this suggestion" onClick={() => void refresh([i])}>↻</button>
        </span>
      ))}
      <button type="button" disabled={busy} title="Replace all the suggestions" onClick={() => void refresh(chips.map((_, i) => i))}>New ideas</button>
      {typed !== null && value === picked && (
        <button type="button" title={`Bring back what you typed: ${typed}`} aria-label="Bring back what you typed" onClick={() => { onPick(typed); setTyped(null); setPicked(null); }}>↶</button>
      )}
    </div>
  );
}
