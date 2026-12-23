import { describe, expect, it } from "vitest";

const files = import.meta.glob<string>("./**/*.tsx", { query: "?raw", import: "default", eager: true });

describe("raw inputs", () => {
  it("scans every component", () => expect(Object.keys(files).length).toBeGreaterThan(30));
  it("only controls/Checkbox.tsx writes a checkbox", () => {
    const raw = Object.entries(files).filter(([, text]) => /type=\{?["']checkbox["']/.test(text)).map(([path]) => path);
    expect(raw).toEqual(["./controls/Checkbox.tsx"]);
  });
});
