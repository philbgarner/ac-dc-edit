import { describe, expect, it } from "vitest";
import {
  clampHurtThreshold, PARTY_SPRITE_CENTRE_CELLS, PARTY_SPRITE_FLASH_MS, PARTY_SPRITE_HIDE_WITHIN_CELLS,
  partySpriteConfigOf, partySpriteState, partySpriteTile, partySpriteVisible, type PartySpriteConfig,
} from "./partySprite";

describe("partySpriteVisible", () => {
  it("has the decided constants", () => {
    expect(PARTY_SPRITE_HIDE_WITHIN_CELLS).toBe(0.9);
    expect(PARTY_SPRITE_CENTRE_CELLS).toBe(0.5);
    expect(PARTY_SPRITE_FLASH_MS).toBe(240);
  });

  it("is hidden at the default eye", () => {
    expect(partySpriteVisible({ x: 0, y: 0, z: 0 })).toBe(false);
    expect(partySpriteVisible({})).toBe(false);
  });

  it("stays hidden for a raised (or lowered) eye alone, up to about 0.6", () => {
    for (const y of [-0.5, 0.1, 0.3, 0.5]) expect(partySpriteVisible({ x: 0, y, z: 0 })).toBe(false);
  });

  it("shows once pulled back 0.4 cell or more", () => {
    expect(partySpriteVisible({ x: 0, y: 0, z: 0.3 })).toBe(false);
    for (const z of [0.4, 0.6, 1]) expect(partySpriteVisible({ x: 0, y: 0, z })).toBe(true);
  });

  it("shows once moved aside 0.8 cell or more", () => {
    expect(partySpriteVisible({ x: 0.7, y: 0, z: 0 })).toBe(false);
    for (const x of [0.8, -0.8, 1]) expect(partySpriteVisible({ x, y: 0, z: 0 })).toBe(true);
  });

  it("is hidden with the eye closer than the default", () => {
    expect(partySpriteVisible({ x: 0, y: 0, z: -0.4 })).toBe(false);
  });

  it("treats junk as 0", () => {
    expect(partySpriteVisible({ x: NaN, y: "1", z: Infinity })).toBe(false);
  });
});

describe("partySpriteState", () => {
  const c = (hp: number, maxHp = 20) => ({ hp, maxHp });

  it("is normal above the threshold", () => {
    expect(partySpriteState(c(11), 0.5)).toBe("normal");
    expect(partySpriteState(c(20), 0.5)).toBe("normal");
  });

  it("is hurt at or below the threshold of the pool's max HP", () => {
    expect(partySpriteState(c(10), 0.5)).toBe("hurt");
    expect(partySpriteState(c(9), 0.5)).toBe("hurt");
    // 10 of 40 is a quarter (hurt at 0.3); 10 of 20 is half (not hurt at 0.3).
    expect(partySpriteState(c(10, 20), 0.3)).toBe("normal");
    expect(partySpriteState(c(10, 40), 0.3)).toBe("hurt");
  });

  it("is dead at 0 HP", () => {
    expect(partySpriteState(c(0), 0.5)).toBe("dead");
    expect(partySpriteState(c(-1), 0.5)).toBe("dead");
  });

  it("clamps threshold edge values", () => {
    // 0.01 of 20 is 0.2: only 0 HP would be at or below it, and that is dead.
    expect(partySpriteState(c(1), 0)).toBe("normal");
    expect(partySpriteState(c(1), 0.01)).toBe("normal");
    // 0.99 of 20 is 19.8: anything short of full HP is hurt.
    expect(partySpriteState(c(19), 1)).toBe("hurt");
    expect(partySpriteState(c(20), 1)).toBe("normal");
    expect(partySpriteState(c(10), NaN)).toBe("hurt"); // NaN falls back to 0.5
  });

  it("clampHurtThreshold falls back to 0.5 and clamps to 0.01..0.99", () => {
    expect(clampHurtThreshold(undefined)).toBe(0.5);
    expect(clampHurtThreshold("0.3")).toBe(0.5);
    expect(clampHurtThreshold(Infinity)).toBe(0.5);
    expect(clampHurtThreshold(0)).toBe(0.01);
    expect(clampHurtThreshold(2)).toBe(0.99);
    expect(clampHurtThreshold(0.25)).toBe(0.25);
  });
});

