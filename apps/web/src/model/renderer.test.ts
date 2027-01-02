import { it, expect } from "vitest";
import { ball, dial, keys, macroOffset } from "@omnis/core";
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

it("uses the REV.0 source set and preserves the production triangles", async () => {
  const { meshes, stl } = await loaded;
  const files = Object.keys(stl).sort();
  expect(files).toHaveLength(31);
  const hashes = files.map((name) => `${name}:${stl[name]}`).join("\n");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(hashes));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  expect(hex.slice(0, 12)).toBe("4c046b25a50c");
  expect(files).not.toContain("keycap_tray.stl");
  expect(files).not.toContain("left_corner_washer.stl");
  expect(files).not.toContain("keycap_click.stl");
  expect(files).toContain("keycap_macro.stl");
  expect(files).toContain("keycap_1u.stl");
  for (const [name, count] of Object.entries({
    left_wheel: 6980,
    left_wheel_journal: 2650,
    left_control_frame: 702,
    left_corner_module: 7948,
    left_foot: 18996,
    right_foot: 20078,
    rear_switch_slider: 124,
    right_ball_cup: 27894,
    right_ball_keeper: 3406,
    left_corner_bridge: 2094,
    left_corner_latch: 382,
    plate_key: 764,
    left_encoder_retainer: 1636,
    left_plate: 8070,
    right_plate: 8070,
    c1: 19540,
    home: 23154,
    macro: 16382,
    voice: 12976,
    thumb_main: 10390,
    thumb_sub: 10608,
    left_battery_cap: 2380,
    right_battery_cap: 384,
    left_base: 6660,
    right_base: 5634,
    left_corner_clamp: 272,
  })) {
    expect(atob(meshes[name][2]).length / 6, name).toBe(count);
  }
});

