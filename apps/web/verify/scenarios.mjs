import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { styled } from "./visual.mjs";

export const key = (page, n) => page.locator(`.board-area [data-key="${n}"]`);
export const layer = (page, n) => page.locator(".tabs button").nth(n);
export const palette = (page, text) => page.locator(".palette").getByText(text, { exact: true });
export const selected = (page, n) => page.locator(`[data-key="${n}"][aria-pressed=true]`).waitFor();
export const status = (page, text) => page.locator(".notice").filter({ hasText: text }).waitFor();
export const legendIs = (page, n, text) => key(page, n).filter({ hasText: text }).waitFor();
export const press = (page, keys) => page.keyboard.press(keys);
export const button = (page, name) => page.locator(".inspector").getByRole("button", { name, exact: true });
const slider = (page, name) => page.getByRole("slider", { name });
// The list stays open from one key to the next
export async function list(page) {
  const b = button(page, "一覧から選ぶ");
  if ((await b.getAttribute("aria-expanded")) === "false") await b.click();
}
export const more = (page) => page.locator(".more > summary").click();
export const saved = (page) => page.locator(".commit > span").filter({ hasText: "反映済み" }).waitFor();
export const pending = (page, n) =>
  page
    .locator(".commit summary")
    .filter({ hasText: `未反映 ${n} 件` })
    .waitFor();
export const upload = (page, text) =>
  page
    .locator("input[type=file]")
    .setInputFiles({ name: "omnis.json", mimeType: "application/json", buffer: Buffer.from(text) });

async function download(page) {
  const ready = page.waitForEvent("download");
  await page.getByRole("button", { name: "JSON を書き出す" }).click();
  const file = await ready;
  assert.equal(file.suggestedFilename(), "omnis.json");
  return readFile(await file.path(), "utf8");
}
// Changes are written one by one as they are made, unless asked not to
async function batch(page) {
  await page.evaluate(() => localStorage.setItem("omnis-studio:mode", "batch"));
  await page.reload();
  await page.locator('.board-area[data-loading="false"]').waitFor();
  await saved(page);
}

// Every state of the screen worth measuring, each from a fresh page
export const states = {
  key: async (page) => {
    await key(page, 0).click();
    await press(page, "Meta+Shift+Digit4");
    await legendIs(page, 0, "⌘⇧4");
    await page.locator(".presets summary").click();
  },
  recording: async (page) => {
    await key(page, 34).click();
    await page.locator(".mods").getByTitle("Shift", { exact: true }).click();
    await page.locator(".record[aria-pressed=true] .blank").waitFor();
  },
  list: async (page) => {
    await key(page, 12).click();
    await list(page);
  },
  search: async (page) => {
    await press(page, "/");
    await page.keyboard.type("a");
  },
  hold: async (page) => {
    await key(page, 32).click();
    await page.locator(".use-head button", { hasText: "長押し" }).first().click();
    await press(page, "Escape");
  },
  steps: async (page) => {
    await key(page, 39).click();
    await press(page, "Meta+KeyC");
    await button(page, "＋ 連続手順").click();
    await press(page, "Enter");
    await button(page, "＋ 待ち時間").click();
    await saved(page);
  },
  combo: async (page) => {
    await key(page, 1).click();
    await key(page, 2).click({ modifiers: ["Shift"] });
    await list(page);
    await palette(page, "Esc").click();
    await joined(page, 1, 2).filter({ hasText: "Esc" }).waitFor();
  },
  // As many as there can be: neighbours, both hands, a corner, three keys
  combos: async (page, core) => {
    await importSettings(page, core, withCombos(core, crowd));
    await page.locator(".combos-open").click();
    await page.locator(".combos > li").nth(crowd.length - 1).waitFor();
    await page.locator(".combos > li .out").first().click();
    await page.locator(".combos > li[data-open=true] .record").waitFor();
  },
  "combo-keys": async (page) => {
    await key(page, 3).click();
    await button(page, "＋ 同時押し").click();
    await guide(page, "一緒に押すもう 1 つのキーを図から選んでください");
  },
  "combo-out": async (page) => {
    await page.locator(".combos-open").click();
    await button(page, "＋ 同時押しを追加").click();
    await key(page, 16).click();
    await key(page, 17).click();
    await guide(page, "出すキーを押してください");
  },
  held: async (page) => {
    await page.keyboard.down("Space");
    await shows(page, "02 Numbers");
  },
  wireless: async (page) => {
    await page.locator(".device").click();
    await button(page, "無線").click();
    await page.locator(".firmware").getByText("更新には USB ケーブルを使います").waitFor();
  },
  special: async (page) => {
    await layer(page, 3).click();
    await key(page, 22).click();
    await press(page, "Escape");
    await more(page);
    await button(page, "＋ ⇧ と一緒のとき").click();
    await press(page, "Delete");
    await page.locator(".rule").waitFor();
  },
  layer: async (page) => {
    await layer(page, 3).click();
    await page.locator(".start .toggle").click();
    await page.locator(".links [data-link=tri]").waitFor();
  },
  locked: async (page) => {
    await layer(page, 1).click();
    await key(page, 34).click();
    await page.locator(".locked").waitFor();
  },
  guard: async (page) => {
    await key(page, 34).click();
    await page.locator(".use-head button", { hasText: "長押し" }).first().click();
    await press(page, "a");
    await page.locator(".guard").waitFor();
  },
  move: async (page) => {
    await layer(page, 1).click();
    await button(page, "開くキーを変える").click();
    await page.locator(".free").first().waitFor();
  },
  dial: async (page) => {
    await page.locator(".accessories button").first().click();
  },
  ball: async (page) => {
    await page.locator(".accessories button").last().click();
    await more(page);
  },
  device: async (page) => {
    await page.locator(".device").click();
    await more(page);
    await page.locator(".sim > summary").click();
  },
  update: async (page) => {
    await page.locator(".device").click();
    await page.locator(".sim > summary").click();
    await page.locator(".sim select").selectOption({ label: "右手との通信が途切れる" });
    await page.locator(".firmware .primary").click();
    await page.locator(".firmware [role=alert]").waitFor();
  },
  tester: async (page) => {
    await page.locator(".test").click();
    for (const code of ["KeyA", "KeyS"]) await press(page, code);
    await together(page, "KeyF", "KeyJ");
    await page.locator(".log li[data-kind=combo]").waitFor();
    await page.keyboard.up("KeyF");
    await page.keyboard.up("KeyJ");
  },
};

// Both on their way before the page has drawn the first
const together = (page, ...codes) => Promise.all(codes.map((code) => page.keyboard.down(code)));
export const view = (page, name) => page.locator(".camera").getByText(name, { exact: true }).click();
const near = (page, part) => page.locator(`.board-area[data-detail="${part}"][data-settled="true"]`).waitFor();
// From a corner to all the keys, where there is a model
const stepBack = async (page) => {
  if (await page.locator(".board-area[data-detail]").count()) await page.getByRole("button", { name: "全体を表示" }).click();
};
const whole = (page) => page.locator(".board-area:not([data-detail])").waitFor();
// The name of a combo on the drawing, by its keys
export const joined = (page, ...ids) => page.locator(`.links [data-keys="${ids.join(" ")}"]`);
export const guide = (page, text) => page.locator(".guide").filter({ hasText: text }).waitFor();
// The layer on the drawing and in the bar above it
export const shows = (page, name) => page.waitForFunction((name) => document.querySelector('.tabs [aria-pressed="true"]')?.innerText.replace(/\s+/g, " ").trim() === name, name);
const corner = [[30, "ドラム手前の上"], [31, "ドラム手前の下"], [32, "音声入力バー"], [39, "マクロバー"]];

// Click through the depth-tested surfaces, including the keys around the
// drum: from the whole keyboard in both views, then from close by.
export async function cornerPicking(page) {
  const pick = async (id, label) => {
    if (id === 39) assert.equal(await key(page, id).textContent(), "Macro");
    await key(page, id).click();
    await selected(page, id);
    assert.ok((await page.locator(".identity h2").textContent()).includes(label));
    // No longer waiting for a key, then no longer on this one
    await press(page, "Escape");
    await press(page, "Escape");
  };
  const part = async (name) => {
    await page.locator(`[data-part="${name}"]`).click();
    await page.locator(`.inspector[data-of="${name}"]`).waitFor();
  };
  for (const mode of ["2D", "立体"]) {
    await view(page, mode);
    for (const [id, label] of corner) {
      // Nothing is chosen any more: the whole keyboard is there again
      await whole(page);
      await pick(id, label);
    }
    for (const name of ["dial", "ball"]) {
      await whole(page);
      await part(name);
      if (mode === "立体") await near(page, name);
      await press(page, "Escape");
    }
  }
  // From one part of the corner to the next, without stepping back
  await part("dial");
  await near(page, "dial");
  for (const [id, label] of corner) {
    await key(page, id).click();
    await selected(page, id);
    await near(page, "dial");
    assert.ok((await page.locator(".identity h2").textContent()).includes(label));
    await part("dial");
  }
  await key(page, 39).click();
  await press(page, "x");
  await legendIs(page, 39, "X");
  await saved(page);
  assert.deepEqual(JSON.parse(await download(page)).layers[0][39], { tap: "X", hold: "None" });
  await page.getByRole("button", { name: "取り消す" }).click();
  await legendIs(page, 39, "Macro");
}

// Where the drum or the ball really is on the canvas, in page pixels. A
// chosen drum is the only red thing on the model. The ball is what changes
// when its glass (material 2) is painted plain (3) for one picture.
async function painted(page, part) {
  // What is in view: on a phone, one hand of the two
  const box = await page.locator(".board-scroll").boundingBox();
  const shot = async () =>
    (await styled(page, ".legends, .overlay { visibility: hidden !important }", () => page.screenshot({ clip: box, animations: "disabled" }))).toString("base64");
  const point = (type) => page.locator(`[data-part="${part}"]`).dispatchEvent(type, { bubbles: true });
  const shots = [await shot()];
  if (part === "ball") {
    await page.evaluate(() => (window.plainBall = true));
    await point("pointerover"); // draws again
    shots.push(await shot());
    await page.evaluate(() => (window.plainBall = false));
    await point("pointerout");
  }
  const at = await page.evaluate(async (shots) => {
    let width;
    const [a, b] = await Promise.all(
      shots.map(async (b64) => {
        const img = await createImageBitmap(new Blob([Uint8Array.fromBase64(b64)], { type: "image/png" }));
        const ctx = new OffscreenCanvas(img.width, img.height).getContext("2d");
        ctx.drawImage(img, 0, 0);
        width = img.width;
        return ctx.getImageData(0, 0, img.width, img.height).data;
      }),
    );
    const [xs, ys] = [[], []];
    for (let i = 0; i < a.length; i += 4)
      if (b ? Math.abs(a[i] - b[i]) > 1 : a[i] > 70 && a[i] > 2.2 * a[i + 1] && a[i] > 2.2 * a[i + 2]) {
        xs.push((i / 4) % width);
        ys.push(Math.floor(i / 4 / width));
      }
    // The outermost few pixels can be a reflection in the case
    const ends = (list) => (list.sort((a, b) => a - b), [list[Math.floor(list.length * 0.002)], list[Math.floor(list.length * 0.998)]]);
    return { count: xs.length, x: ends(xs), y: ends(ys) };
  }, shots);
  assert.ok(at.count > 300, `${part} is on the canvas: ${at.count} px`);
  return { x: box.x + (at.x[0] + at.x[1]) / 2, y: box.y + (at.y[0] + at.y[1]) / 2, width: at.x[1] - at.x[0], height: at.y[1] - at.y[0] };
}

