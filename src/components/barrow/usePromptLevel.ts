// What "New level from a prompt" and the New project dialog share: the prompt form, the barrow requests for a brief and
// new items, and fitting the brief onto the generator. Every run can be stopped. It never writes to a project: `build`
// hands the finished pieces to the dialog.
import { useCallback, useEffect, useRef, useState } from "react";
import { useBarrow } from "./useBarrow";
import { ITEMS_ROUTE, barrowErrorMessage, barrowGenerate, type DungeonGenerateRequest } from "../../llm/barrowClient";
import { RequestQueue } from "../../llm/requestQueue";
import { generateCatalog } from "../../llm/catalogue";
import { parseBrief, type Density, type ParsedBrief } from "../../llm/briefFit";
import { DEFAULT_NEW_ITEMS, askForItems, newItems, wantsItems, type ItemIdea } from "../../llm/itemIdeas";
import type { PromptLevelBuild } from "../../llm/promptProject";
import { generateFromBrief } from "../../engine/generateFromBrief";
import type { AtlasBundle } from "../../engine/placeholderAtlas";
import type { Project } from "../../model/types";
import { randomSeed } from "../../ui/labels";

type Phase = "form" | "running" | "result";
export interface PromptLevelResult { brief: ParsedBrief; warnings: string[]; seconds?: number }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