it("matches the V1 cradle across the 1u and home keycaps", async () => {
  const { meshes, heights } = await loaded;
  for (const name of ["c1", "home"]) {
    const points = new Int16Array(Uint8Array.from(atob(meshes[name][0]), (c) => c.charCodeAt(0)).buffer);
    expect(heights[name]).toBe(8.52);
    let rim = 0, floor = Infinity, samples = 0, error = 0;
    for (let i = 0; i < points.length; i += 3) {
      const x = points[i] / 256, y = points[i + 1] / 256, z = points[i + 2] / 256;
      rim = Math.max(rim, z);
      // Sample the central strip, clear of the home bar, skirt and rounded shoulder.
      if (Math.abs(x) > 6.5 || Math.abs(y) > 0.4 || z < 8) continue;
      floor = Math.min(floor, z);
      // keycaps.height: half-span 7.06 mm, depth 1.18 mm, central radius 15.30 mm.
      const bowl = (1 - (x / 7.06) ** 2) * (1 - (y / 7.06) ** 2);
      const expected = heights[name] + 1.18 * (1 - bowl ** 1.38);
      error = Math.max(error, Math.abs(z - expected));
      samples++;
    }
    expect(samples).toBeGreaterThan(0);
    expect(error).toBeLessThan(1 / 256);
    expect(rim - floor).toBeCloseTo(1.18, 2);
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

it("assembles four keys and the drum in the same 35° frame", async () => {
  const { parts } = await loaded;
  const cup = parts.find((p) => p.name === "left_corner_module")!;
  const world = (u: number, v: number, w: number) =>
    cup.pos.map((x, i) => x + cup.rot[i] * u + cup.rot[i + 3] * v + cup.rot[i + 6] * w);
  // shell.ball_cup_frame at ff8668be. Check the world frame as well as the local offsets.
  close(cup.pos, [86.3905014404528, -24.92540366527904, 46.73523806378151]);
  const a = 35 * Math.PI / 180, b = 15 * Math.PI / 180;
  close(cup.rot, [
    -Math.sin(a), -Math.cos(a), 0,
    -Math.cos(a) * Math.sin(b), Math.sin(a) * Math.sin(b), Math.cos(b),
    -Math.cos(a) * Math.cos(b), Math.sin(a) * Math.cos(b), -Math.sin(b),
  ]);
  const axis = (i: number, sign = 1) => cup.rot.slice(i * 3, i * 3 + 3).map((x) => sign * x);
  for (const k of keys.filter((k) => k.plane === "corner")) {
    const cap = parts.find((p) => p.id === k.id)!;
    close(cap.pos, world(k.u, k.v, 3.2));
    close(cap.rot, k.rotation === 90
      ? [...axis(1, -1), ...axis(0, -1), ...axis(2, -1)]
      : [...axis(0, -1), ...axis(1), ...axis(2, -1)]);
    expect(cap.name).toBe(k.name.startsWith("click") ? "c1" : k.name);
  }
  const frame = parts.find((p) => p.name === "left_control_frame")!;
  expect(dial.diameter / 2 - dial.axisDepth - dial.frameHeight).toBeCloseTo(6.8, 10);
  close(frame.pos, world(0, 0, -dial.frameHeight));
  close(frame.rot, cup.rot);
  const bridge = parts.filter((p) => p.name === "left_corner_bridge");
  expect(bridge).toHaveLength(1);
  close(bridge[0].pos, world(0, 20, 14.4));
  close(bridge[0].rot, [...axis(0, -1), ...axis(1), ...axis(2, -1)]);
  const latch = parts.filter((p) => p.name === "left_corner_latch");
  expect(latch).toHaveLength(1);
  close(latch[0].pos, world(0, 14.85, 17.2));
  close(latch[0].rot, [...axis(0), ...axis(2, -1), ...axis(1)]);
  const clamps = parts.filter((p) => p.name === "left_corner_clamp");
  expect(clamps).toHaveLength(2);
  [-10.5, 10.5].forEach((u, i) => close(clamps[i].pos, world(u, -35.2, 16.3)));
  for (const [name, u] of [["left_wheel_journal", dial.u + 6.36], ["left_encoder_retainer", dial.u - 7.3]] as const) {
    const bearing = parts.find((p) => p.name === name)!;
    close(bearing.pos, world(u, 0, 0));
    close(bearing.rot, [...axis(2), ...axis(1), ...axis(0, -1)]);
  }
  const drum = parts.find((p) => p.kind === "dial")!;
  close(drum.pos, world(dial.u + dial.width / 2, dial.v, dial.axisDepth));
  close(drum.rot, [...axis(1, -1), ...axis(2, -1), ...axis(0, -1)]);
});

it("preserves the 60.82 mm frame, 1u clicks, sloping voice bar and both macro chamfers", async () => {
  const { meshes } = await loaded;
  const vertices = (name: string) =>
    new Int16Array(Uint8Array.from(atob(meshes[name][0]), (c) => c.charCodeAt(0)).buffer);
  const extent = (name: string, axis: number) => {
    const values = vertices(name).filter((_, i) => i % 3 === axis);
    return (Math.max(...values) - Math.min(...values)) / 256;
  };
  for (const name of ["left_control_frame", "right_ball_bezel"]) {
    expect(extent(name, 0)).toBeCloseTo(60.82, 2);
  }
  // V1 narrows the skirt and shoulder for tilted travel, keeping the nominal 2D footprint.
  expect([keys[30].width, keys[30].depth]).toEqual([16.5, 16.5]);
  for (const name of ["c1", "home"]) {
    expect(extent(name, 0)).toBeCloseTo(16.34, 2);
    expect(extent(name, 1)).toBeCloseTo(16.27, 2);
  }
  const macro = vertices("macro");
  const { width, depth } = keys[39];
  // keycaps.BAR_INSET shrinks the moving shells, leaving both switch seats fixed.
  const macroInset = 0.47, voiceInset = 0.5;
  expect(extent("macro", 0)).toBeCloseTo(depth - 2 * macroInset, 2);
  // bar_shell reshapes the rear skirt of both corner caps after the inset.
  expect(extent("macro", 1)).toBeCloseTo(15.521, 2);
  const limit = (width + depth) / 2 - 6.2 - Math.SQRT2 * macroInset;
  for (const sign of [-1, 1]) {
    let edge = -Infinity;
    for (let i = 0; i < macro.length; i += 3) {
      edge = Math.max(edge, (sign * macro[i] + macro[i + 1]) / 256 + macroOffset);
    }
    expect(edge).toBeCloseTo(limit, 2);
  }
  const points = vertices("voice");
  const xs = [], ys = [];
  let front = 0,
    back = 0;
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i] / 256, y = points[i + 1] / 256;
    xs.push(x);
    ys.push(y);
    // Only the rear 1.8 mm is warped, starting at y = 7.75 - 1.8.
    const limit = y > 5.95 ? 14.719 : 15.37 - Math.SQRT2 * voiceInset;
    expect(Math.abs(x) + y).toBeLessThanOrEqual(limit + 1 / 256);
    if (points[i + 1] > 6 * 256) back = Math.max(back, points[i + 2]);
    if (points[i + 1] < -6 * 256) front = Math.max(front, points[i + 2]);
  }
  expect(Math.min(...xs)).toBeCloseTo(-keys[32].width / 2 + voiceInset, 2);
  expect(Math.max(...xs)).toBeCloseTo(keys[32].width / 2 - voiceInset, 2);
  expect([Math.min(...ys), Math.max(...ys)]).toEqual([-7.75, 7.875]);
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
    // Invert the print poses in battery.printpart, rear.slider_print
    // and fasteners.keys_in_place. Both hands use the same local datums.
    const onSide = (name: string) => parts.filter((p) => p.side === side && p.name === name);
    close(onSide(side + "_battery_cap")[0].pos, [0, 0, 0]);
    close(onSide(side + "_battery_roof")[0].pos, [0, Math.fround(29.97), 0]);
    close(onSide(side + "_battery_leaf")[0].pos, [sign * Math.fround(33.16), 0, 0]);
    close(onSide("rear_switch_slider")[0].pos, [sign * 50 + 12.8, 42.45, 7.96 + 6.85]);
    const locators = onSide("plate_key");
    expect(locators).toHaveLength(2);
    [[-10.35, 14.85], [47, -35.2]].forEach(([x, y], i) =>
      close(locators[i].pos, [plate.pos[0] + sign * c * x - s * 1.4, y, plate.pos[2] + Math.abs(s) * x + c * 1.4]),
    );
    const thumb = onSide("thumb_main")[0];
    const lip = 8.25 + 0.6 + 2.15 / 2;
    close(onSide("lamp")[0].pos, thumb.pos.map((v, i) => v - thumb.rot[3 + i] * lip + thumb.rot[6 + i] * 4.5));
  }
  const cup = parts.find((p) => p.name === "right_ball_cup")!;
  const bezel = parts.find((p) => p.name === "right_ball_bezel")!;
  close(cup.pos, [-86.3905014404528, -24.92540366527904, 46.73523806378151]);
  close(bezel.pos, cup.pos.map((v, i) => v - 1.6 * cup.rot[6 + i]));
  const sphere = parts.find((p) => p.kind === "ball")!;
  close(sphere.pos, [-ball.x, ball.y, ball.z]);
  close(sphere.rot, identity);
});

