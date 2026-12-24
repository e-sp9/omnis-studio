import { it, expect } from "vitest";
import { ball, keys } from "@omnis/core";
import model from "./rev0.bin?inline";
import { unpack } from "./renderer";

const loaded = fetch(model).then(unpack);

it("uses the REV.0 source set and the original wheel, cover and corner triangles", async () => {
  const { meshes, stl } = await loaded;
  const files = Object.keys(stl).sort();
  expect(files).toHaveLength(28);
  const hashes = files.map((name) => `${name}:${stl[name]}`).join("\n");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(hashes));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  expect(hex.slice(0, 12)).toBe("54e7eb8b6208");
  // These three retain every triangle from the production STLs.
  expect(atob(meshes.wheel[2]).length / 6).toBe(2550);
  expect(atob(meshes.left_control_frame[2]).length / 6).toBe(784);
  expect(atob(meshes.left_corner_module[2]).length / 6).toBe(8676);
});

it("retains all 40 teeth on the 23.10 mm wheel", async () => {
  const { meshes } = await loaded;
  const points = new Int16Array(Uint8Array.from(atob(meshes.wheel[0]), (c) => c.charCodeAt(0)).buffer);
  // One valley and two crest vertices per tooth on the outer rim at z=0.
  // A sharp edge has multiple normals at the same position.
  const rim = new Map<number, number>();
  for (let i = 0; i < points.length; i += 3) {
    const [x, y, z] = points.subarray(i, i + 3);
    const radius = Math.hypot(x, y) / 256;
    if (z === 0 && radius > 10) rim.set(Math.atan2(y, x), radius);
  }
  const radii = [...rim.values()];
  expect(radii.filter((r) => Math.abs(r - 10.95) < 0.003)).toHaveLength(40);
  expect(radii.filter((r) => Math.abs(r - 11.55) < 0.003)).toHaveLength(80);
  expect(2 * Math.max(...radii)).toBeCloseTo(23.1, 2);
});

it("matches the 39 editor targets and the REV.0 assembly", async () => {
  const { parts, meshes } = await loaded;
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
