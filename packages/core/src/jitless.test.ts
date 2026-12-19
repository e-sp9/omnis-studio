import { describe, expect, it, vi } from "vitest";

// Count every use of the Function constructor (direct calls and `new`).
// zod's eval probe is `new Function("")`; its JIT compiles parsers the same way.
function countFunction() {
  const original = globalThis.Function;
  const counter = { calls: 0, restore: () => void (globalThis.Function = original) };
  globalThis.Function = new Proxy(original, {
    apply(target, self, args) {
      counter.calls++;
      return Reflect.apply(target, self, args);
    },
    construct(target, args) {
      counter.calls++;
      return Reflect.construct(target, args);
    },
  });
  return counter;
}

describe("zod runs without eval", () => {
  it("never reaches the Function constructor while loading core and parsing every schema", async () => {
    const counter = countFunction();
    try {
      vi.resetModules();
      const core = await import("./index");
      const s = core.defaults();
      core.decode(core.encode(s));
      core.parseRelease(core.sampleRelease);
      const saved = core.saveDraft(s, { ...s, mode: "Windows" })!;
      expect(core.restoreDraft(saved).ok).toBe(true);
      expect(() => core.decode("{}")).toThrow();
      expect(core.restoreDraft('{"format":1}').ok).toBe(false);
      expect(core.settingsSchema.safeParse({}).success).toBe(false);
      expect(counter.calls).toBe(0);
    } finally {
      counter.restore();
    }
  });
  it("detects the probe when jitless is off (the counter is not blind)", async () => {
    vi.resetModules();
    const { z } = await import("zod");
    const before = { ...z.config() };
    const counter = countFunction();
    try {
      z.config({ jitless: false });
      z.strictObject({ a: z.string() }).parse({ a: "x" });
      expect(counter.calls).toBeGreaterThan(0);
    } finally {
      counter.restore();
      z.config(before);
    }
  });
});

describe("one way in to zod", () => {
  it("imports zod only through the configured module", () => {
    const sources = import.meta.glob<string>(
      ["../../*/src/**/*.{ts,tsx}", "../../../apps/*/src/**/*.{ts,tsx}"],
      { query: "?raw", import: "default", eager: true },
    );
    const files = Object.keys(sources);
    expect(files.length).toBeGreaterThan(10);
    const direct = files.filter(
      (f) => f !== "./zod.ts" && !f.endsWith("/core/src/zod.ts") && !f.endsWith(".test.ts") && /from\s+["']zod(\/[^"']*)?["']/.test(sources[f]),
    );
    expect(direct).toEqual([]);
  });
});
