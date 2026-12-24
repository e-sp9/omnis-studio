import { it, expect } from "vitest";
import { ball, keys } from "@omnis/core";
import { unpack } from "./renderer";
it("matches the 39 editor targets and the REV.0 assembly", async () => {
  const { parts, meshes } = await unpack();
  const caps = parts.filter((p) => p.kind === "key");
  expect(caps).toHaveLength(keys.length);
  expect(new Set(caps.map((c) => c.name)).size).toBe(6);
  for (const k of keys) {
    const c = caps.find((part) => part.id === k.id)!;
    expect(c.side).toBe(k.side === "L" ? "left" : "right");
    if (k.plane === "main") {
      expect(c.pos[1]).toBeCloseTo(k.v);
      expect(Math.abs(c.pos[0])).toBeCloseTo(10.3893 + Math.cos((50 * Math.PI) / 180) * k.u);
    }
  }
  expect(caps.filter((p) => p.name === "home").map((p) => p.id)).toEqual([13, 16]);
  expect(caps.filter((p) => p.name === "click").map((p) => p.id)).toEqual([30, 31]);
  expect(caps.find((p) => p.name === "voice")?.id).toBe(32);
  expect(parts.filter((p) => p.kind === "lamp")).toHaveLength(2);
  expect(parts.find((p) => p.kind === "ball")?.pos).toEqual([-ball.x, ball.y, ball.z]);
  for (const { name } of parts) expect(meshes[name]).toBeDefined();
  for (const [v, n, f] of Object.values(meshes)) {
    expect(atob(v).length).toEqual(atob(n).length * 2);
    const indices = new Uint16Array(Uint8Array.from(atob(f), (c) => c.charCodeAt(0)).buffer);
    expect(indices.length % 3).toBe(0);
    expect(Math.max(...indices)).toBeLessThan(atob(v).length / 6);
  }
});