// There are two views and no more, neither of which can be turned: a pointer
// pulled over the drawing, a wheel or a key with it moves nothing.
export async function fixedView(page) {
  assert.deepEqual(await page.locator(".camera button").allInnerTexts(), ["立体", "2D"]);
  assert.equal(await page.locator(".camera [aria-pressed=true]").innerText(), "立体");
  for (const gone of ["俯瞰", "部位拡大", "視点を戻す"]) assert.equal(await page.getByText(gone).count(), 0, gone);
  const places = () =>
    page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll(".part, .links > *, .tag")].map((el) => {
          const r = el.getBoundingClientRect();
          return [el.dataset.part ?? el.dataset.link ?? el.textContent, [r.x, r.y, r.width, r.height].map((v) => +v.toFixed(2)).join()];
        }),
      ),
    );
  const picture = async () => (await page.locator(".board-area canvas").screenshot({ animations: "disabled" })).toString("base64");
  const box = await page.locator(".board-area").boundingBox();
  const at = (x, y) => [box.x + box.width * x, box.y + box.height * y];
  for (const mode of ["立体", "2D"]) {
    await view(page, mode);
    await page.mouse.move(0, 0);
    // The lights under the thumbs go out 2.6 s after connecting
    await page.waitForTimeout(2800);
    const looks = mode === "立体" ? await picture() : null;
    for (const [from, to, button, held] of [
      // From the case, the space between the hands, a key and the ball
      [[0.5, 0.9], [0.8, 0.4], "left"],
      [[0.5, 0.3], [0.1, 0.8], "left"],
      [[0.16, 0.36], [0.6, 0.85], "left"],
      [[0.62, 0.55], [0.2, 0.2], "left"],
      [[0.5, 0.9], [0.7, 0.6], "right"],
      [[0.5, 0.9], [0.7, 0.6], "middle"],
      [[0.5, 0.9], [0.7, 0.6], "left", "Shift"],
    ]) {
      // Shift goes down on the drawing too, and stays where it is
      if (held) await page.keyboard.down(held);
      const before = await places();
      await page.mouse.move(...at(...from));
      await page.mouse.down({ button });
      await page.mouse.move(...at(...to), { steps: 8 });
      assert.deepEqual(await places(), before, `${mode}: nothing moves with the pointer`);
      await page.mouse.up({ button });
      assert.deepEqual(await places(), before, `${mode}: nothing has moved after it`);
      if (held) await page.keyboard.up(held);
    }
    await page.mouse.move(0, 0);
    // A key that was pulled at has the focus, and shows it from the next key on
    await page.evaluate(() => document.activeElement.blur());
    if (looks) assert.ok((await picture()) === looks, "the model is drawn as before");
    const before = await places();
    await page.mouse.move(...at(0.5, 0.8));
    await page.mouse.wheel(120, 240);
    await page.mouse.move(0, 0);
    assert.deepEqual(await places(), before, `${mode}: nothing moves with the wheel`);
    assert.equal(await page.locator(".part[aria-pressed=true]").count(), 0, "a pull chooses nothing");
  }
}

// The drum and the ball come close at once, and the whole keyboard is one
// click away. What is drawn over them stays on them.
export async function closeUp(page) {
  const names = () => page.locator(".camera button").allInnerTexts();
  const pressed = () => page.locator(".camera [aria-pressed=true]").innerText();
  const back = page.getByRole("button", { name: "全体を表示" });
  assert.equal(await back.count(), 0);
  await page.evaluate(() => {
    const { uniform1f } = WebGLRenderingContext.prototype;
    WebGLRenderingContext.prototype.uniform1f = function (at, v) {
      return uniform1f.call(this, at, window.plainBall && v === 2 ? 3 : v);
    };
  });
  // The lights under the thumbs are red too, for 2.6 s after connecting
  await page.waitForTimeout(2800);
  for (const [part, button] of [["dial", "first"], ["ball", "last"]]) {
    // No flight of the camera: the frame after the click is the final one
    const [at, later] = await page.locator(".accessories button")[button]().evaluate(async (el, part) => {
      const frame = () => new Promise(requestAnimationFrame);
      const place = () => JSON.stringify(document.querySelector(`[data-part="${part}"]`).getBoundingClientRect());
      el.click();
      await frame();
      await frame();
      const first = place();
      await new Promise((done) => setTimeout(done, 600));
      return [first, place()];
    }, part);
    assert.equal(at, later);
    await near(page, part);
    // The same two views as ever
    assert.deepEqual(await names(), ["立体", "2D"]);
    assert.equal(await pressed(), "立体");
    const over = async () => {
      const mark = await page.locator(`[data-part="${part}"] .axis`).evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2, width: r.width };
      });
      const real = await painted(page, part);
      const [dx, dy] = [mark.x - real.x, mark.y - real.y];
      const size = Math.max(real.width, real.height);
      assert.ok(Math.hypot(dx, dy) < size * 0.05, `${part}: the mark is ${Math.hypot(dx, dy).toFixed(1)} px off on a part of ${size} px`);
      return { size, share: mark.width / real.width };
    };
    const { size: large, share } = await over();
    if (part === "ball") assert.ok(share > 0.9 && share < 1, `the reticle fills the ball without leaving it: ${share.toFixed(2)}`);
    // Back to the whole keyboard, with the same part in the same panel
    await back.click();
    await whole(page);
    await page.locator(`.inspector[data-of="${part}"]`).waitFor();
    assert.ok((await over()).size < large * 0.95, "the close-up is larger");
    // Chosen again, it comes close again; laid flat, it stays as it is
    await page.locator(".accessories button")[button]().click();
    await near(page, part);
    await view(page, "2D");
    await page.locator('.board-area[data-ready="2d"]').waitFor();
    await whole(page);
    assert.equal(await back.count(), 0);
    await view(page, "立体");
    await near(page, part);
    await over();
  }
  // Another key brings the whole keyboard back by itself
  await page.locator(".accessories button").first().click();
  await near(page, "dial");
  await press(page, "Escape");
  await whole(page);
  await key(page, 32).click();
  await near(page, "dial");
  await press(page, "Escape");
  await press(page, "f");
  await whole(page);
  await selected(page, 13);
}

// The plots say in numbers what the pads do
export async function plots(page) {
  const plot = (n) => page.locator(".plot").nth(n);
  const reads = (n, text) => plot(n).locator("output").filter({ hasText: text }).waitFor();
  const curve = (n) => plot(n).locator(".curve").getAttribute("d");
  await page.locator(".accessories button").first().click();
  assert.equal(await page.locator(".plot").count(), 2);
  assert.match(await plot(0).locator("output").innerText(), /^1 回弾くと \d+ 行、\d+\.\d 秒進みます$/);
  const lines = async () => Number(/\d+(?= 行)/.exec(await plot(0).locator("output").innerText())[0]);
  const [usual, shape] = [await lines(), await curve(1)];
  await slider(page, "滑る長さ").press("End");
  assert.ok((await lines()) > usual, "a longer coast goes further");
  assert.notEqual(await curve(1), shape);
  // Pointing at the slow end: one line for each notch
  await plot(0).locator("svg").hover({ position: { x: 6, y: 30 } });
  await reads(0, "6 段回すと 6 行（1 段 1 行）");
  await page.mouse.move(0, 0);
  await page.getByRole("switch", { name: "弾くと慣性で回り続ける" }).click();
  assert.equal(await page.locator(".plot").count(), 1);
  await page.locator(".accessories button").last().click();
  await reads(0, "10 mm 転がすと 472 点");
  await reads(1, "10 mm 転がすと 7 行");
  await slider(page, "ポインタの速さ").press("End");
  await reads(0, "10 mm 転がすと 1,417 点");
  await plot(0).locator(".usual").waitFor();
  await slider(page, "スクロールの速さ").press("End");
  await reads(1, "10 mm 転がすと 88 行");
}

// Settings with a long shortcut on every key that only has a tap
export function longest(core, mode) {
  const s = core.defaults();
  s.mode = mode;
  const long = ["Primary+Alt+Shift+PgDn", "Primary+Shift+Home", "Alt+Shift+GUI+Bksp", "Primary+Alt+Shift+GUI+4", "Primary+Space", "Ctrl+Alt+Shift+F12", "Primary+Alt", "Once:Shift", "Lang", "Profile"];
  s.layers[0].filter((b) => b.hold === "None").forEach((b, i) => (b.tap = long[i % long.length]));
  return s;
}
export async function importSettings(page, core, settings) {
  await upload(page, core.settingsFile(settings));
  await status(page, "設定を読み込みました");
}

// Settings with these combos on Base: what each does, then its keys
export function withCombos(core, list) {
  const s = core.defaults();
  s.combos = s.combos.map((_, i) => (list[i] ? { layer: 0, keys: list[i].slice(1), out: list[i][0] } : null));
  return s;
}
// The four in the picture this was asked for with, and as many as there can be
export const four = [["Tab", 10, 11], ["Esc", 0, 1], ["Kana", 12, 13], ["Lang", 13, 16]];
export const crowd = [["Lang", 13, 16], ["Eisu", 2, 3], ["Kana", 6, 7], ["Bksp", 12, 22], ["Primary+Shift+4", 16, 17, 18], ["Middle", 30, 31], ["PTT", 14, 32], ["Enter", 10, 13]];

// Eight that lead from one hand to the other, all of them next to each other
export const across = [["Bksp", 0, 9], ["Enter", 1, 8], ["Tab", 2, 7], ["Esc", 3, 6], ["Kana", 4, 5], ["Eisu", 10, 19], ["Lang", 11, 18], ["Del", 12, 17]];
// Keys of one hand that are far apart, one of them with a name as wide as itself
export const withSpace = { "q-space": [["Tab", 0, 34]], "a-space": [["Esc", 10, 34]], spaces: [["Tab", 0, 34], ["Esc", 10, 34], ["Bksp", 6, 38], ["Kana", 19, 38]] };

// Whatever is in the middle of a name, as the pointer finds it, belongs to that
// combo and no other. Where the drawing is larger than the window, each name is
// brought into view first.
export async function namesAnswer(page) {
  const wrong = await page.evaluate(() => {
    const issues = [];
    for (const el of document.querySelectorAll('.links > button:not([data-label="true"])')) {
      el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      if (hit !== el) issues.push(`${el.dataset.keys} is under ${hit?.dataset?.keys ?? hit?.className ?? "nothing"}`);
    }
    return issues;
  });
  await page.locator(".board-scroll").evaluate((el) => (scrollTo(0, 0), (el.scrollLeft = 0)));
  return wrong;
}

