import { describe, expect, it } from "vitest";
import { PALETTE } from "../palette";
import type { ParsedBrief } from "../llm/briefFit";
import { FIT_TRIES, generateFromBrief } from "./generateFromBrief";

const brief: ParsedBrief = {
  title: "Crypt", theme: "", notes: "", loot: "none", monsters: [], hazards: [],
  rooms: [
    { id: "gate", type: "hall", name: "Gatehouse", description: "A cold arch." },
    { id: "ossuary", type: "crypt", name: "Ossuary", description: "" },
    { id: "well", type: "none", name: "Well", description: "" },
    { id: "vault", type: "treasury", name: "Vault", description: "" },
  ],
  connections: [["gate", "ossuary"], ["ossuary", "well"], ["well", "vault"]],
};

describe("generateFromBrief", async () => {
  const a = await generateFromBrief(40, 40, brief, 100, PALETTE);

  it("is deterministic", async () => {
    const b = await generateFromBrief(40, 40, brief, 100, PALETTE);
    expect(b.seed).toBe(a.seed);
    expect(b.generated.cells).toEqual(a.generated.cells);
    expect(b.generated.rooms).toEqual(a.generated.rooms);
    expect([...b.mapping]).toEqual([...a.mapping]);
    expect(b.warnings).toEqual(a.warnings);
  });

  it("chooses a seed in seed..seed+7", () => {
    expect(a.seed).toBeGreaterThanOrEqual(100);
    expect(a.seed).toBeLessThan(100 + FIT_TRIES);
    expect(a.generated.graph.seed).toBe(a.seed);
  });

  it("names the rooms from the brief", () => {
    const gate = a.mapping.get("gate");
    expect(gate).toBe(a.generated.graph.startRoomId);
    expect(a.generated.rooms[gate!]).toMatchObject({ name: "Gatehouse", type: "hall", description: "A cold arch." });
    const names = Object.values(a.generated.rooms).map((r) => r.name);
    for (const [id] of a.mapping) expect(names).toContain(brief.rooms.find((r) => r.id === id)!.name);
  });

  it("rejects an aborted signal", async () => {
    const c = new AbortController();
    c.abort();
    await expect(generateFromBrief(40, 40, brief, 1, PALETTE, c.signal)).rejects.toThrow("Cancelled");
  });
});