describe("partySpriteTile", () => {
  const all: PartySpriteConfig = { normal: "hero", hurt: "hero_hurt", dead: "hero_dead", hurtThreshold: 0.5 };

  it("picks each look when all three are set", () => {
    expect(partySpriteTile(all, "normal")).toBe("hero");
    expect(partySpriteTile(all, "hurt")).toBe("hero_hurt");
    expect(partySpriteTile(all, "dead")).toBe("hero_dead");
    expect(partySpriteTile(all, "dead", "hurt")).toBe("hero_dead");
  });

  it("a blank hurt sprite falls back to the normal one", () => {
    expect(partySpriteTile({ normal: "hero", hurtThreshold: 0.5 }, "hurt")).toBe("hero");
  });

  it("a blank dead sprite keeps the look from just before death", () => {
    const noDead: PartySpriteConfig = { normal: "hero", hurt: "hero_hurt", hurtThreshold: 0.5 };
    expect(partySpriteTile(noDead, "dead", "normal")).toBe("hero");
    expect(partySpriteTile(noDead, "dead", "hurt")).toBe("hero_hurt");
    expect(partySpriteTile({ normal: "hero", hurtThreshold: 0.5 }, "dead", "hurt")).toBe("hero");
  });
});

describe("partySpriteConfigOf", () => {
  it("is null for a blank or missing sprite", () => {
    expect(partySpriteConfigOf({})).toBeNull();
    expect(partySpriteConfigOf({ sprite: "" })).toBeNull();
    expect(partySpriteConfigOf({ sprite: "  " })).toBeNull();
    expect(partySpriteConfigOf({ sprite: 5, hurtSprite: "x" })).toBeNull();
    expect(partySpriteConfigOf(null)).toBeNull();
  });

  it("reads the four props, dropping blank and non-string names", () => {
    expect(partySpriteConfigOf({ sprite: "ascii/064", hurtSprite: "", hurtThreshold: 0.25, deadSprite: 7 })).toEqual({ normal: "ascii/064", hurtThreshold: 0.25 });
    expect(partySpriteConfigOf({ sprite: "a", hurtSprite: "b", deadSprite: "c" })).toEqual({ normal: "a", hurt: "b", dead: "c", hurtThreshold: 0.5 });
  });

  it("carries the player start's tint and strength, and drops invalid ones", () => {
    expect(partySpriteConfigOf({ sprite: "a", tint: "#FF0000", tintStrength: 0.5 })).toMatchObject({ tint: "#ff0000", tintStrength: 0.5 });
    expect(partySpriteConfigOf({ sprite: "a", tint: "#ff0000" })).toMatchObject({ tint: "#ff0000", tintStrength: 1 });
    for (const bad of [{ tint: "red" }, { tint: "#fff" }, { tint: "#ffffff" }, { tint: "#ff0000", tintStrength: 0 }, { tint: 5 }, {}]) {
      const c = partySpriteConfigOf({ sprite: "a", ...bad })!;
      expect(c).not.toHaveProperty("tint");
      expect(c).not.toHaveProperty("tintStrength");
    }
  });

  it("carries the player start's effects (cleaned), and omits an empty stack", () => {
    const c = partySpriteConfigOf({ sprite: "a", effects: [{ type: "outline", params: { width: 2 } }, { type: "bogus" }] });
    expect(c!.effects).toEqual([{ id: "fx1", type: "outline", enabled: true, params: { width: 2, colour: "#ffffff" } }]);
    expect(partySpriteConfigOf({ sprite: "a", effects: [] })).not.toHaveProperty("effects");
    expect(partySpriteConfigOf({ sprite: "a", effects: "x" })).not.toHaveProperty("effects");
  });

  it("normalises the threshold", () => {
    expect(partySpriteConfigOf({ sprite: "a", hurtThreshold: NaN })!.hurtThreshold).toBe(0.5);
    expect(partySpriteConfigOf({ sprite: "a", hurtThreshold: 5 })!.hurtThreshold).toBe(0.99);
  });
});

describe("party death effect", () => {
  it("keeps a valid effect (cleaned, clamped) and drops none, junk and a bad type", () => {
    expect(partySpriteConfigOf({ sprite: "a", deathEffect: { type: "dissolve", durationMs: 9999, params: { edgeWidth: 9, junk: 1 } } })!.deathEffect)
      .toEqual({ type: "dissolve", durationMs: 5000, params: { edgeColour: "#ff5555", edgeWidth: 0.25 } });
    for (const bad of [{ type: "none" }, { type: "laser" }, "dissolve", 5, null, [], {}]) {
      expect(partySpriteConfigOf({ sprite: "a", deathEffect: bad })).not.toHaveProperty("deathEffect");
    }
    expect(partySpriteConfigOf({ sprite: "a" })).not.toHaveProperty("deathEffect");
  });
});
