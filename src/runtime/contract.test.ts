/**
 * types/Roguelike-runtime.d.ts, the contract game projects copy, against the source. The checks are types: a method,
 * event or load option that is missing there, or no longer fits, fails `npm run build` (tsc), not the test run.
 */
import { describe, expect, it } from "vitest";
import type * as Public from "../../types/Roguelike-runtime";
import type { Game, LoadOptions } from "./index";
import type { SessionEvents } from "./session";

/** Fails to compile, naming what is left over, unless T is empty. */
type None<T extends never> = T;
type Events = Public.GameEvents;
type Subscribing = "on" | "once" | "off";

export type Checks = [
  None<Exclude<keyof Game, keyof Public.Game>>,
  None<Exclude<keyof Public.Game, keyof Game>>,
  None<Exclude<keyof SessionEvents, keyof Events>>,
  None<Exclude<keyof Events, keyof SessionEvents>>,
  None<Exclude<keyof LoadOptions, keyof Public.LoadOptions>>,
  None<Exclude<keyof Public.LoadOptions, keyof LoadOptions>>,
  /** The events whose payload isn't what the contract says. */
  None<{ [K in keyof Events]: K extends keyof SessionEvents ? (SessionEvents[K] extends Events[K] ? never : K) : K }[keyof Events]>,
  /** The methods that don't take or return what the contract says. */
  None<{ [K in keyof Public.Game]: K extends Subscribing ? never : K extends keyof Game ? (Game[K] extends Public.Game[K] ? never : K) : K }[keyof Public.Game]>,
  /** The options that the contract allows a value for that load() doesn't. */
  None<{ [K in keyof LoadOptions]-?: K extends "on" ? never : K extends keyof Public.LoadOptions ? (Public.LoadOptions[K] extends LoadOptions[K] ? never : K) : K }[keyof LoadOptions]>,
];

describe("the public type contract", () => {
  it("is checked by tsc", () => {
    const checked: Checks["length"] = 9;
    expect(checked).toBe(9);
  });
});