// Press the name of every combo on the drawing: each opens that one. Gives
// back those that have no button of their own, where the keys leave no room.
export async function openByName(page, list) {
  const labels = [];
  for (const [, ...ids] of list) {
    const name = joined(page, ...ids);
    if ((await name.getAttribute("data-label")) === "true") {
      labels.push(await name.innerText());
      await name.evaluate((el) => el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" }));
      const { x, y } = await middle(name);
      await page.mouse.move(x, y);
      await page.waitForFunction((n) => document.querySelectorAll(".cap.marked").length === n, ids.length);
      await page.mouse.click(x, y);
    } else await name.click();
    await page.waitForFunction((ids) => ids.length === document.querySelectorAll('.cap[aria-pressed="true"]').length && ids.every((id) => document.querySelector(`[data-key="${id}"][aria-pressed="true"]`)), ids);
    await page.locator('.inspector[data-of="combo"]').waitFor();
    await press(page, "Escape");
    await press(page, "Escape");
    await page.locator(".start").waitFor();
  }
  await page.mouse.move(0, 0);
  await page.locator(".board-scroll").evaluate((el) => (scrollTo(0, 0), (el.scrollLeft = 0)));
  return labels;
}

// What `window.board`, or the other one, holds, against the settings it should
// have
export async function holds(page, core, want, which = "board") {
  const c = core.compile(want);
  const board = await page.evaluate(
    ({ drum, which }) => {
      const { keymap, combos, macros, records } = window[which];
      return { keymap, combos, macros: [...macros], drum: [...records.get(drum)] };
    },
    { drum: core.blocks.drum, which },
  );
  c.keymap.forEach((row, l) => row.forEach((code, id) => assert.equal(board.keymap[l][core.matrix[id][0]][core.matrix[id][1]], code, `layer ${l}, key ${id}`)));
  assert.deepEqual(board.combos, c.combos);
  assert.deepEqual(board.macros.slice(0, c.macros.length), [...c.macros]);
  assert.deepEqual(board.drum.slice(0, 4), [...core.encodeBlocks(want).drum].slice(0, 4));
}
const joinBoard = async (page) => {
  await page.locator(".joining").getByRole("button", { name: "お手元の Omnis をつなぐ" }).click();
};

// The keyboard on the desk: the browser's list, edits written to it, and a
// cable pulled out in the middle. `window.board` is what the page plugs in.
export async function realKeyboard(page, core) {
  const board = (f, arg) => page.evaluate(f, arg);
  const same = (want) => holds(page, core, want);
  const state = (text) => page.locator(".device").filter({ hasText: text }).waitFor();
  const join = () => joinBoard(page);
  const want = core.defaults();
  // Tried in the demo first
  await key(page, 13).click();
  await press(page, "x");
  await saved(page);
  want.layers[0][13].tap = "X";
  await button(page, "選択を解除").click();
  await button(page, "お手元の Omnis をつなぐ").click();
  // Closing the browser's list, or choosing something else, changes nothing
  await board(() => (window.board.chooser = "cancel"));
  await join();
  await page.locator(".joining").getByText("いまはデモです").waitFor();
  await board(() => (window.board.chooser = "stranger"));
  await join();
  await status(page, "選んだ機器は Omnis ではありません");
  await state("デモ接続中");
  await page.getByRole("button", { name: "エラーを閉じる" }).click();
  await board(() => (window.board.chooser = "omnis"));
  await join();
  await state("接続中");
  await page.locator(".device", { hasText: "デモ" }).waitFor({ state: "detached" });
  await page.getByText("公開中の更新はありません").waitFor();
  // The edit from the demo waits to be sent
  await status(page, "デモで変えた 1 件は、まだ Omnis に書き込んでいません");
  await pending(page, 1);
  await same(core.defaults());
  await page.locator(".commit .primary").click();
  await saved(page);
  await same(want);
  // From here on each edit is written as it is made
  await key(page, 14).click();
  await press(page, "Meta+Shift+Digit4");
  await saved(page);
  want.layers[0][14].tap = "Primary+Shift+4";
  await page.locator(".accessories button").first().click();
  await page.getByRole("switch", { name: "回す向きを反対にする" }).click();
  await saved(page);
  want.drum.reverse = true;
  await same(want);
  await stepBack(page);
  // One that reads back as something else is said so, and stays on screen
  await board(() => (window.board.fault = (r) => (r[0] === 0x04 ? "wrong" : undefined)));
  await key(page, 15).click();
  await press(page, "y");
  await status(page, "一致しませんでした");
  await pending(page, 1);
  await board(() => (window.board.fault = null));
  await page.locator(".commit .primary").click();
  await saved(page);
  want.layers[0][15].tap = "Y";
  await same(want);
  // The cable comes out. What is changed meanwhile waits, then it goes on.
  await board(() => window.board.unplug());
  await state("未接続");
  await status(page, "Omnis との接続が切れました");
  await key(page, 16).click();
  await press(page, "z");
  await legendIs(page, 16, "Z");
  await page.locator(".device").click();
  await page.locator(".joining").getByText("接続が切れています").waitFor();
  await same(want);
  await board(() => {
    window.board.info.right = false;
    window.board.plug();
  });
  await state("接続中");
  // The right hand is out of reach: no level is made up for it
  await page.locator(".device .levels > span", { hasText: "R—" }).waitFor();
  await pending(page, 1);
  await page.locator(".commit .primary").click();
  await saved(page);
  want.layers[0][16].tap = "Z";
  await same(want);
  // Next visit it is found without asking
  await board(() => sessionStorage.setItem("permitted", "yes"));
  await page.reload();
  await page.locator(".device").filter({ hasText: "接続中" }).filter({ hasNotText: "デモ" }).waitFor();
  await page.locator(".device").click();
  await more(page);
  await button(page, "Omnis との接続を解除").click();
  await page.locator(".joining").getByText("いまはデモです").waitFor();
}

// Changes that only fit together, macros that share their places with those on
// the keyboard, and a cable or an answer lost in the middle of a macro
export async function sharedPlaces(page, core) {
  const board = (f, arg) => page.evaluate(f, arg);
  const real = () => page.locator(".device").filter({ hasText: "接続中" }).filter({ hasNotText: "デモ" }).waitFor();
  const write = () => page.locator(".commit .primary").click();
  const put = (s) => {
    const { keymap, macros } = core.compile(s);
    return board(
      ({ keymap, macros, matrix }) => {
        keymap.forEach((row, l) => row.forEach((code, id) => (window.board.keymap[l][matrix[id][0]][matrix[id][1]] = code)));
        window.board.macros.fill(0).set(macros);
      },
      { keymap, macros: [...macros], matrix: core.matrix },
    );
  };
  const playing = (s, id, slot, ...steps) => {
    s.layers[0][id].tap = core.macroAction(slot);
    s.macros[slot] = { steps: steps.map((press) => ({ press })) };
    return s;
  };

  // The macro bar gets steps in the demo. On the keyboard all 16 places are
  // taken: it says so, writes nothing and stays in the demo's place.
  await key(page, 39).click();
  await press(page, "a");
  await button(page, "＋ 連続手順").click();
  await press(page, "b");
  await saved(page);
  const full = core.defaults();
  for (let i = 0; i < 16; i++) playing(full, i < 13 ? i : i + 4, i, "Z");
  await put(full);
  await page.locator(".device").click();
  await joinBoard(page);
  await status(page, "連続手順が 16 個すべて使われているため");
  await holds(page, core, full);
  await page.getByRole("button", { name: "エラーを閉じる" }).click();
  await legendIs(page, 39, "手順1");

  // With only Q's there, both stay
  const want = playing(core.defaults(), 0, 0, "Z");
  await put(want);
  await joinBoard(page);
  await real();
  await pending(page, 2);
  await holds(page, core, want);
  playing(want, 39, 1, "A", "B");
  await write();
  await saved(page);
  await holds(page, core, want);
  await legendIs(page, 0, "手順1");
  await legendIs(page, 39, "手順2");

  // F and J trade places, although together they are a combo
  [want.layers[0][13].tap, want.layers[0][16].tap] = ["J", "F"];
  await upload(page, core.settingsFile(want));
  await pending(page, 2);
  await write();
  await saved(page);
  await holds(page, core, want);

  // No more answers after the first piece of a macro whose 28th byte is
  // inside a wait. Sent again, it is whole.
  want.macros[1] = {
    steps: [...[..."ABCDE"].map((k) => ({ press: `Primary+${k}` })), { press: "F" }, { wait: 100 }, { press: "H" }, { wait: 50 }],
  };
  await upload(page, core.settingsFile(want));
  const lose = () =>
    board(() => {
      let pieces = 0;
      window.board.fault = (r) => (r[0] === 0x0f && pieces++ > 0 ? "lost" : undefined);
    });
  await lose();
  await write();
  await status(page, "時間切れ");
  await pending(page, 1);
  await board(() => (window.board.fault = null));
  await write();
  await saved(page);
  await holds(page, core, want);
  // And with the cable out in between, the keyboard is still found again
  want.macros[1].steps.reverse();
  await upload(page, core.settingsFile(want));
  await lose();
  await write();
  await status(page, "時間切れ");
  await board(() => {
    window.board.unplug();
    window.board.fault = null;
    window.board.plug();
  });
  await real();
  await page.locator(".commit .primary").waitFor();
  await write();
  await saved(page);
  await holds(page, core, want);
}

// The demo gives way to `window.board`, which holds `s`
export const real = (page) => page.locator(".device").filter({ hasText: "接続中" }).filter({ hasNotText: "デモ" }).waitFor();
async function joinWith(page, s) {
  await page.evaluate((x) => window.board.load(x), s);
  await page.locator(".device").click();
  await joinBoard(page);
  await real(page);
  await saved(page);
}
export const write = (page) => page.locator(".commit .primary").click();
export const like = (s, f) => {
  const next = structuredClone(s);
  f(next);
  return next;
};
// F becomes X, which takes F + J off the keyboard for a moment
export const forX = (core) => like(core.defaults(), (s) => (s.layers[0][13].tap = "X"));

// PR #24 review, round 3, Major 1: W + E, made while the cable was out, stays
// open; the keyboard comes back with S + D in the same place, so W + E gets
// another number. The one on screen is the one that is changed and deleted.
export async function comboRenumbered(page, core) {
  await joinWith(page, core.defaults());
  await page.evaluate(() => window.board.unplug());
  await status(page, "Omnis との接続が切れました");
  await key(page, 1).click();
  await key(page, 2).click({ modifiers: ["Shift"] });
  await list(page);
  await palette(page, "Esc").click();
  const theirs = like(core.defaults(), (s) => (s.combos[1] = { layer: 0, keys: [11, 12], out: "Tab" }));
  await page.evaluate((s) => {
    window.board.load(s);
    window.board.plug();
  }, theirs);
  await real(page);
  await pending(page, 1);
  await write(page);
  await saved(page);
  const both = (out) => like(theirs, (s) => (s.combos[2] = { layer: 0, keys: [1, 2], out }));
  await holds(page, core, both("Esc"));
  await page.getByLabel("W ＋ E を同時に押す").waitFor();
  await list(page);
  await palette(page, "Backspace").click();
  await saved(page);
  await holds(page, core, both("Bksp"));
  await button(page, "この同時押しを消す").click();
  await saved(page);
  await holds(page, core, theirs);
}

// Major 2: the page is loaded again while a report is on its way, before the
// write has timed out. What the write took along comes back with the next one.
export async function reloadedMidWrite(page, core) {
  const cutOff = async (want, op, after, out = false) => {
    await upload(page, core.settingsFile(want));
    await page.locator(".commit .primary").waitFor();
    await page.evaluate(
      ({ op, after, out }) => {
        let seen = 0;
        sessionStorage.setItem("permitted", "yes");
        if (out) sessionStorage.setItem("unplugged", "yes");
        window.board.fault = (r) => {
          if (r[0] !== op || seen++ < after) return;
          sessionStorage.setItem("shown", document.querySelector(".commit").textContent);
          location.reload();
          return "lost";
        };
      },
      { op, after, out },
    );
    const again = page.waitForEvent("load");
    await write(page);
    await again;
    assert.match(await page.evaluate(() => sessionStorage.getItem("shown")), /反映しています/);
    if (out) return;
    // Found again without asking, as the cut left it
    await real(page);
    await page.locator(".commit .primary").waitFor();
    return page.evaluate(() => ({ combo: window.board.combos[0], macros: [...window.board.macros] }));
  };
  const want = forX(core);
  await joinWith(page, core.defaults());
  assert.deepEqual((await cutOff(want, 0x05, 0)).combo, [0, 0, 0, 0, 0]);
  await write(page);
  await saved(page);
  await holds(page, core, want);

  // 34 bytes of steps in front of another macro, cut after the first 26
  const other = like(want, (s) => {
    s.macros[1] = { steps: [{ press: "X" }] };
    s.layers[0][31].tap = core.macroAction(1);
  });
  await upload(page, core.settingsFile(other));
  await write(page);
  await saved(page);
  const long = like(other, (s) => {
    s.macros[0] = { steps: [...[..."ABCDE"].map((k) => ({ press: `Primary+${k}` })), { press: "F" }, { press: "G" }, { wait: 100 }, { press: "H" }] };
    s.layers[0][39].tap = core.macroAction(0);
  });
  assert.equal((await cutOff(long, 0x0f, 1)).macros.slice(26).some(Boolean), false);
  await write(page);
  await saved(page);
  await holds(page, core, long);

  // F back again, with the cable out as well: it waits for the keyboard, not
  // for the demo's, which has never lost F + J
  const back = like(long, (s) => (s.layers[0][13].tap = "F"));
  await cutOff(back, 0x05, 0, true);
  await page.locator(".device").filter({ hasText: "未接続" }).waitFor();
  await status(page, "左手をつなぎ直すと、続きから使えます");
  await legendIs(page, 13, "F");
  await page.evaluate(() => window.board.plug());
  await real(page);
  await pending(page, 2);
  await write(page);
  await saved(page);
  await holds(page, core, back);
}

// Major 3: a write timed out, and all is taken back. That is done only when
// the keyboard has it, and can be tried again until then.
export async function discardAfterTimeout(page, core) {
  const back = async () => {
    await page.locator(".commit summary").click();
    await page.locator(".commit .revert").click();
  };
  await joinWith(page, core.defaults());
  await upload(page, core.settingsFile(forX(core)));
  await page.evaluate(() => (window.board.fault = (r) => (r[0] === 0x05 ? "lost" : undefined)));
  await write(page);
  await status(page, "時間切れ");
  assert.deepEqual(await page.evaluate(() => window.board.combos[0]), [0, 0, 0, 0, 0]);
  // Not a word from the keyboard: nothing is claimed
  await page.evaluate(() => (window.board.fault = () => "lost"));
  await back();
  await page.locator(".commit").getByText("反映しています").waitFor();
  await status(page, "時間切れ");
  await pending(page, 1);
  await legendIs(page, 13, "F");
  assert.equal(await page.locator(".commit").getByText("反映済み").count(), 0);
  await page.evaluate(() => (window.board.fault = null));
  await back();
  await saved(page);
  await holds(page, core, core.defaults());
}

// Steps of the macro bar after an undo, and as many as there can be
export async function macroSteps(page) {
  const steps = async () => JSON.parse(await download(page)).macros?.[0]?.steps ?? null;
  const again = async () => {
    await page.reload();
    await page.locator('.board-area[data-loading="false"]').waitFor();
  };
  const fresh = async () => {
    await key(page, 39).click();
    await press(page, "a");
    await button(page, "＋ 連続手順").click();
  };
  const pressed = (...keys) => keys.map((press) => ({ press }));
  await fresh();
  await press(page, "b");
  await press(page, "b");
  await page.getByRole("button", { name: "取り消す" }).click();
  await page.locator('.record[aria-pressed="false"]').click();
  await press(page, "c");
  await press(page, "d");
  assert.deepEqual(await steps(), pressed("A", "B", "C", "D"));
  // Undone past the first step: the next stroke is the first one
  for (let i = 0; i < 5; i++) await page.getByRole("button", { name: "取り消す" }).click();
  await legendIs(page, 39, "Macro");
  await again();
  assert.equal(await steps(), null);
  assert.equal(await page.locator(".cap").count(), 40);

  await fresh();
  for (let i = 0; i < 11; i++) await press(page, "b");
  const twelve = pressed("A", ...Array(11).fill("B"));
  assert.deepEqual(await steps(), twelve);
  for (const name of ["＋ 待ち時間", "＋ 次のキー"]) {
    assert.equal(await button(page, name).isDisabled(), true, name);
    assert.equal(await button(page, name).getAttribute("title"), "1 つの手順は 12 個までです。");
  }
  // One more stroke says why it is not added
  await press(page, "c");
  await status(page, "1 つの手順は 12 個までです。");
  await again();
  assert.deepEqual(await steps(), twelve);
}

// The only way into a layer is for the next key only, and it moves
export async function onceOpener(page, core) {
  const want = core.defaults();
  want.layers[0][0].tap = "Once:Numbers";
  want.layers[0][34].hold = "None";
  await importSettings(page, core, want);
  await page.locator(".commit .primary").click();
  await saved(page);
  await page.locator(".notice").filter({ hasText: "設定を読み込みました" }).waitFor({ state: "detached" });
  await key(page, 0).click();
  await press(page, "m");
  await page.locator(".guard").waitFor();
  await button(page, "別のキーに移してから変更する").click();
  await key(page, 1).click();
  await status(page, "Numbers を開くキーを「W」に移しました。長押しすると、次の 1 打だけ開きます。");
  want.layers[0][0].tap = "M";
  want.layers[0][1].hold = "Once:Numbers";
  assert.equal(await download(page), core.settingsFile(want));
  assert.deepEqual(core.lostLayers(core.defaults(), want), []);
  // It does open it
  await page.locator(".test").click();
  await page.keyboard.down("KeyW");
  await page.locator('.tabs [aria-pressed="true"]').filter({ hasText: "Numbers" }).waitFor();
  await page.keyboard.up("KeyW");
  await press(page, "KeyQ");
  await page.locator(".log li:first-child .sent").filter({ hasText: "1" }).waitFor();
}

// One pass over all seven areas, starting from the keys on the drawing. The
// expected settings are built apart from the clicks; then the downloaded
// file, undo and redo to both ends, the desktop app and an import have to
// agree with them.
export async function edit(page, core, desktop) {
  const want = core.defaults();
  const base = want.layers[0];

  // A shortcut, pressed once
  await key(page, 1).click();
  await press(page, "Meta+Shift+Digit4");
  await legendIs(page, 1, "⌘⇧4");
  base[1].tap = "Primary+Shift+4";
  // A modifier from the screen, the rest from the list
  await key(page, 0).click();
  await page.locator(".mods button").nth(1).click();
  await list(page);
  await palette(page, "←").click();
  await legendIs(page, 0, "⌥←");
  base[0].tap = "Alt+←";
  // Typing chooses keys while nothing is being recorded
  await press(page, "Escape");
  await press(page, "a");
  await selected(page, 10);
  await button(page, "＋ 長押し").click();
  await press(page, "Shift");
  await page.locator('.record[aria-pressed="false"]').filter({ hasText: "Shift" }).waitFor();
  base[10].hold = "Shift";
  await button(page, "強め").click();
  await slider(page, "長押しとみなすまでの時間").press("ArrowRight");
  want.feel.guard = "強め";
  want.feel.holdMs = 310;
  // A preset is a short press and a long one
  await key(page, 2).click();
  await page.locator(".presets summary").click();
  await page.locator(".presets button", { hasText: "コピーと貼り付け" }).click();
  base[2] = { tap: "Primary+C", hold: "Primary+V" };

  // Several strokes from the macro bar
  await key(page, 39).click();
  await press(page, "Meta+KeyC");
  await button(page, "＋ 連続手順").click();
  await press(page, "Enter");
  await button(page, "＋ 待ち時間").click();
  await legendIs(page, 39, "手順1");
  base[39].tap = "Macro:1";
  want.macros[0] = { steps: [{ press: "Primary+C" }, { press: "Enter" }, { wait: 100 }] };

  // Two keys at the same time, chosen on the drawing
  await stepBack(page);
  await key(page, 11).click();
  await key(page, 12).click({ modifiers: ["Shift"] });
  await list(page);
  await palette(page, "Esc").click();
  await joined(page, 11, 12).filter({ hasText: "Esc" }).waitFor();
  want.combos[1] = { layer: 0, keys: [11, 12], out: "Esc" };
  await slider(page, "同時とみなす時間の差").press("ArrowRight");
  want.feel.comboMs = 50;

  // For the next stroke only
  await key(page, 33).click();
  await more(page);
  await page.getByRole("group", { name: "次の 1 打だけに効かせる" }).getByText("⇧").click();
  await legendIs(page, 33, "次⇧");
  base[33].tap = "Once:Shift";
  // One word in capitals
  await key(page, 29).click();
  await more(page);
  await button(page, "次の 1 語だけ大文字").click();
  await legendIs(page, 29, "Aa");
  base[29].tap = "CapsWord";
  // Twice on the voice bar
  await key(page, 32).click();
  await more(page);
  await page.locator(".way .use-head button", { hasText: "2 回押し" }).click();
  await press(page, "m");
  await page.locator(".way .record").filter({ hasText: "M" }).waitFor();
  base[32].double = "M";
  // Another key while Shift is held
  await stepBack(page);
  await layer(page, 3).click();
  await key(page, 22).click();
  await more(page);
  await button(page, "＋ ⇧ と一緒のとき").click();
  await press(page, "Delete");
  await page.locator(".rule").waitFor();
  want.swaps[0] = { mod: "Shift", key: "Bksp", out: "Del" };

  // Both layer keys together, and the last way into a layer
  await press(page, "Escape");
  await page.locator(".start .toggle").click();
  want.tri = true;
  await layer(page, 0).click();
  await key(page, 34).click();
  await page.locator(".use-head button", { hasText: "長押し" }).first().click();
  await press(page, "m");
  await page.locator(".guard").waitFor();
  await button(page, "変更しない").click();
  assert.equal(await page.locator(".guard").count(), 0);
  assert.equal(await key(page, 34).textContent(), "Num");
  await page.locator(".record").click();
  await press(page, "m");
  await button(page, "別のキーに移してから変更する").click();
  // Marked as taken, but it says why when pressed
  assert.equal(await key(page, 32).getAttribute("aria-disabled"), "true");
  await key(page, 32).click({ force: true });
  await status(page, "長押しの割り当てがあります");
  await key(page, 35).click();
  await status(page, "Numbers を開くキーを");
  want.layers = core.moveOpener(want, 1, 34, 35).layers;
  want.layers[0][34].hold = "M";
  await layer(page, 1).click();
  await page.locator(".when").filter({ hasText: "Cmd を押している間" }).waitFor();

  // Drum and ball
  await page.locator(".accessories button").first().click();
  await slider(page, "滑る長さ").press("End");
  await page.getByRole("switch", { name: "回す向きを反対にする" }).click();
  want.drum.glideMs = 1600;
  want.drum.reverse = true;
  const wheel = page.locator(".wheel .segments");
  for (const [i, label] of ["音量", "縦", "横"].entries()) await wheel.nth(i).getByText(label).click();
  want.dial = { normal: "音量", shift: "縦スクロール", nav: "横スクロール" };
  await page.getByRole("group", { name: "調整するもの" }).getByText("右ボール").click();
  await slider(page, "ポインタの速さ").press("ArrowRight");
  await slider(page, "向きの微調整").press("End");
  await slider(page, "スクロールの速さ").press("End");
  await page.getByRole("switch", { name: "上下を反対にする" }).click();
  // An eighth of a turn. The sensor sits a quarter turn round in the case, so
  // straight ahead for the thumb is swapped axes for the sensor.
  assert.deepEqual([want.pointer.cos, want.pointer.sin, want.pointer.swap], [10000, 0, true]);
  want.pointer = { ...want.pointer, gain: 1050, cos: 7071, sin: 7071 };
  want.scroll = { step: 16, invert_x: false, invert_y: true };
  await more(page);
  await page.getByRole("switch", { name: "縦と横を入れ替える" }).click();
  await slider(page, "自動クリックが有効な時間").press("ArrowLeft");
  Object.assign(want.pointer, { swap: false, invert_x: true, invert_y: false });
  want.pointer.autoClickMs = 450;

  // The keyboard as a whole
  await page.locator(".device").click();
  await button(page, "Windows").click();
  await button(page, "アルカリ").click();
  await page.getByLabel("操作しないとスリープ").selectOption({ label: "15 分" });
  want.mode = "Windows";
  want.power = { battery: "アルカリ", sleepMin: 15 };
  await page.locator(".device .mode").filter({ hasText: "Windows" }).waitFor();
  await saved(page);

  const text = await download(page);
  assert.equal(text, core.settingsFile(want));
  const read = desktop.readSettingsFile(text);
  assert.deepEqual(read, { ok: true, settings: want });
  const hud = desktop.applied({ name: "omnis.json", importedAt: 1, settings: read.settings });
  assert.deepEqual(hud.settings, want);
  assert.equal(hud.changes, core.diff(core.defaults(), want).length);

  // Back to the start one step at a time, and forward again
  const steps = async (name) => {
    const b = page.getByRole("button", { name });
    let n = 0;
    for (; (await b.getAttribute("aria-disabled")) !== "true"; n++) await b.click();
    await saved(page);
    return n;
  };
  const back = await steps("取り消す");
  assert.ok(back > 25, `${back} steps to undo`);
  assert.equal(await download(page), core.settingsFile(core.defaults()));
  assert.equal(await steps("やり直す"), back);
  assert.equal(await download(page), text);

  // A file changes many things at once: it waits to be applied
  await upload(page, core.settingsFile(core.defaults()));
  await status(page, "設定を読み込みました");
  await pending(page, hud.changes);
  await page.locator(".commit summary").click();
  assert.equal(await page.locator(".commit .popover button").count(), hud.changes + 1);
  await page.getByText("すべて元に戻す").click();
  assert.equal(await download(page), text);
  await upload(page, core.settingsFile(core.defaults()));
  await page.locator(".commit .primary").click();
  await saved(page);
  await upload(page, '{"version":99}');
  await status(page, "設定を読み込めません");
  assert.equal(await download(page), core.settingsFile(core.defaults()));
}

export async function tabConflict(page) {
  await batch(page);
  await key(page, 13).click();
  await press(page, "x");
  await pending(page, 1);
  const second = await page.context().newPage();
  await second.goto(page.url());
  await pending(second, 1);
  assert.doesNotMatch(await page.locator(".notice").textContent(), /別のタブ/);
  await key(second, 13).click();
  await press(second, "y");
  await status(page, "別のタブで設定が変わりました");
  await status(page, "このタブの未反映の変更は消えます");
  await upload(page, '{"version":99}');
  await status(page, "「version」が不正です");
  await page.getByRole("button", { name: "エラーを閉じる" }).click();
  await status(page, "このタブの未反映の変更は消えます");
  assert.equal(await key(page, 13).textContent(), "X");
  await page.reload();
  await page.locator(".cap").first().waitFor();
  assert.equal(await key(page, 13).textContent(), "Y");
  await second.close();
}

export async function fileErrors(page, core) {
  await page.clock.install();
  await page.evaluate(() => localStorage.setItem("omnis-studio:draft", "{"));
  await page.reload();
  await status(page, "保存した変更を破棄しました");
  await page.clock.fastForward(5000);
  await status(page, "JSON として読み取れません");
  const settings = core.defaults();
  settings.pointer.gain = 0;
  await upload(page, JSON.stringify(settings));
  await status(page, "pointer.gain");
  await page.clock.fastForward(5000);
  await status(page, "pointer.gain");
  await upload(page, core.settingsFile(core.defaults()));
  await status(page, "設定を読み込みました");
}

// A file saved before the macro bar existed, and a draft kept by an older visit
export async function oldFiles(page, core) {
  const { version: _, mode, layers, dial } = core.defaults();
  // The trackball as it came then: turned by 35°, seen another way round
  const pointer = { cos: 8192, sin: 5736, gain: 1000, swap: false, invert_x: false, invert_y: false, autoClickMs: 500 };
  const old = { version: 1, mode, layers: layers.map((l) => l.slice(0, 39)), dial, pointer };
  old.layers[0][12] = { tap: "Esc", hold: "Shift" };
  await upload(page, JSON.stringify(old));
  await pending(page, 1);
  await legendIs(page, 12, "Esc");
  const expected = core.defaults();
  expected.layers[0][12] = { tap: "Esc", hold: "Shift" };
  assert.equal(await download(page), core.settingsFile(expected));
  const origin = structuredClone(old);
  origin.layers[0][12] = { tap: "D", hold: "None" };
  await page.evaluate((draft) => {
    localStorage.clear();
    localStorage.setItem("omnis-studio:draft", draft);
  }, JSON.stringify({ format: 1, savedAt: "2026-12-26T10:00:00.000Z", origin, draft: old }));
  await page.reload();
  await pending(page, 1);
  await legendIs(page, 12, "Esc");
  await page.locator(".commit .primary").click();
  await saved(page);
}

export async function shortcuts(page) {
  await batch(page);
  await key(page, 13).click();
  await list(page);
  await page.getByRole("switch", { name: "割り当てたら次のキーへ" }).click();
  await page.locator(".record").click();
  await press(page, "x");
  await press(page, "y");
  await selected(page, 15);
  for (const [undo, redo] of [["Meta+z", "Meta+Shift+z"], ["Control+z", "Control+Shift+z"], ["Control+z", "Control+y"]]) {
    await press(page, undo);
    await selected(page, 14);
    assert.equal(await key(page, 14).textContent(), "G");
    await pending(page, 1);
    await press(page, redo);
    await selected(page, 15);
    assert.equal(await key(page, 14).textContent(), "Y");
    await pending(page, 2);
  }
  await press(page, "Meta+s");
  await saved(page);
  await page.locator(".record").click();
  await press(page, "v");
  await pending(page, 1);
  await press(page, "Escape");
  await press(page, "Control+s");
  await saved(page);
  assert.equal(await key(page, 15).textContent(), "V");
  // Saving can be assigned like any other shortcut. Undo stays an undo.
  await page.locator(".record").click();
  await press(page, "Meta+s");
  await legendIs(page, 16, "⌘S");
  await page.locator('.record[aria-pressed="true"]').waitFor();
  await press(page, "Meta+z");
  await legendIs(page, 16, "J");
}

export async function liveRules(page, core) {
  const settings = core.defaults();
  settings.layers[0][1].tap = "Tab";
  settings.dial.normal = "音量";
  await upload(page, core.settingsFile(settings));
  await pending(page, 2);
  // While a file waits, so do the changes made after it
  await key(page, 13).click();
  await press(page, "x");
  await pending(page, 3);
  await page.locator(".commit .primary").click();
  await saved(page);
  await page.locator(".record").click();
  await press(page, "Shift");
  await legendIs(page, 13, "⇧");
  await saved(page);
  assert.equal(await page.locator(".commit .primary").count(), 0);
  // Asked to wait, they wait, and each one leads back to its place
  await page.locator(".device").click();
  await more(page);
  await page.getByRole("switch", { name: "変更をすぐに反映する" }).click();
  await button(page, "アルカリ").click();
  await key(page, 22).click();
  await press(page, "q");
  await pending(page, 2);
  await page.locator(".accessories button").first().click();
  await page.locator(".commit summary").click();
  await page.locator(".commit .popover button", { hasText: "Q" }).click();
  await selected(page, 22);
  await page.locator(".commit .primary").click();
  await saved(page);
}

// The tester plays the settings on screen and writes nothing
export async function tester(page, core) {
  const log = (n) => page.locator(".log li").nth(n);
  const kind = (k) => page.locator(`.log li:first-child[data-kind=${k}]`).waitFor();
  await page.locator(".test").click();
  await press(page, "KeyQ");
  await kind("tap");
  assert.match(await log(0).textContent(), /Q.*押した/);
  await together(page, "KeyF", "KeyJ");
  await kind("combo");
  assert.equal(await page.locator(".hud .key.is-down").count(), 2);
  assert.equal(await page.locator('.cap[aria-pressed="true"]').count(), 2);
  await page.keyboard.up("KeyF");
  await page.keyboard.up("KeyJ");
  // Held long enough, Space opens Numbers on the drawing and in the preview
  await page.keyboard.down("Space");
  await page.locator('.tabs [aria-pressed="true"]').filter({ hasText: "Numbers" }).waitFor();
  assert.match(await page.locator('.hud-tabs [data-now="true"]').textContent(), /02 Numbers/);
  await press(page, "KeyQ");
  await page.locator(".log li:first-child .sent").filter({ hasText: "1" }).waitFor();
  await page.keyboard.up("Space");
  await page.locator('.tabs [aria-pressed="true"]').filter({ hasText: "Base" }).waitFor();
  // Let go while Ctrl is down, it is let go of all the same
  await page.keyboard.down("Space");
  await page.locator('.tabs [aria-pressed="true"]').filter({ hasText: "Numbers" }).waitFor();
  await page.keyboard.down("Control");
  await page.keyboard.up("Space");
  await page.keyboard.up("Control");
  await page.locator('.tabs [aria-pressed="true"]').filter({ hasText: "Base" }).waitFor();
  assert.equal(await page.locator(".hud .key.is-down").count(), 0);
  await press(page, "KeyQ");
  await page.locator(".log li:first-child .sent").filter({ hasText: "Q" }).waitFor();
  // From the screen, without a keyboard
  await page.getByRole("button", { name: "Mic を長押し" }).click();
  await kind("hold");
  await key(page, 5).click();
  await page.locator(".log li:first-child").filter({ hasText: "Y" }).waitFor();
  await page.getByRole("switch", { name: "デスクトップの早見表を重ねて表示" }).click();
  assert.equal(await page.locator(".hud").count(), 0);
  await press(page, "Escape");
  await page.locator(".start").waitFor();
  assert.equal(await download(page), core.settingsFile(core.defaults()));
}

// The pads answer the mouse the way the settings say
export async function pads(page) {
  const at = async () => Number((await page.locator('.drum-pad [data-now="true"]').textContent()).trim());
  await page.locator(".accessories button").first().click();
  await page.locator(".drum-pad").hover();
  await page.mouse.wheel(0, 120);
  await page.waitForFunction(() => document.querySelector('.drum-pad [data-now="true"]').textContent.trim() === "001");
  await page.waitForTimeout(400);
  await button(page, "弾いてみる").click();
  await page.getByText("慣性で回っています").waitFor();
  await page.getByText("ここでホイールを回すと試せます").waitFor();
  const coasted = await at();
  assert.ok(coasted > 20, `coasted to ${coasted}`);
  await page.getByRole("switch", { name: "弾くと慣性で回り続ける" }).click();
  await page.waitForTimeout(100);
  await button(page, "弾いてみる").click();
  await page.waitForTimeout(500);
  assert.equal(await at(), coasted + 6, "without inertia only what was turned");
  await page.locator(".accessories button").last().click();
  const pad = page.locator(".ball-pad");
  await pad.scrollIntoViewIfNeeded();
  const box = await pad.boundingBox();
  const dot = () => pad.locator("i").evaluate((el) => parseFloat(el.style.left) / 100);
  const sweep = async () => {
    await page.mouse.move(box.x + 60, box.y - 20);
    await page.mouse.move(box.x + 60, box.y + 60);
    const from = await dot();
    for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + 60 + i * 5, box.y + 60);
    return ((await dot()) - from) * box.width;
  };
  const once = await sweep();
  assert.ok(Math.abs(once - 50) < 4, `the pointer keeps up with the mouse: ${once}`);
  await slider(page, "ポインタの速さ").press("End");
  await page.locator(".inspector").evaluate((el) => (el.scrollTop = 0));
  const fast = await sweep();
  assert.ok(Math.abs(fast - 150) < 8, `three times as far: ${fast}`);
}

