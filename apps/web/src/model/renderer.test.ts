import { it, expect } from "vitest";
import { ball, dial, keys } from "@omnis/core";
import model from "./rev0.bin?inline";
import { clip } from "./picking";
import { unpack } from "./renderer";

const loaded = fetch(model).then(unpack);

it("centres the drum button on the visible teeth without moving the hit mask", () => {
  const node = { style: {} } as HTMLElement;
  const centre = clip(node, 81, 73, [50, 79, 40, 56, 83, 88], true);
  expect(centre).toEqual([66.5, 64.5]);
  expect(node.style.width).toBe("33px");
  expect(node.style.height).toBe("49px");
  expect(node.style.clipPath).toBe('path("M0 0h29v1h-29ZM6 48h27v1h-27Z")');
});

it("uses the REV.0 source set and the original wheel, cover and corner triangles", async () => {
  const { meshes, stl } = await loaded;
  const files = Object.keys(stl).sort();
  expect(files).toHaveLength(28);
  const hashes = files.map((name) => `${name}:${stl[name]}`).join("\n");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(hashes));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  expect(hex.slice(0, 12)).toBe("974c11b6ee8b");
  expect(files).not.toContain("keycap_click.stl");
  for (const [name, count] of Object.entries({
    left_wheel: 6980,
    left_wheel_journal: 1756,
    left_control_frame: 542,
    left_corner_module: 7226,
    left_encoder_retainer: 1636,
    left_plate: 8070,
    right_plate: 8070,
    c1: 16428,
    voice: 11416,
  })) {
    expect(atob(meshes[name][2]).length / 6, name).toBe(count);
  }
});

const close = (actual: number[], expected: number[]) => {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((x, i) => expect(x).toBeCloseTo(expected[i], 10));
};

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
      expect(z / 256).toBeLessThan(6.81);
      crests.add(Math.round((Math.atan2(y, x) * 52) / (2 * Math.PI) + 52) % 52);
    }
  }
  expect(crests.size).toBe(52);
  expect(2 * radius).toBeCloseTo(dial.diameter, 2);
  expect(width).toBeCloseTo(dial.width, 2);
  expect(bore).toBeCloseTo(12.2, 2);
});

it("assembles SK1–3 and the drum in the same 35° frame", async () => {
  const { parts } = await loaded;
  const cup = parts.find((p) => p.name === "left_corner_module")!;
  const world = (u: number, v: number, w: number) =>
    cup.pos.map((x, i) => x + cup.rot[i] * u + cup.rot[i + 3] * v + cup.rot[i + 6] * w);
  // shell.ball_cup_frame at c889ed7c. Check the world frame as well as the local offsets.
  close(cup.pos, [86.3905014404528, -24.92540366527904, 46.73523806378151]);
  const a = 35 * Math.PI / 180, b = 15 * Math.PI / 180;
  close(cup.rot, [
    -Math.sin(a), -Math.cos(a), 0,
    -Math.cos(a) * Math.sin(b), Math.sin(a) * Math.sin(b), Math.cos(b),
    -Math.cos(a) * Math.cos(b), Math.sin(a) * Math.cos(b), -Math.sin(b),
  ]);
  const axis = (i: number, sign = 1) => cup.rot.slice(i * 3, i * 3 + 3).map((x) => sign * x);
  for (const k of keys.slice(30, 33)) {
    const cap = parts.find((p) => p.id === k.id)!;
    close(cap.pos, world(k.u, k.v, 3.2));
    close(cap.rot, [...axis(0, -1), ...axis(1), ...axis(2, -1)]);
    expect(cap.name).toBe(k.name === "voice" ? "voice" : "c1");
  }
  const frame = parts.find((p) => p.name === "left_control_frame")!;
  close(frame.pos, world(0, 0, -1.6));
  close(frame.rot, cup.rot);
  for (const [name, u] of [["left_wheel_journal", 6.57], ["left_encoder_retainer", -7.3]] as const) {
    const bearing = parts.find((p) => p.name === name)!;
    close(bearing.pos, world(u, 0, 0));
    close(bearing.rot, [...axis(2), ...axis(1), ...axis(0, -1)]);
  }
  const drum = parts.find((p) => p.kind === "dial")!;
  close(drum.pos, world(dial.u + dial.width / 2, dial.v, dial.axisDepth));
  close(drum.rot, [...axis(1, -1), ...axis(2, -1), ...axis(0, -1)]);
});

