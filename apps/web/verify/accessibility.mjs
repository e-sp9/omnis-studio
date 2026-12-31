import assert from "node:assert/strict";
import { still } from "./visual.mjs";

// Measure every control, including those below the fold and on the other
// hand. layout() separately scrolls each target into view and hit-tests its
// centre. A key on the drawing is tilted and clipped: its box can be large
// with little of it left to press. So a part counts for the largest solid
// square, up to 24 px, in what really answers the pointer.
export function targetSizes() {
  const board = document.querySelector(".board-scroll");
  const before = [board.scrollLeft, scrollY];
  const controls = [...document.querySelectorAll("button, input, select, summary, a[href]")].filter(
    (el) =>
      !el.matches(":disabled") &&
      el.checkVisibility({ visibilityProperty: true }) &&
      getComputedStyle(el).pointerEvents !== "none",
  );
  function square(el) {
    // To the middle: the footer floats over the lower edge of a long page
    el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    const r = el.getBoundingClientRect();
    const row = new Uint16Array(Math.ceil(r.width) + 1);
    let most = 0;
    for (let y = 0; y < Math.floor(r.height); y++) {
      let diagonal = 0;
      for (let x = 1; x <= Math.floor(r.width); x++) {
        const above = row[x];
        const hit = document.elementFromPoint(r.left + x - 0.5, r.top + y + 0.5);
        row[x] = el.contains(hit) ? 1 + Math.min(diagonal, above, row[x - 1]) : 0;
        if (row[x] >= 24) return 24;
        most = Math.max(most, row[x]);
        diagonal = above;
      }
    }
    return most;
  }
  const sizes = controls.map((el) => {
    const { width, height } = el.getBoundingClientRect();
    const name = el.getAttribute("aria-label") || el.textContent.trim();
    if (!el.matches(".part")) return { name, width, height };
    const side = square(el);
    return { name, width: side, height: side };
  });
  board.scrollLeft = before[0];
  scrollTo(0, before[1]);
  const keys = controls.filter((el) => el.matches(".cap"));
  const legends = keys.map((key) => key.querySelector(".legend")).filter((el) => el.textContent);
  return {
    count: sizes.length,
    parts: controls.filter((el) => el.matches(".part")).length,
    keys: keys.length,
    minimum: Math.min(...sizes.flatMap(({ width, height }) => [width, height])),
    legendMinimum: legends.length ? Math.min(...legends.map((el) => parseFloat(getComputedStyle(el).fontSize))) : null,
    small: sizes.filter(({ width, height }) => width < 24 || height < 24),
  };
}

