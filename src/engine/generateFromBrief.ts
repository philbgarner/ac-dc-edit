// "+ Level → From prompt…": runs the BSP generator over FIT_TRIES seeds with knobs sized to the brief's room
// count, keeps the layout whose room graph best fits the brief (first lowest fitScore), and names its rooms
// from the brief. Deterministic for the same arguments. Editor-only, like generateLevel.ts.
import { generateLevelContent } from "./generateLevel";
import { applyBriefRooms, bspKnobsFor, fitScore, type ParsedBrief } from "../llm/briefFit";
import type { GeneratedLevel } from "../model/roomGraph";

export const FIT_TRIES = 8;

export async function generateFromBrief(
  width: number, height: number, b: ParsedBrief, seed: number, palette: readonly string[], signal?: AbortSignal,
): Promise<{ generated: GeneratedLevel; mapping: Map<string, number>; seed: number; warnings: string[] }> {
  let best: { gen: GeneratedLevel; score: number; seed: number } | null = null;
  let lastError: unknown = null;
  for (let i = 0; i < FIT_TRIES; i++) {
    if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
    try {
      const gen = await generateLevelContent(width, height, { generator: "bsp", ...bspKnobsFor(width, height, b.rooms.length, seed + i) }, palette);
      const score = fitScore(b, gen.graph);
      if (!best || score < best.score) best = { gen, score, seed: seed + i };
    } catch (e) {
      lastError = e;
    }
  }
  if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
  if (!best) throw lastError instanceof Error ? lastError : new Error("the generator produced no layout");
  return { ...applyBriefRooms(best.gen, b), seed: best.seed };
}
