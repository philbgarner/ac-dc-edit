import { describe, expect, it } from "vitest";
import { sfxUrl } from "./sfx";

describe("sfxUrl", () => {
  it("puts bare names under public/sfx/ and leaves URLs alone", () => {
    expect(sfxUrl("alarm.ogg")).toBe(`${import.meta.env.BASE_URL}sfx/alarm.ogg`);
    expect(sfxUrl("creaks/door.wav")).toBe(`${import.meta.env.BASE_URL}sfx/creaks/door.wav`);
    for (const u of ["https://x.test/a.ogg", "/other/a.ogg", "data:audio/ogg;base64,AA"]) expect(sfxUrl(u)).toBe(u);
  });

  it("resolves bare names against a custom base (the runtime's sfxBase)", () => {
    expect(sfxUrl("alarm.ogg", "assets/sfx")).toBe("assets/sfx/alarm.ogg");
    expect(sfxUrl("alarm.ogg", "https://cdn.test/sfx/")).toBe("https://cdn.test/sfx/alarm.ogg");
    expect(sfxUrl("alarm.ogg", "")).toBe("alarm.ogg");
    expect(sfxUrl("https://x.test/a.ogg", "assets/")).toBe("https://x.test/a.ogg");
  });
});