export function usePromptLevel(opts: {
  size: { width: number; height: number }; palette: readonly string[];
  /** The project the level is for (only read); called when a request needs it. */
  project: () => Project; atlas: AtlasBundle | null;
}) {
  const [prompt, setPrompt] = useState("");
  const [theme, setTheme] = useState("");
  const [avoid, setAvoid] = useState("");
  const [rooms, setRooms] = useState(6);
  const [density, setDensity] = useState<Density>("moderate");
  const [difficulty, setDifficulty] = useState<1 | 2 | 3>(2);
  const [seed, setSeed] = useState(randomSeed);
  const barrow = useBarrow();
  const { settings, hasRoute } = barrow;
  /** Suggestions and the brief share barrow's one slot, so they queue instead of answering "busy". */
  const [queue] = useState(() => new RequestQueue());
  const [shown, setShown] = useState<string[]>([]);
  const [phase, setPhase] = useState<Phase>("form");
  const [busyText, setBusyText] = useState("");
  const [result, setResult] = useState<PromptLevelResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [makeItems, setMakeItems] = useState(() => wantsItems(opts.project()));
  const [itemCount, setItemCount] = useState(DEFAULT_NEW_ITEMS);
  const [ideas, setIdeas] = useState<ItemIdea[]>([]);
  /** Ids of the unticked ideas. */
  const [itemsOff, setItemsOff] = useState<ReadonlySet<string>>(() => new Set());
  const [itemWarnings, setItemWarnings] = useState<string[]>([]);
  const [itemsError, setItemsError] = useState<string | null>(null);
  const useItems = makeItems && hasRoute(ITEMS_ROUTE);
  const abortRef = useRef<AbortController | null>(null);
  /** The phase to go back to when a run is cancelled; its view stays up while the run goes on. */
  const [backTo, setBackTo] = useState<"form" | "result">("form");

  useEffect(() => () => {
    abortRef.current?.abort();
    queue.cancel();
  }, [queue]);

  const avoidList = () => avoid.split(",").map((s) => s.trim()).filter((s) => s !== "");

  /** Start a cancellable run; returns its controller (the previous one is aborted). */
  const begin = (from: "form" | "result", text: string) => {
    abortRef.current?.abort();
    const c = new AbortController();
    abortRef.current = c;
    setBackTo(from);
    setError(null);
    setBusyText(text);
    setPhase("running");
    return c;
  };

  function clearItems() {
    setIdeas([]);
    setItemsOff(new Set());
    setItemWarnings([]);
    setItemsError(null);
  }

  /** Ask for new items for this brief. Whatever happens, the brief stays. */
  async function runItems(c: AbortController, brief: ParsedBrief, itemSeed: number) {
    clearItems();
    setBusyText("Asking barrow for new items…");
    c.signal.addEventListener("abort", () => queue.cancel("items"), { once: true });
    const ask = { count: itemCount, theme: theme.trim() || prompt.trim(), avoid: avoidList(), seed: itemSeed, model: settings.model };
    try {
      const res = await queue.add("items", (signal) => askForItems(settings, opts.project(), brief, ask, opts.atlas?.spriteNames ?? [], { signal }));
      if (c.signal.aborted) return;
      setIdeas(res.ideas);
      setItemWarnings(res.warnings);
    } catch (e) {
      if (c.signal.aborted) return;
      setItemsError(barrowErrorMessage(e, settings.url));
    }
    setPhase("result");
  }

  async function generate(useSeed = seed) {
    if (!prompt.trim()) return;
    const c = begin(phase === "result" ? "result" : "form", "Asking barrow for a dungeon brief…");
    const avoidTerms = avoidList();
    const req: DungeonGenerateRequest = {
      prompt: prompt.trim(),
      seed: useSeed,
      ...(settings.model ? { model: settings.model } : {}),
      options: { width: clamp(opts.size.width, 16, 128), height: clamp(opts.size.height, 16, 128), rooms, topology: "auto", loot: "auto" },
      theme: { mood: theme.trim(), tags: [], avoid: avoidTerms },
      limits: { density, difficulty, allow_new_traps: true },
      catalog: generateCatalog(avoidTerms),
    };
    try {
      queue.cancel(); // suggestions still on their way aren't needed any more
      c.signal.addEventListener("abort", () => queue.cancel("generate"), { once: true });
      const res = await queue.add("generate", (signal) => barrowGenerate(settings, req, { signal }));
      if (c.signal.aborted) return;
      const parsed = parseBrief(res.brief);
      if (!parsed.brief) {
        setError("barrow's brief had no rooms");
        setPhase("form");
        return;
      }
      const seconds = typeof res.meta.seconds === "number" && Number.isFinite(res.meta.seconds) ? res.meta.seconds : undefined;
      setResult({ brief: parsed.brief, warnings: [...res.warnings, ...parsed.warnings], seconds });
      clearItems();
      if (useItems) {
        setBackTo("result");
        await runItems(c, parsed.brief, useSeed);
      } else setPhase("result");
    } catch (e) {
      if (c.signal.aborted) return;
      setError(barrowErrorMessage(e, settings.url));
      setPhase("form");
    }
  }

  function regenerate() {
    const s = randomSeed();
    setSeed(s);
    void generate(s);
  }

  /** Ask again for items for the brief on show, with a new seed. */
  function retryItems() {
    if (!result) return;
    void runItems(begin("result", "Asking barrow for new items…"), result.brief, randomSeed());
  }

  function toggleItem(id: string, on: boolean) {
    setItemsOff((old) => { const next = new Set(old); if (on) next.delete(id); else next.add(id); return next; });
  }

  /** From the result back to the form. */
  function back() {
    setError(null);
    setPhase("form");
  }

  /** Fit the brief onto the generator and give `commit` everything the level needs. Nothing is committed when stopped. */
  async function build(commit: (b: PromptLevelBuild) => void): Promise<void> {
    if (!result) return;
    const c = begin("result", "Fitting the brief onto the generator…");
    const { brief } = result;
    const added = newItems(ideas.filter((i) => !itemsOff.has(i.def.id)), opts.palette);
    try {
      const fit = await generateFromBrief(opts.size.width, opts.size.height, brief, seed, opts.palette, c.signal);
      if (c.signal.aborted) return;
      commit({
        brief, fit, added, warnings: [...result.warnings, ...itemWarnings], seed, density, avoid: avoidList(),
        theme: brief.theme.trim() || theme.trim() || prompt.trim().slice(0, 200),
      });
      abortRef.current = null;
    } catch (e) {
      if (c.signal.aborted || isAbort(e)) return;
      setError(`Couldn't build the level: ${(e as Error)?.message ?? String(e)}`);
      setPhase("result");
    }
  }

  /** Stop the run, if there is one; false when idle. */
  const stop = useCallback((): boolean => {
    if (phase !== "running") return false;
    abortRef.current?.abort();
    abortRef.current = null;
    setError("Cancelled.");
    setPhase(backTo);
    return true;
  }, [phase, backTo]);

  return {
    prompt, setPrompt, theme, setTheme, avoid, setAvoid, avoidList, rooms, setRooms, density, setDensity,
    difficulty, setDifficulty, seed, setSeed, makeItems, setMakeItems, itemCount, setItemCount,
    ideas, itemsOff, toggleItem, itemWarnings, itemsError, useItems,
    barrow, queue, shown, setShown,
    phase, busyText, result, error,
    /** The view to show: during a run, the one it was started from. */
    view: phase === "running" ? backTo : phase,
    canGenerate: prompt.trim() !== "",
    generate: () => void generate(), regenerate, retryItems, back, stop, build,
  };
}
export type PromptLevel = ReturnType<typeof usePromptLevel>;