// Read the applied colours, widths and adjacent surfaces after keyboard focus.
// On the model the two opaque strokes touch, regardless of the WebGL material
// underneath them. Also check the independent selection mark on the key.
function indicators() {
  const rows = [];
  const linear = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const light = (color) => {
    const match = color.match(/rgb\((\d+), (\d+), (\d+)\)/);
    if (!match) throw Error("Expected an opaque colour: " + color);
    const [r, g, b] = match.slice(1).map(Number).map(linear);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  function check(name, visible, ink, background) {
    const a = light(ink),
      b = light(background);
    rows.push({ name, ratio: visible ? (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) : 0 });
  }
  function surface(el) {
    for (let p = el; p; p = p.parentElement) {
      const bg = getComputedStyle(p).backgroundColor;
      if (bg.startsWith("rgb(")) return bg;
    }
    throw Error("Missing background");
  }
  const selected = document.querySelector('.cap[aria-pressed="true"] .legend');
  const mark = getComputedStyle(selected, "::after");
  check(
    "selected key",
    mark.content !== "none" &&
      parseFloat(mark.height) >= 2 &&
      parseFloat(mark.width) > 0 &&
      mark.boxShadow.includes("1px"),
    mark.backgroundColor,
    mark.boxShadow,
  );
  for (const selector of [".categories [aria-pressed=true]"]) {
    const el = document.querySelector(selector);
    const style = getComputedStyle(el);
    check(selector, style.boxShadow !== "none", style.boxShadow, surface(el));
  }
  for (const selector of [".camera [aria-pressed=true]", ".segments [aria-pressed=true]", ".toggle i"]) {
    const el = [...document.querySelectorAll(selector)].find((el) => el.checkVisibility());
    check(selector, !!el?.offsetWidth, getComputedStyle(el).backgroundColor, surface(el.parentElement));
  }
  const swatch = document.querySelector(".cases [aria-pressed=true] i");
  check(
    "case colour",
    parseFloat(getComputedStyle(swatch).outlineWidth) >= 1,
    getComputedStyle(swatch).outlineColor,
    surface(swatch.parentElement),
  );
  const layer = document.querySelector(".tabs [aria-pressed=true]");
  const line = getComputedStyle(layer, "::after");
  check("layer", parseFloat(line.height) >= 1, line.backgroundColor, surface(layer));
  for (const el of document.querySelectorAll("button:enabled, #search, summary")) {
    if (!el.checkVisibility({ visibilityProperty: true })) continue;
    el.focus({ preventScroll: true });
    const focused = el.matches(":focus-visible");
    const name = el.getAttribute("aria-label") || el.innerText;
    if (el.matches(".part")) {
      const legend = el.querySelector(".legend");
      const ring = legend ? getComputedStyle(legend, "::before") : getComputedStyle(el);
      const visible =
        focused &&
        parseFloat(ring.outlineWidth) >= 2 &&
        ring.outlineOffset === "2px" &&
        ring.boxShadow.endsWith("0px 0px 0px 2px");
      check("board " + el.dataset.part, visible, ring.outlineColor, ring.boxShadow);
    } else if (el.id === "search") {
      const field = getComputedStyle(el.parentElement);
      check(name, focused && parseFloat(field.borderWidth) > 0, field.borderColor, field.backgroundColor);
    } else {
      const style = getComputedStyle(el);
      check(name, focused && parseFloat(style.outlineWidth) >= 2, style.outlineColor, surface(el.parentElement));
    }
  }
  return rows;
}

export async function checkIndicators(page, gate) {
  // A key with its hold settings and the list open shows every kind of mark
  await page.locator('[data-key="34"]').click();
  await page.locator(".use-head button", { hasText: "長押し" }).first().click();
  await page.locator(".inspector").getByRole("button", { name: "一覧から選ぶ" }).click();
  await page.locator(".more > summary").click();
  for (const mode of ["3d", "2d"]) {
    if (mode === "2d") await page.locator(".camera").getByText("2D").click();
    for (const theme of ["light", "dark"]) {
      if ((await page.locator("html").getAttribute("data-theme")) !== theme) await page.locator(".theme").click();
      for (const color of ["CHARCOAL", "OFF-WHITE"]) {
        await page.getByRole("button", { name: color }).click();
        await page.keyboard.press("Tab");
        await page.evaluate(still);
        const rows = await page.evaluate(indicators);
        const board = rows.filter(({ name }) => name.startsWith("board "));
        const minimum = Math.min(...rows.map((r) => r.ratio));
        gate(`${mode} ${theme} ${color} focus and selection >= 4.22:1`, board.length === 42 && minimum >= 4.22, {
          count: rows.length,
          board: board.length,
          minimum,
          failures: rows.filter((r) => r.ratio < 4.22),
        });
      }
    }
  }
}

const focus = async (page, selector) => {
  const current = await page.evaluate((selector) => {
    const el = document.activeElement;
    return el !== document.body && el.matches(selector) ? null : el.outerHTML.slice(0, 200);
  }, selector);
  assert.equal(current, null, "Expected focus on " + selector + ", got " + current);
};
const activate = async (page, selector) => page.locator(selector).first().press("Enter");

// The whole of an edit, an update and a question, without a mouse. What had
// the focus often goes away with the action; it must land somewhere useful.
export async function keyboard(page, gate) {
  const { width } = page.viewportSize();
  const key = (id) => `[data-key="${id}"]`;
  const press = (key) => page.keyboard.press(key);
  const within = (selector) => focus(page, `${selector} *`);
  await activate(page, ".device");
  await page.locator(".firmware").waitFor();
  await focus(page, ".device");
  assert.deepEqual((await page.evaluate(targetSizes)).small, []);
  await press("Escape");
  await page.locator(".start").waitFor();
  await focus(page, ".device");
  // Arrows walk over the drawing; Enter chooses, then the next key is assigned
  await page.locator(key(13)).focus();
  await press("ArrowRight");
  await focus(page, key(14));
  assert.equal(await page.locator('.part[aria-pressed="true"]').count(), 0);
  await press("ArrowLeft");
  await press("Enter");
  await page.locator('.record[aria-pressed="true"]').waitFor();
  await press("x");
  await page.locator(key(13)).filter({ hasText: "X" }).waitFor();
  await focus(page, key(13));
  await press("Escape");
  await page.locator(".start").waitFor();
  await focus(page, key(13));
  // Typing finds a key
  await press("j");
  await focus(page, key(16));
  if (width === 390) assert.ok(await page.locator(".board-scroll").evaluate((el) => el.scrollLeft > 0));
  await press("d");
  await focus(page, key(12));
  if (width === 390) assert.equal(await page.locator(".board-scroll").evaluate((el) => el.scrollLeft), 0);
  await press("ArrowLeft");
  await focus(page, key(11));
  await press("/");
  await page.locator("#search:focus").waitFor();
  assert.equal(await page.locator(key(11)).getAttribute("aria-pressed"), "true");
  await press("Escape");
  await focus(page, key(11));
  await press("/");
  await page.keyboard.type("Backspace");
  await press("Enter");
  await focus(page, key(11));
  await page.locator(key(11)).filter({ hasText: "⌫" }).waitFor();
  // History: the button that has nothing left to do keeps the focus, so that
  // one Enter too many does not take the way back
  const history = async (nth, step) => {
    await activate(page, `.history button:${nth}`);
    for (let i = 0; i < 3; i++) await press("Enter");
    await focus(page, `.history button:${nth}`);
    assert.equal(await page.locator(`.history button:${nth}`).getAttribute("aria-disabled"), "true");
    await page.locator(key(11)).filter({ hasText: step }).waitFor();
  };
  await history("first-child", "S");
  await history("last-child", "⌫");
  // The question before a layer closes
  await page.locator(key(34)).press("Enter");
  await press("Escape");
  await activate(page, ".use:not([data-open=true]) .use-head button");
  await page.locator('.record[aria-pressed="true"]').waitFor();
  await press("a");
  await focus(page, ".guard .primary");
  await press("Tab");
  await focus(page, ".guard .capture");
  await press("Enter");
  await page.locator(".free").first().waitFor();
  await within(".studio");
  await page.locator(key(35)).press("Enter");
  await page.locator(".guard").waitFor({ state: "detached" });
  await focus(page, key(35));
  await activate(page, ".identity .bare");
  await page.locator(".start").waitFor();
  await within(".board-area");
  // An update from start to finish
  await activate(page, ".device");
  // Once the edits above are written
  await activate(page, ".firmware .primary:enabled");
  await focus(page, ".firmware h3");
  await page.getByText("左右とも最新です").waitFor();
  await within(".studio");
  await activate(page, ".identity .bare");
  await page.locator(".start").waitFor();
  await within(".studio");
  gate(`${width} keyboard focus follows actions and never falls to body`, true);

  await page.locator(key(12)).press("Enter");
  await press("Escape");
  // The list stays open from the search above
  for (const [category, columns] of [
    [1, 3],
    [2, 6],
  ]) {
    await activate(page, `.categories button:nth-child(${category})`);
    assert.equal(await page.locator(".palette [tabindex='0']").count(), 1);
    await page.locator(".categories button:last-child").focus();
    await press("Tab");
    await focus(page, '[data-option="0"]');
    await press("ArrowRight");
    await press("ArrowDown");
    await focus(page, `[data-option="${columns + 1}"]`);
    await press("ArrowLeft");
    await press("ArrowUp");
    await focus(page, '[data-option="0"]');
    await press("Tab");
    await focus(page, ".choices .toggle");
    await press("Shift+Tab");
    await focus(page, '[data-option="0"]');
  }
  await press("/");
  await page.keyboard.type("a");
  await press("Tab");
  await press("Tab");
  await focus(page, '[data-option="0"]');
  await press("ArrowDown");
  await focus(page, '[data-option="1"]');
  await press("Tab");
  await focus(page, ".choices .toggle");
  gate(`${width} palette is one Tab stop with arrow navigation in lists and grids`, true);
}

// Traverse both hands without refocusing the board between keystrokes.
// The route crosses the drum and the ball as well as the split.
export async function traverseBoard(page) {
  await page.locator('[data-part="13"]').press("Enter");
  await page.keyboard.press("Escape");
  const visited = new Set(["13"]);
  for (const [direction, count] of [
    // Left rows, thumbs and the stacked clicks, then across the voice bar.
    ["Left", 3], ["Up", 1], ["Right", 4], ["Down", 1], ["Left", 3],
    ["Down", 1], ["Left", 1], ["Down", 1], ["Right", 3], ["Up", 1],
    ["Left", 3], ["Right", 4], ["Up", 1], ["Right", 2],
    // Right rows and thumbs, then return through ball, drum and lower click.
    ["Up", 1], ["Right", 4], ["Down", 1], ["Left", 4], ["Down", 1],
    ["Right", 4], ["Down", 1], ["Left", 7], ["Up", 2], ["Left", 1],
  ]) {
    for (let i = 0; i < count; i++) {
      await page.keyboard.press("Arrow" + direction);
      const part = await page.evaluate(() => {
        const stops = document.querySelectorAll('.part[tabindex="0"]');
        if (stops.length === 1 && stops[0] === document.activeElement) return stops[0].dataset.part;
      });
      assert.ok(part, "Board lost its single focused tab stop on Arrow" + direction);
      visited.add(part);
    }
  }
  assert.equal(visited.size, 42);
  await focus(page, '[data-part="13"][aria-pressed=true]');
}