it("retains the 29.25 × 16.5 mm voice bar's slope and both clipped shoulders", async () => {
  const { meshes } = await loaded;
  const points = new Int16Array(Uint8Array.from(atob(meshes.voice[0]), (c) => c.charCodeAt(0)).buffer);
  const xs = [], ys = [];
  let front = 0,
    back = 0;
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i] / 256, y = points[i + 1] / 256;
    xs.push(x);
    ys.push(y);
    // keycaps.voice_outline limits |x| + y to 15.37 before Q8 rounding.
    expect(Math.abs(x) + y).toBeLessThanOrEqual(15.37 + 1 / 256);
    if (points[i + 1] > 6 * 256) back = Math.max(back, points[i + 2]);
    if (points[i + 1] < -6 * 256) front = Math.max(front, points[i + 2]);
  }
  expect([Math.min(...xs), Math.max(...xs)]).toEqual([-14.625, 14.625]);
  expect([Math.min(...ys), Math.max(...ys)]).toEqual([-8.25, 8.25]);
  expect(back).toBeGreaterThan(front);
});

it("places both printed shells, plates and the ball in desk coordinates", async () => {
  const { parts } = await loaded;
  const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const tilt = 50 * Math.PI / 180;
  for (const side of ["left", "right"]) {
    const sign = side === "left" ? 1 : -1;
    const c = Math.cos(tilt), s = sign * Math.sin(tilt);
    for (const name of ["base", "foot"]) {
      const part = parts.find((p) => p.name === side + "_" + name)!;
      close(part.pos, [0, 0, name === "base" ? 5.6 : 0]);
      close(part.rot, identity);
    }
    const plate = parts.find((p) => p.name === side + "_plate")!;
    close(plate.pos, [sign * 12.07460395351178, 0, 17.966603000785152]);
    close(plate.rot, [c, 0, s, 0, 1, 0, -s, 0, c]);
  }
  const sphere = parts.find((p) => p.kind === "ball")!;
  close(sphere.pos, [-ball.x, ball.y, ball.z]);
  close(sphere.rot, identity);
});

it("matches the 39 editor targets and the REV.0 assembly", async () => {
  const { parts, meshes } = await loaded;
  const caps = parts.filter((p) => p.kind === "key");
  expect(caps).toHaveLength(keys.length);
  expect(new Set(caps.map((c) => c.name)).size).toBe(5);
  for (const k of keys) {
    const cap = caps.find((part) => part.id === k.id)!;
    expect(cap.side).toBe(k.side === "L" ? "left" : "right");
    if (k.plane === "main") {
      const sign = k.side === "L" ? 1 : -1;
      const tilt = 50 * Math.PI / 180, turn = k.rotation * Math.PI / 180;
      const ct = Math.cos(tilt), st = Math.sin(tilt), c = Math.cos(turn), s = Math.sin(turn);
      close(cap.pos, [sign * (10.389306178650028 + ct * k.u), k.v, 19.38073574209554 + st * k.u]);
      close(cap.rot, [sign * ct * c, s, st * c, -sign * ct * s, c, -st * s, -sign * st, 0, ct]);
    }
  }
  expect(caps.filter((p) => p.name === "home").map((p) => p.id)).toEqual([13, 16]);
  expect(parts.filter((p) => p.kind === "lamp")).toHaveLength(2);
  for (const { name } of parts) expect(meshes[name]).toBeDefined();
  for (const [v, n, f] of Object.values(meshes)) {
    expect(atob(v).length).toEqual(atob(n).length * 2);
    const indices = new Uint16Array(Uint8Array.from(atob(f), (c) => c.charCodeAt(0)).buffer);
    expect(indices.length % 3).toBe(0);
    expect(Math.max(...indices)).toBeLessThan(atob(v).length / 6);
  }
});