// Where the keyboard is connected, and its battery
export async function connections(page) {
  await page.locator(".device").click();
  const row = (n) => page.locator(".profiles li").nth(n);
  await row(1).locator("button").first().click();
  await row(1).filter({ hasText: "接続中" }).waitFor();
  await row(0).filter({ hasText: "登録済み" }).waitFor();
  await row(2).locator("button").first().click();
  await row(2).filter({ hasText: "「Omnis」を選択" }).waitFor();
  await row(2).filter({ hasText: "iPad" }).filter({ hasText: "接続中" }).waitFor();
  await row(2).locator(".bare").click();
  await row(2).filter({ hasText: "未登録" }).waitFor();
  assert.equal(await page.locator(".links [data-on=true]").textContent(), "接続先の切り替え");
  const level = () => page.locator(".cells b").first().textContent();
  const before = await level();
  await button(page, "アルカリ").click();
  await saved(page);
  assert.notEqual(await level(), before, "the same voltage means another level for another cell");
}

export async function firmware(page) {
  const fw = page.locator(".firmware");
  const step = (n) => page.waitForFunction((n) => +document.querySelector(".firmware ol")?.dataset.step === n, n);
  const choose = (label) => fw.locator("select").selectOption({ label });
  const start = () => fw.locator(".primary").click();
  const alert = (text) => fw.getByRole("alert").filter({ hasText: text }).waitFor();
  if (!(await fw.count())) await page.locator(".device").click();
  assert.equal(await fw.locator("ol li").count(), 5);
  assert.ok((await fw.locator(".notes li").count()) > 0, "says what changes before it starts");
  await fw.locator(".sim > summary").click();
  for (const [fault, message] of [
    ["充電専用のケーブル", "充電専用"],
    ["電池残量が不足", "電池"],
    ["センサーの停止待ち", "センサー"],
  ]) {
    await choose(fault);
    await alert(message);
    assert.equal(await fw.locator(".primary").count(), 0);
  }
  await choose("右手との通信が途切れる");
  const before = await fw.locator(".versions").textContent();
  const place = () => fw.locator('.places [data-now="true"]').innerText();
  await start();
  await step(1);
  // Nothing else can be touched while it runs
  await page.locator(".cap:disabled").first().waitFor();
  assert.equal(await page.locator(".tabs button:enabled").count(), 0);
  await step(3);
  await alert("右手への転送");
  assert.equal(await fw.locator(".versions").textContent(), before);
  assert.match(await place(), /A 面[^]*v0\.9\.0[^]*使用中/);
  await choose("書き込みの検証に失敗");
  await start();
  await alert("検証");
  assert.match(await place(), /A 面[^]*v0\.9\.0/);
  await choose("手動で復旧");
  await start();
  await fw.getByText("つなぎ直して続ける").click();
  await step(1);
  await fw.getByText("更新を中止する").click();
  await alert("更新をやめました");
  await choose("正常");
  // In fast mode the intermediate steps can pass between locator retries.
  const history = await fw.locator("ol").evaluateHandle((list) => {
    const seen = [];
    const observer = new MutationObserver(() => {
      const at = +list.dataset.step;
      if (at !== seen.at(-1)) seen.push(at);
      if (at === 5) observer.disconnect();
    });
    observer.observe(list, { attributes: true, attributeFilter: ["data-step"] });
    return seen;
  });
  await start();
  await step(5);
  assert.deepEqual((await history.jsonValue()).filter((n) => n), [1, 2, 3, 5]);
  assert.equal(await fw.locator("h3").textContent(), "左右とも最新です");
  assert.match(await place(), /B 面[^]*v0\.9\.1[^]*使用中/);
  assert.equal(await page.locator(".device .version em").count(), 0);
  await fw.getByText("設定は、更新前に読み出して書き戻しました").waitFor();
  await fw.getByText("更新前の状態に戻す").click();
  await step(0);
  assert.equal(await fw.locator(".versions").textContent(), before);
  // Unplugged, the version is not taken for the latest
  await more(page);
  await button(page, "デモ機の接続を解除").click();
  await fw.locator("h3").filter({ hasText: "左手を USB でつないでください" }).waitFor();
  await fw.getByText("デモ機を接続").click();
  await start();
  await step(5);
  await page.locator(".identity .bare").click();
  await page.locator(".start").waitFor();
}