it("locks the three common keepers into the reflected right cup", async () => {
  const { parts } = await loaded;
  const covers = parts.filter((p) => p.name === "right_ball_keeper");
  expect(covers).toHaveLength(3);
  // keeper_checks.inspect at ff8668be, with the print offset restored.
  const seats = [
    [-80.437225576541, -20.756875028326, 15.835435375961],
    [-49.381492194207, -21.312492900104, 37.013364622010],
    [-70.337649208118, 8.616000968287, 37.013364622010],
  ];
  const sphere = parts.find((p) => p.kind === "ball")!;
  for (const [i, cover] of covers.entries()) {
    expect(cover.side).toBe("right");
    close(cover.pos, seats[i]);
    // keeper.frame projects the rear seat normals perpendicular to the tongue axis.
    const x = i === 0
      ? [0.824704770349, -0.562226764237, -0.061344171195]
      : [0.212012149897, 0.148452505550, 0.965925826289];
    const radial = seats[i].map((v, j) => v - sphere.pos[j]);
    const along = radial.reduce((sum, v, j) => sum + v * x[j], 0);
    const normal = radial.map((v, j) => v - along * x[j]);
    const z = normal.map((v) => v / Math.hypot(...normal));
    const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
    close(cover.rot, [...x, ...y, ...z]);
  }
});

it("matches the 40 editor targets and the REV.0 assembly", async () => {
  const { parts, meshes } = await loaded;
  const caps = parts.filter((p) => p.kind === "key");
  expect(parts).toHaveLength(115);
  expect(caps).toHaveLength(keys.length);
  const counts: Record<string, number> = {};
  for (const cap of caps) counts[cap.name] = (counts[cap.name] ?? 0) + 1;
  expect(counts).toEqual({ c1: 30, home: 2, thumb_main: 2, thumb_sub: 4, macro: 1, voice: 1 });
  const switches = parts.filter((p) => p.kind === "switch");
  expect(switches).toHaveLength(caps.length);
  switches.forEach((sw, i) => close(sw.pos, caps[i].pos));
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
