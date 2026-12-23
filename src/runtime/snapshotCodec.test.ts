import { describe, expect, it } from "vitest";
import { decode, encode } from "./snapshotCodec";

const roundTrip = (v: unknown) => decode(JSON.parse(JSON.stringify(encode(v))));

describe("snapshot codec", () => {
  it("round-trips primitives, arrays and plain objects", () => {
    const v = { a: 1, b: "x", c: true, d: null, e: [1, 2, { f: -3.5 }] };
    expect(roundTrip(v)).toEqual(v);
  });
  it("round-trips Map, Set and Uint8Array, nested", () => {
    const v = {
      m: new Map<string, unknown>([["k1", { hit: new Set(["@player", "m1"]) }], ["k2", new Map([["inner", 2]])]]),
      s: new Set([1, 2, 3]),
      u: new Uint8Array([0, 1, 2, 255, 128]),
      big: new Uint8Array(70000).fill(7),
    };
    const got = roundTrip(v) as typeof v;
    expect(got.m).toBeInstanceOf(Map);
    expect((got.m.get("k1") as { hit: Set<string> }).hit).toEqual(new Set(["@player", "m1"]));
    expect(got.m.get("k2")).toEqual(new Map([["inner", 2]]));
    expect(got.s).toEqual(new Set([1, 2, 3]));
    expect(got.u).toBeInstanceOf(Uint8Array);
    expect([...got.u]).toEqual([0, 1, 2, 255, 128]);
    expect(got.big.length).toBe(70000);
    expect(got.big[69999]).toBe(7);
  });
  it("keeps Infinity (a fire that burns forever) and drops undefined object fields", () => {
    expect(roundTrip({ burnUntil: Infinity, n: -Infinity, gone: undefined })).toEqual({ burnUntil: Infinity, n: -Infinity });
  });
  it("escapes plain objects whose keys look like tags", () => {
    const v = { $map: 1, other: "x" };
    expect(roundTrip(v)).toEqual(v);
  });
  it("throws on functions, NaN, class instances and undefined in arrays", () => {
    expect(() => encode({ f: () => 1 })).toThrow(/function/);
    expect(() => encode({ n: NaN })).toThrow(/NaN/);
    class Thing { x = 1; }
    expect(() => encode({ t: new Thing() })).toThrow(/class instance/);
    expect(() => encode([1, undefined])).toThrow(/undefined/);
  });
  it("decode rejects data encode wouldn't produce", () => {
    expect(() => decode({ $map: "nope" })).toThrow(/pairs/);
    expect(() => decode({ $u8: 5 })).toThrow(/base64/);
    expect(() => decode({ $what: 1 })).toThrow(/unknown tag/);
    expect(() => decode({ $num: "NaN" })).toThrow(/Infinity/);
  });
  it("decoding a __proto__ key makes an own property, not a prototype", () => {
    const got = decode(JSON.parse('{"__proto__": {"polluted": true}}')) as Record<string, unknown>;
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(got)).toBe(Object.prototype);
  });
});