const marked = (page) => page.locator(".cap.marked").evaluateAll((all) => all.map((el) => +el.dataset.key).sort((a, b) => a - b));
export const middle = (locator) =>
  locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, width: r.width, height: r.height };
  });
// What a row of the list says, key by key
export const row = (page, n) => page.locator(".combos > li").nth(n);
const caps = (locator) => locator.locator(".pair kbd").allInnerTexts();
// Chosen by what it is for
export const preset = async (scope, text) => {
  const presets = scope.locator("details.presets");
  if (!(await presets.evaluate((el) => el.open))) await presets.locator("summary").click();
  await presets.locator("button", { hasText: text }).click();
};
export const kept = async (page) => JSON.parse(await download(page));
const combosOf = async (page) => (await kept(page)).combos ?? [];

// Combos: seen on the drawing without choosing anything, listed in one place
// with names that tell the keys apart, and made in two steps.
export async function combos(page, core) {
  const open = page.locator(".combos-open");
  assert.match(await open.innerText(), /^同時押し\s*1$/);
  await importSettings(page, core, withCombos(core, four));
  await page.locator(".commit .primary").click();
  await saved(page);
  assert.match(await open.innerText(), /^同時押し\s*4$/);

  // On the drawing, with nothing chosen
  await page.locator(".start").waitFor();
  for (const mode of ["立体", "2D"]) {
    await view(page, mode);
    assert.equal(await page.locator(".bridge").count(), 4);
    for (const [i, [, a, b]] of four.entries()) {
      const [name, one, two] = [await middle(joined(page, a, b)), await middle(key(page, a)), await middle(key(page, b))];
      assert.equal(await joined(page, a, b).innerText(), ["Tab", "Esc", "かな", "入力切替"][i]);
      const off = Math.hypot(name.x - (one.x + two.x) / 2, name.y - (one.y + two.y) / 2);
      if (i < 3) assert.ok(off < one.width, `${mode}: the name is between its keys, ${off.toFixed(0)} px from the middle`);
      else assert.ok(name.x > one.x + one.width && name.x < two.x - two.width, `${mode}: between the hands`);
    }
    // A line of its own from F to J, over no other key's name
    const crossed = await page.locator(".bridge.far path").evaluateAll((paths) => {
      const legends = [...document.querySelectorAll(".legend b")].map((el) => {
        const r = document.createRange();
        r.selectNodeContents(el);
        return [el.textContent, r.getBoundingClientRect()];
      });
      return paths.flatMap((p) => {
        const m = p.getScreenCTM();
        return Array.from({ length: 200 }, (_, i) => p.getPointAtLength((p.getTotalLength() * i) / 199).matrixTransform(m)).flatMap((q) =>
          legends.filter(([, r]) => q.x > r.left && q.x < r.right && q.y > r.top + r.height * 0.2 && q.y < r.bottom - r.height * 0.2).map(([text]) => text),
        );
      });
    });
    assert.deepEqual(crossed, [], `${mode}: the line crosses no name`);
    // Pointed at, all of its keys light up at once
    await joined(page, 13, 16).hover();
    await page.waitForFunction(() => document.querySelectorAll(".cap.marked").length === 2);
    assert.deepEqual(await marked(page), [13, 16]);
    assert.equal(await page.locator(".bridge.on").count(), 1);
    await page.mouse.move(0, 0);
    await page.waitForFunction(() => !document.querySelector(".cap.marked"));
    // Pressed, it opens for editing
    await joined(page, 13, 16).click();
    await page.getByLabel("F ＋ J を同時に押す").waitFor();
    assert.equal(await page.locator('.cap[aria-pressed="true"]').count(), 2);
    await press(page, "Escape");
    await press(page, "Escape");
    await page.locator(".start").waitFor();
  }
  await view(page, "立体");

  // J types F as well: which F is which is said in the list and on the drawing
  await key(page, 16).click();
  await press(page, "f");
  // The keyboard knows the keys of a combo by what they type, so this waits
  await status(page, "同時押しに使うキーには、それぞれ別の割り当てが必要です");
  await page.locator(".inspector").getByText("左 F ＋ 右 F の同時押し").waitFor();
  await open.click();
  assert.deepEqual(await Promise.all([0, 1, 2, 3].map((n) => caps(row(page, n)))), [["A", "S"], ["Q", "W"], ["D", "左 F"], ["左 F", "右 F"]]);
  assert.match(await joined(page, 13, 16).getAttribute("aria-label"), /左 F ＋ 右 F/);
  await row(page, 3).hover();
  assert.deepEqual(await marked(page), [13, 16]);
  await page.mouse.move(0, 0);
  await row(page, 0).getByRole("button", { name: "A ＋ S の同時押しを編集" }).focus();
  assert.deepEqual(await marked(page), [10, 11]);
  await page.getByRole("button", { name: "取り消す" }).click();
  await legendIs(page, 16, "J");
  await saved(page);
  await press(page, "Escape");
  await open.click();
  assert.deepEqual(await caps(row(page, 3)), ["F", "J"]);

  // What one does, its layer and the whole of it, changed in its row
  await row(page, 1).locator(".out").click();
  await press(page, "Delete");
  await saved(page);
  assert.equal(await row(page, 1).locator(".out").innerText(), "Delete");
  await preset(row(page, 1), "英数入力にする");
  await joined(page, 0, 1).filter({ hasText: "英数" }).waitFor();
  await row(page, 0).getByLabel("A ＋ S が働くレイヤー").selectOption({ label: "Numbers" });
  await shows(page, "02 Numbers");
  await page.locator('.links [data-keys="10 11"]').waitFor();
  await layer(page, 0).click();
  assert.equal(await joined(page, 10, 11).count(), 0);
  // Pointing at it shows the layer it is on, for as long
  await row(page, 3).hover();
  await shows(page, "02 Numbers");
  await page.mouse.move(0, 0);
  await shows(page, "01 Base");
  await row(page, 1).getByRole("button", { name: /の同時押しを消す/ }).click();
  await page.waitForFunction(() => document.querySelectorAll(".combos > li").length === 3);
  await saved(page);
  assert.deepEqual((await combosOf(page)).filter(Boolean), [
    { layer: 1, keys: [10, 11], out: "Tab" },
    { layer: 0, keys: [0, 1], out: "Eisu" },
    { layer: 0, keys: [13, 16], out: "Lang" },
  ]);

  // A new one in two steps, by the mouse
  await button(page, "＋ 同時押しを追加").click();
  await guide(page, "同時に押すキーを図から 2〜3 個選んでください");
  await key(page, 17).click();
  await guide(page, "一緒に押すもう 1 つのキーを図から選んでください");
  await key(page, 18).click();
  await guide(page, "出すキーを押してください");
  await preset(page, "かな入力にする");
  await joined(page, 17, 18).filter({ hasText: "かな" }).waitFor();
  assert.equal(await page.locator(".guide").count(), 0);
  // Three keys pressed on the keyboard in use, and then the one to send
  await button(page, "一覧").click();
  await button(page, "＋ 同時押しを追加").click();
  for (const code of ["KeyX", "KeyC", "KeyV"]) await page.keyboard.down(code);
  await page.waitForFunction(() => document.querySelectorAll(".cap.marked").length === 3);
  for (const code of ["KeyX", "KeyC", "KeyV"]) await page.keyboard.up(code);
  await guide(page, "出すキーを押してください");
  assert.deepEqual(await caps(page.locator(".step").first()), ["X", "C", "V"]);
  await press(page, "Backspace");
  await joined(page, 21, 22, 23).filter({ hasText: "⌫" }).waitFor();
  // From a key: it is the first one already
  await key(page, 3).click();
  await button(page, "＋ 同時押し").click();
  await guide(page, "一緒に押すもう 1 つのキーを図から選んでください");
  assert.deepEqual(await caps(page.locator(".step").first()), ["R", "？"]);
  await key(page, 4).click();
  await press(page, "Home");
  await joined(page, 3, 4).filter({ hasText: "Home" }).waitFor();
  await saved(page);
  // Given up, nothing is left of it
  const before = await combosOf(page);
  await key(page, 8).click();
  await button(page, "＋ 同時押し").click();
  await page.locator(".guide button", { hasText: "やめる" }).click();
  await selected(page, 8);
  assert.equal(await page.locator(".guide").count(), 0);
  assert.deepEqual(await combosOf(page), before);
  assert.match(await open.innerText(), /^同時押し\s*6$/);

  // Written by hand with the same keys twice: the first one counts, and there
  // is none left that cannot be reached
  const twice = JSON.parse(core.settingsFile(withCombos(core, four)));
  twice.combos = [{ layer: 0, keys: [0, 1], out: "Esc" }, { layer: 0, keys: [1, 0], out: "Tab" }, { layer: 1, keys: [0, 1], out: "Del" }];
  await upload(page, JSON.stringify(twice));
  await status(page, "同じキーの同時押しが重なっていたため、あとの 1 件は除きました");
  assert.deepEqual((await combosOf(page)).filter(Boolean), [twice.combos[0], twice.combos[2]]);
}

