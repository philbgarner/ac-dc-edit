import { describe, expect, it } from "vitest";
import { overCheck, underCheck } from "./skillcheck";

const base = { check: "disarm", actor: "party", dice: "d6", x: 2, z: 3, sourceId: "t1", label: "Disarm" } as const;

describe("skill check builders", () => {
  it("under: passes on roll <= target, with the direction and text", () => {
    const ok = underCheck({ ...base, target: 4, roll: 4 });
    expect(ok).toMatchObject({ direction: "under", success: true, target: 4, roll: 4, x: 2, z: 3, sourceId: "t1" });
    expect(ok.text).toBe("Disarm: rolled 4 (needs 4 or less) - passed");
    expect(underCheck({ ...base, target: 4, roll: 5 }).success).toBe(false);
  });

  it("over: passes on roll + bonus >= target, shows the bonus, and success can be overridden", () => {
    const hit = overCheck({ ...base, check: "attack", dice: "d20", target: 12, roll: 10, bonus: 2 });
    expect(hit).toMatchObject({ direction: "over", success: true, bonus: 2 });
    expect(hit.text).toBe("Disarm: rolled 10+2 (needs 12+) - passed");
    // A natural 20 hits whatever the total says.
    expect(overCheck({ ...base, dice: "d20", target: 30, roll: 20, bonus: 0, success: true }).success).toBe(true);
    expect(overCheck({ ...base, dice: "d20", target: 5, roll: 1, bonus: 0, success: false, fail: "miss" }).text).toContain("- miss");
  });

  it("omits roll (and bonus) when none is given", () => {
    const c = underCheck({ ...base, target: 6, success: true });
    expect("roll" in c).toBe(false);
    expect("bonus" in c).toBe(false);
    expect(c.text).toBe("Disarm: automatic - passed");
  });
});
