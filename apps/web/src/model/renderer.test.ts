import { it, expect } from "vitest";
import { ball, dial, keys } from "@omnis/core";
import model from "./rev0.bin?inline";
import { unpack } from "./renderer";

const loaded = fetch(model).then(unpack);

it("uses the REV.0 source set and the original wheel, cover and corner triangles", async () => {
  const { meshes, stl } = await loaded;
  const files = Object.keys(stl).sort();
  expect(files).toHaveLength(27);
  const hashes = files.map((name) => `${name}:${stl[name]}`).join("\n");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(hashes));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  expect(hex.slice(0, 12)).toBe("56634ec799e6");
  // These three retain every triangle from the production STLs.
  expect(atob(meshes.left_wheel[2]).length / 6).toBe(4626);
  expect(atob(meshes.left_control_frame[2]).length / 6).toBe(544);
  expect(atob(meshes.left_corner_module[2]).length / 6).toBe(7030);
});

it("retains the hollow drum, both bevels and 52 flat-tipped teeth", async () => {
  const { meshes } = await loaded;
  const points = new Int16Array(Uint8Array.from(atob(meshes.left_wheel[0]), (c) => c.charCodeAt(0)).buffer);
  const crests = new Set<number>();
  let radius = 0,
    width = 0,
    bore = Infinity;
  for (let i = 0; i < points.length; i += 3) {
    const [x, y, z] = points.subarray(i, i + 3);
    const r = Math.hypot(x, y) / 256;
    radius = Math.max(r, radius);
    width = Math.max(z / 256, width);
    if (z / 256 > 8.39) bore = Math.min(r, bore);
    if (r > 15.19) {
      expect(z / 256).toBeGreaterThan(0.59);
      expect(z / 256).toBeLessThan(7.81);
      crests.add(Math.round((Math.atan2(y, x) * 52) / (2 * Math.PI) + 52) % 52);
    }
  }
  expect(crests.size).toBe(52);
  expect(2 * radius).toBeCloseTo(dial.diameter, 2);
  expect(width).toBeCloseTo(dial.width, 2);
  expect(bore).toBeCloseTo(12.2, 2);
});

it("assembles SK1–3 and the drum in the same 35° frame", async () => {
  const { parts, meshes } = await loaded;
  const cup = parts.find((p) => p.name === "left_corner_module")!;
  const world = (u: number, v: number, w: number) =>
    cup.pos.map((x, i) => x + cup.rot[i] * u + cup.rot[i + 3] * v + cup.rot[i + 6] * w);
  const close = (a: number[], b: number[]) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 10));
  const axis = (i: number, sign = 1) => cup.rot.slice(i * 3, i * 3 + 3).map((x) => sign * x);
  for (const k of keys.slice(30, 33)) {
    const cap = parts.find((p) => p.id === k.id)!;
    close(cap.pos, world(k.u, k.v, 3.2));
    close(
      cap.rot,
      k.id === 32
        ? [...axis(0, -1), ...axis(1), ...axis(2, -1)]
        : [...axis(1, -1), ...axis(0, -1), ...axis(2, -1)],
    );
  }
  const drum = parts.find((p) => p.kind === "dial")!;
  close(drum.pos, world(dial.u + dial.width / 2, dial.v, dial.axisDepth));
  close(drum.rot, [...axis(1, -1), ...axis(2, -1), ...axis(0, -1)]);
  const points = new Int16Array(Uint8Array.from(atob(meshes.thumb_sub[0]), (c) => c.charCodeAt(0)).buffer);
  let front = 0,
    back = 0;
  for (let i = 0; i < points.length; i += 3) {
    if (points[i + 1] > 6 * 256) back = Math.max(back, points[i + 2]);
    if (points[i + 1] < -6 * 256) front = Math.max(front, points[i + 2]);
  }
  expect(back).toBeGreaterThan(front);
});

it("matches the 39 editor targets and the REV.0 assembly", async () => {
  const { parts, meshes } = await loaded;
  const caps = parts.filter((p) => p.kind === "key");
  expect(caps).toHaveLength(keys.length);
  expect(new Set(caps.map((c) => c.name)).size).toBe(5);
  for (const k of keys) {
    const c = caps.find((part) => part.id === k.id)!;
    expect(c.side).toBe(k.side === "L" ? "left" : "right");
    if (k.plane === "main") {
      expect(c.pos[1]).toBeCloseTo(k.v, 10);
      expect(Math.abs(c.pos[0])).toBeCloseTo(10.38930618 + Math.cos((50 * Math.PI) / 180) * k.u, 7);
      expect(c.pos[2]).toBeCloseTo(19.38073574 + Math.sin((50 * Math.PI) / 180) * k.u, 7);
    }
  }
  expect(caps.filter((p) => p.name === "home").map((p) => p.id)).toEqual([13, 16]);
  expect(caps.filter((p) => p.name === "click").map((p) => p.id)).toEqual([30, 31]);
  expect(caps.find((p) => p.id === 32)?.name).toBe("thumb_sub");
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