// The layer on screen while a key is held, on the keyboard in use or on the
// drawing, and not while the same keys are typed for something else.
export async function heldLayers(page, core) {
  const base = () => shows(page, "01 Base");
  const want = core.defaults();
  want.tri = true;
  want.layers[0][0].tap = "Once:Symbols";
  want.combos[1] = { layer: 1, keys: [0, 1], out: "Esc" };
  await importSettings(page, core, want);
  await page.locator(".commit .primary").click();
  await saved(page);
  for (const mode of ["立体", "2D"]) {
    await view(page, mode);
    for (const [code, name, id, legend] of [["Space", "02 Numbers", 1, "2"], ["Enter", "03 Symbols", null], ["AltRight", "04 Nav", null]]) {
      await page.keyboard.down(code);
      await shows(page, name);
      if (id !== null) {
        assert.equal(await key(page, id).innerText(), legend);
        // The combos of that layer, and only those
        assert.deepEqual(await page.locator(".links [data-keys]").evaluateAll((all) => all.map((el) => el.dataset.keys)), ["0 1"]);
        // The key that is down is shown as such
        await page.locator('.cap.marked[data-key="34"]').waitFor();
      }
      await page.keyboard.up(code);
      await base();
      assert.equal(await key(page, 1).innerText(), "W");
    }
  }
  await view(page, "立体");
  // Both at once open Nav; back one by one
  await page.keyboard.down("Space");
  await page.keyboard.down("Enter");
  await shows(page, "04 Nav");
  await page.keyboard.up("Enter");
  await shows(page, "02 Numbers");
  await page.keyboard.up("Space");
  await base();
  // For the next key only
  await press(page, "Escape");
  await press(page, "q");
  await shows(page, "03 Symbols");
  await press(page, "r");
  await base();
  await press(page, "Escape");
  await press(page, "Escape");
  // Pressed for a moment it is the key itself, found on the drawing; held, it
  // chooses nothing. The button that was clicked last is not pressed again.
  await page.locator(".cases button").last().click();
  await page.locator(".cases button").first().click();
  await page.locator(".combos-open").click();
  await page.keyboard.down("Space");
  await shows(page, "02 Numbers");
  await page.keyboard.up("Space");
  await base();
  await page.locator('.inspector[data-of="combos"]').waitFor();
  await press(page, "Escape");
  await page.evaluate(() => document.activeElement.blur());
  await press(page, "Space");
  await selected(page, 34);
  await press(page, "Escape");
  // A key with the focus is chosen by a short press, and kept as it is by a
  // long one
  await key(page, 12).focus();
  await page.keyboard.down("Enter");
  await shows(page, "03 Symbols");
  await page.keyboard.up("Enter");
  await base();
  assert.equal(await page.locator('.cap[aria-pressed="true"]').count(), 0);
  await press(page, "Enter");
  await selected(page, 12);
  await press(page, "Escape");
  await press(page, "Escape");
  // Nothing was written by any of it
  assert.equal(await download(page), core.settingsFile(want));

  // A layer chosen above stays; a held key only shows another one meanwhile
  await layer(page, 2).click();
  await page.keyboard.down("Space");
  await shows(page, "02 Numbers");
  await page.keyboard.up("Space");
  await shows(page, "03 Symbols");
  await key(page, 5).click();
  await selected(page, 5);
  await shows(page, "03 Symbols");
  await press(page, "Escape");
  await layer(page, 0).click();
  await press(page, "Escape");

  // Held on the drawing: the key itself, and the number under it
  const hold = async (locator, name) => {
    const at = await middle(locator);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await shows(page, name);
    await page.waitForTimeout(350);
    await page.mouse.up();
    await base();
    assert.equal(await page.locator('.cap[aria-pressed="true"]').count(), 0);
  };
  await hold(key(page, 34), "02 Numbers");
  await hold(key(page, 38), "03 Symbols");
  const tag = (text) => page.locator(".tag", { hasText: text });
  await hold(tag("04"), "04 Nav");
  // A short press on the number goes there to stay
  await tag("03").last().click();
  await shows(page, "03 Symbols");
  await layer(page, 0).click();

  // Not while a stroke is recorded: Space is what is assigned
  const quiet = async (code, ms = 450) => {
    await page.keyboard.down(code);
    await page.waitForTimeout(ms);
    assert.match(await page.locator('.tabs [aria-pressed="true"]').innerText(), /Base/);
    await page.keyboard.up(code);
    await base();
  };
  await key(page, 13).click();
  await page.locator('.record[aria-pressed="true"]').waitFor();
  await quiet("Space");
  await legendIs(page, 13, "␣");
  // Nor while something is typed
  await press(page, "Escape");
  await press(page, "/");
  await page.locator("#search:focus").waitFor();
  await quiet("Space");
  assert.equal(await page.locator("#search").inputValue(), " ");
  await press(page, "Escape");
  await press(page, "Escape");
  // Nor while the keys of a combo are chosen: Space is one of them
  await page.locator(".combos-open").click();
  await button(page, "＋ 同時押しを追加").click();
  await quiet("Space");
  await page.locator(".step .pair kbd", { hasText: "Space" }).waitFor();
  // Nor stuck when the window goes away with the key down
  await page.locator(".guide button").click();
  await press(page, "Escape");
  await page.keyboard.down("Space");
  await shows(page, "02 Numbers");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await base();
  await page.keyboard.up("Space");
}

// A press of a key Playwright has no name for, with its release
const strike = (page, code, name, more = {}) =>
  page.evaluate(
    ({ code, name, more }) => {
      const at = document.activeElement ?? document.body;
      for (const type of ["keydown", "keyup"]) at.dispatchEvent(new KeyboardEvent(type, { code, key: name, bubbles: true, cancelable: true, ...more }));
    },
    { code, name, more },
  );

// One key for English and one for Japanese: chosen by use, from the list, by
// the search, by pressing them, and as what a combo sends
export async function languages(page, core) {
  await page.evaluate((s) => window.board.load(s), core.defaults());
  const want = core.defaults();
  const base = want.layers[0];
  await key(page, 35).click();
  // All three next to each other
  const offered = await page.locator(".presets button").allTextContents();
  const at = ["英数入力にする", "かな入力にする", "日本語と英字の切り替え"].map((text) => offered.findIndex((t) => t.includes(text)));
  assert.ok(at[0] >= 0 && at[1] === at[0] + 1 && at[2] === at[1] + 1, offered.join(" / "));
  await preset(page, "英数入力にする");
  await legendIs(page, 35, "英数");
  base[35] = { tap: "Eisu", hold: "None" };
  await key(page, 36).click();
  await preset(page, "かな入力にする");
  await legendIs(page, 36, "かな");
  base[36] = { tap: "Kana", hold: "None" };
  // The keys of a Japanese keyboard, as browsers report them. On a Mac the
  // press can come without its release, or the other way round.
  for (const [id, code, name, legend, action] of [
    [20, "Lang2", "Eisu", "英数", "Eisu"],
    [21, "Lang1", "KanaMode", "かな", "Kana"],
    [22, "Lang2", "Alphanumeric", "英数", "Eisu"],
    [23, "NonConvert", "NonConvert", "無変換", "Muhenkan"],
    [24, "Convert", "Convert", "変換", "Henkan"],
  ]) {
    await key(page, id).click();
    await page.locator('.record[aria-pressed="true"]').waitFor();
    await strike(page, code, name);
    await legendIs(page, id, legend);
    base[id].tap = action;
  }
  // The list, and what someone would search for
  await key(page, 25).click();
  await list(page);
  await page.locator(".categories button", { hasText: "操作" }).click();
  for (const text of ["英数", "かな", "変換", "無変換", "入力切替"]) await palette(page, text).waitFor();
  for (const [typed, text] of [["えいすう", "英数"], ["kana", "かな"], ["ime", "英数"], ["無変換", "無変換"]]) {
    await page.locator("#search").fill(typed);
    await page.locator(".palette button").filter({ hasText: new RegExp(`^${text}`) }).first().waitFor();
  }
  await page.locator("#search").fill("かな");
  await page.locator(".palette button").first().click();
  await legendIs(page, 25, "かな");
  base[25].tap = "Kana";
  // Two combos, the left hand for English and the right one for Japanese
  for (const [slot, a, b, text, out, legend] of [[1, 12, 13, "英数入力にする", "Eisu", "英数"], [2, 16, 17, "かな入力にする", "Kana", "かな"]]) {
    await key(page, a).click();
    await button(page, "＋ 同時押し").click();
    await key(page, b).click();
    await preset(page, text);
    await joined(page, a, b).filter({ hasText: legend }).waitFor();
    want.combos[slot] = { layer: 0, keys: [a, b], out };
  }
  await saved(page);
  const file = await download(page);
  assert.equal(file, core.settingsFile(want));
  // Tried here, as the keyboard would send them
  await page.locator(".test").click();
  await together(page, "KeyD", "KeyF");
  await page.locator(".log li:first-child[data-kind=combo]").filter({ hasText: "英数" }).waitFor();
  await page.keyboard.up("KeyD");
  await page.keyboard.up("KeyF");
  assert.ok((await page.locator(".hud [data-key='35'] text").allTextContents()).includes("英数"));
  assert.ok((await page.locator(".hud [data-key='36'] text").allTextContents()).includes("かな"));
  // On a real keyboard: LANG2 is 0x91, LANG1 is 0x90, and they come back
  await press(page, "Escape");
  await page.locator(".device").click();
  await joinBoard(page);
  await real(page);
  await page.locator(".commit .primary").click();
  await saved(page);
  await holds(page, core, want);
  const code = (id) => page.evaluate(([row, col]) => window.board.keymap[0][row][col], core.matrix[id]);
  assert.deepEqual([await code(35), await code(36), await code(23), await code(24)], [0x91, 0x90, 0x8b, 0x8a]);
  assert.equal(await download(page), file);
}

// Without a cable, the two ways there are: over the HID of the system once it
// is paired, and by the service for Web Bluetooth. The keyboard takes every
// setting; only new firmware asks for the cable.
export async function wireless(page, core, way) {
  const board = (f, arg) => page.evaluate(f, arg);
  const badge = (text) => page.locator(".device .wire", { hasText: text }).waitFor();
  const cable = "キー配置や感度の変更は無線のまま反映されます。ファームウェア本体の更新を行うときだけ、左手を USB ケーブルでつないでください。";

  // In the demo first: over the air, changes are written all the same
  await badge("USB");
  await page.locator(".device").click();
  await button(page, "無線").click();
  await badge("無線");
  await page.locator(".firmware").getByText(cable).waitFor();
  assert.equal(await page.locator(".firmware .primary").count(), 0);
  await key(page, 0).click();
  await press(page, "Escape");
  await page.locator(".record").click();
  await press(page, "Backspace");
  await legendIs(page, 0, "⌫");
  await saved(page);
  // With the cable in, the update is there as before
  await page.locator(".device").click();
  await button(page, "USB ケーブルをつなぐ（デモ）").click();
  await badge("USB");
  await page.locator(".firmware .primary", { hasText: "左右をまとめて更新する" }).waitFor();
  assert.equal(await page.locator(".firmware").getByText(cable).count(), 0);
  await page.getByRole("button", { name: "取り消す" }).click();
  await legendIs(page, 0, "Q");
  await saved(page);
  await page.locator(".device").click();

  // The keyboard on the desk, with no cable in it
  await board((s) => {
    window.board.load(s);
    window.board.plugged = false;
    window.board.paired = true;
  }, core.defaults());
  await button(page, way === "hid" ? "お手元の Omnis をつなぐ" : "無線（Bluetooth）で探してつなぐ").click();
  await real(page);
  await badge("無線");
  await page.locator(".joining").getByText("無線でつながっています").waitFor();
  await page.locator(".firmware").getByText(cable).waitFor();
  const want = core.defaults();
  await key(page, 14).click();
  await press(page, "Meta+Shift+Digit4");
  want.layers[0][14].tap = "Primary+Shift+4";
  await key(page, 12).click();
  await key(page, 13).click({ modifiers: ["Shift"] });
  await press(page, "Escape");
  await preset(page, "かな入力にする");
  want.combos[1] = { layer: 0, keys: [12, 13], out: "Kana" };
  await saved(page);
  await page.locator(".accessories button").first().click();
  await page.getByRole("switch", { name: "回す向きを反対にする" }).click();
  want.drum.reverse = true;
  await stepBack(page);
  // Several strokes on one key: 62 reports for the macros alone
  await key(page, 39).click();
  await press(page, "a");
  await button(page, "＋ 連続手順").click();
  await press(page, "b");
  await press(page, "Escape");
  want.layers[0][39].tap = "Macro:1";
  want.macros[0] = { steps: [{ press: "A" }, { press: "B" }] };
  await saved(page);
  await holds(page, core, want);
  await press(page, "Escape");
  await press(page, "Escape");
  await page.locator(".start").waitFor();

  // A finger on the keyboard, and the layer is on screen
  await board(() => window.board.press(34));
  await shows(page, "02 Numbers");
  await page.locator('.cap.marked[data-key="34"]').waitFor();
  await board(() => window.board.release(34));
  await shows(page, "01 Base");
  await board(() => window.board.press(38));
  await shows(page, "03 Symbols");
  await board(() => window.board.release(38));
  await shows(page, "01 Base");
  // Its keys are chosen for a combo by pressing them there
  await page.locator(".combos-open").click();
  await button(page, "＋ 同時押しを追加").click();
  await page.locator(".guide").filter({ hasText: "Omnisで同時に押しても選べます" }).waitFor();
  await board(() => window.board.press(6, 7));
  await page.waitForFunction(() => document.querySelectorAll(".cap.marked").length === 2);
  await board(() => window.board.release(6, 7));
  await guide(page, "出すキーを押してください");
  await preset(page, "英数入力にする");
  want.combos[2] = { layer: 0, keys: [6, 7], out: "Eisu" };
  await saved(page);
  await holds(page, core, want);

  // Out of reach while something is changed, and back: it goes on by itself
  await board(() => window.board.walkOff());
  await status(page, "Omnis との接続が切れました");
  await page.locator(".device").filter({ hasText: "未接続" }).waitFor();
  await key(page, 15).click();
  await press(page, "x");
  await legendIs(page, 15, "X");
  want.layers[0][15].tap = "X";
  await board(() => window.board.comeBack());
  await real(page);
  await badge("無線");
  await pending(page, 1);
  await write(page);
  await saved(page);
  await holds(page, core, want);
  if (way !== "hid") return;
  // The cable goes in for an update: the same keyboard, without choosing it
  // again
  await board(() => window.board.plug());
  await badge("USB");
  await key(page, 15).click();
  await press(page, "z");
  want.layers[0][15].tap = "Z";
  await saved(page);
  await holds(page, core, want);
  await board(() => window.board.unplug());
  await badge("無線");
  await key(page, 15).click();
  await press(page, "y");
  want.layers[0][15].tap = "Y";
  await saved(page);
  await holds(page, core, want);
}

// Fingers on the drawing, more than one at a time and let go of in any order,
// and a mouse whose button comes up where the page cannot hear it (Major 4 of
// the review of PR #26): the layer that was held open never stays.
export async function fingers(page, core) {
  const base = () => shows(page, "01 Base");
  const touch = await page.context().newCDPSession(page);
  const down = new Map();
  const send = (type, points = down) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: [...points].map(([id, { x, y }]) => ({ id, x, y })) });
  const finger = async (n, id) => {
    down.set(id, typeof n === "number" ? await middle(key(page, n)) : n);
    await send("touchStart");
  };
  // (The end of a touch names the fingers that went up; none for the last)
  const lift = async (id) => {
    const at = down.get(id);
    down.delete(id);
    await send("touchEnd", down.size ? [[id, at]] : []);
  };
  const wait = (ms) => page.waitForTimeout(ms);
  const chosen = () => page.locator('.cap[aria-pressed="true"]').count();
  // Long enough for a layer to open, and longer
  const long = core.defaults().feel.holdMs + 250;
  for (const mode of ["立体", "2D"]) {
    await view(page, mode);
    await page.locator('.board-area.flat, .board-area[data-settled="true"]').waitFor();
    // Space, A 60 ms later, both up again: in either order
    for (const order of [[1, 2], [2, 1]]) {
      await finger(34, 1);
      await wait(60);
      await finger(10, 2);
      await shows(page, "02 Numbers");
      await wait(long);
      for (const id of order) await lift(id);
      await base();
      await wait(long);
      await base();
      await press(page, "Escape");
      await press(page, "Escape");
    }
    // Two keys that each open one, and the window goes away
    await finger(34, 1);
    await finger(38, 2);
    await page.waitForFunction(() => !/Base/.test(document.querySelector('.tabs [aria-pressed="true"]').textContent));
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await base();
    await lift(1);
    await lift(2);
    await wait(long);
    await base();
    // The system takes the fingers away
    await finger(34, 1);
    await shows(page, "02 Numbers");
    down.clear();
    await send("touchCancel");
    await base();
    await press(page, "Escape");

    // The mouse, with the window left, hidden, or the page busy elsewhere
    const at = await middle(key(page, 34));
    for (const away of [
      () => window.dispatchEvent(new Event("blur")),
      () => {
        Object.defineProperty(document, "hidden", { value: true, configurable: true });
        document.dispatchEvent(new Event("visibilitychange"));
        delete document.hidden;
      },
    ]) {
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      await shows(page, "02 Numbers");
      await page.evaluate(away);
      await base();
      await page.mouse.up();
      await wait(long);
      await base();
      assert.equal(await chosen(), 0);
      await page.mouse.move(0, 0);
    }
    // The number under the key: only its own finger lets go of it
    await finger(await middle(page.locator(".tag", { hasText: "02" })), 1);
    await shows(page, "02 Numbers");
    await finger(10, 2);
    await lift(2);
    await wait(400);
    assert.match(await page.locator('.tabs [aria-pressed="true"]').innerText(), /Numbers/);
    await lift(1);
    await base();
    await press(page, "Escape");
    await press(page, "Escape");

    // While a stroke is recorded for another key, the layer it is for stays
    await key(page, 12).click();
    await page.locator('.record[aria-pressed="true"]').waitFor();
    const stays = async () => {
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      for (let i = 0; i < 6; i++) {
        await wait(long / 6);
        assert.match(await page.locator('.tabs [aria-pressed="true"]').innerText(), /Base/);
      }
    };
    await stays();
    assert.equal(await page.locator('.record[aria-pressed="true"]').count(), 1);
    await page.mouse.move(0, 0);
    await page.mouse.up();
    await press(page, "Escape");
    await press(page, "Escape");
    // And while the keys of a combo are chosen: Space is one of them
    await page.locator(".combos-open").click();
    await button(page, "＋ 同時押しを追加").click();
    await stays();
    await page.mouse.up();
    await page.locator(".step .pair kbd", { hasText: "Space" }).waitFor();
    await page.locator(".guide button").click();
    await press(page, "Escape");
    await base();
  }
  assert.equal(await download(page), core.settingsFile(core.defaults()));
}

// The keys of a combo that is there, down to one of them and given up; and the
// keys of a new one on a layer that has a combo of them (Minor 1 and 2)
export async function comboKeys(page, core) {
  const names = () => caps(page.locator(".step").first());
  const [step, own] = [page.locator(".step").first(), core.defaults().combos[0]];
  // (A file leaves out what is as it was)
  const all = async () => ((await kept(page)).combos ?? core.defaults().combos).filter(Boolean);
  const ways = {
    Esc: () => press(page, "Escape"),
    "the drawing": () => page.locator(".guide button", { hasText: "やめる" }).click(),
    "the panel": () => step.getByRole("button", { name: "やめる" }).click(),
  };
  for (const [name, giveUp] of Object.entries(ways)) {
    await joined(page, 13, 16).click();
    await button(page, "＋ 3 つ目のキー、選び直し").click();
    await key(page, 16).click();
    await guide(page, "一緒に押すもう 1 つのキーを図から選んでください");
    assert.deepEqual(await names(), ["F", "？"], name);
    assert.ok(await button(page, "選び終わる").isDisabled());
    assert.equal(await page.locator(".guide button", { hasText: "選び終わる" }).count(), 0);
    await giveUp();
    await page.locator(".guide").waitFor({ state: "detached" });
    assert.deepEqual(await names(), ["F", "J"], name);
    // As it was, and it can be worked with
    await page.getByLabel("F ＋ J を同時に押す").waitFor();
    await button(page, "＋ 3 つ目のキー、選び直し").waitFor();
    await page.locator(".step").nth(1).locator(".record").waitFor();
    assert.deepEqual(await all(), [own]);
    await press(page, "Escape");
    await page.locator(".start").waitFor();
  }
  // Another key in place of J is the same combo still
  await joined(page, 13, 16).click();
  await button(page, "＋ 3 つ目のキー、選び直し").click();
  await key(page, 16).click();
  await key(page, 17).click();
  await joined(page, 13, 17).waitFor();
  await page.getByRole("button", { name: "取り消す" }).click();
  await joined(page, 13, 16).waitFor();
  await press(page, "Escape");
  await press(page, "Escape");

  // F and J on Numbers, waiting for what they do: Base has a combo of them
  for (const choose of [() => layer(page, 0).click(), () => step.getByLabel("働くレイヤー").selectOption({ label: "Base" })]) {
    await layer(page, 1).click();
    await page.locator(".combos-open").click();
    await button(page, "＋ 同時押しを追加").click();
    await key(page, 13).click();
    await key(page, 16).click();
    await guide(page, "出すキーを押してください");
    await choose();
    await status(page, "この組み合わせは登録済みです");
    await page.locator(".guide").waitFor({ state: "detached" });
    await page.locator(".identity h2", { hasText: /^同時押し$/ }).waitFor();
    // The next key is not taken for what it does
    await page.locator("footer").click({ position: { x: 2, y: 2 } });
    await press(page, "x");
    assert.deepEqual(await all(), [own]);
    await press(page, "Escape");
    await press(page, "Escape");
    await layer(page, 0).click();
  }
  // Where there is none, it goes on
  await layer(page, 1).click();
  await page.locator(".combos-open").click();
  await button(page, "＋ 同時押しを追加").click();
  await key(page, 13).click();
  await key(page, 16).click();
  await layer(page, 2).click();
  await guide(page, "出すキーを押してください");
  await press(page, "x");
  await saved(page);
  assert.deepEqual(await all(), [own, { layer: 2, keys: [13, 16], out: "X" }]);
}
