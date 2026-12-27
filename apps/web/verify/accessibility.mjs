import assert from "node:assert/strict";

// Measure CSS boxes, including controls below the fold and on the other hand.
// layout() separately scrolls each target into view and hit-tests its centre.
export function targetSizes() {
  const controls = [...document.querySelectorAll("button, input, select, summary, a[href]")].filter(
    (el) =>
      !el.matches(":disabled") &&
      el.checkVisibility({ visibilityProperty: true }) &&
      getComputedStyle(el).pointerEvents !== "none",
  );
  const sizes = controls.map((el) => {
    const { width, height } = el.getBoundingClientRect();
    return { name: el.getAttribute("aria-label") || el.textContent.trim(), width, height };
  });
  const keys = controls.filter((el) => el.matches(".cap"));
  return {
    count: sizes.length,
    keys: keys.length,
    minimum: Math.min(...sizes.flatMap(({ width, height }) => [width, height])),
    keyMinimum: keys.length ? Math.min(...keys.map((key) => Math.min(key.offsetHeight, key.offsetWidth))) : null,
    legendMinimum: keys.length
      ? Math.min(...keys.map((key) => parseFloat(getComputedStyle(key.querySelector(".legend")).fontSize)))
      : null,
    small: sizes.filter(({ width, height }) => width < 24 || height < 24),
  };
}

// A clipped or tilted key can have a large CSS box but little usable area.
// Find a solid 24 px square in each actual hit mask, one row at a time.
export function mobileHits() {
  const board = document.querySelector(".board-scroll");
  const before = board.scrollLeft;
  function fits(el) {
    el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    const r = el.getBoundingClientRect();
    const previous = new Uint16Array(Math.ceil(r.width) + 1);
    for (let y = 0; y < Math.floor(r.height); y++) {
      let diagonal = 0;
      for (let x = 1; x <= Math.floor(r.width); x++) {
        const above = previous[x];
        const hit = document.elementFromPoint(r.left + x - 0.5, r.top + y + 0.5);
        previous[x] = el.contains(hit) ? 1 + Math.min(diagonal, above, previous[x - 1]) : 0;
        if (previous[x] >= 24) return true;
        diagonal = above;
      }
    }
    return false;
  }
  const parts = [...board.querySelectorAll(".part")].filter((el) => el.checkVisibility());
  const small = parts.filter((el) => !fits(el)).map((el) => el.dataset.part);
  board.scrollLeft = before;
  return { count: parts.length, small };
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
  for (const selector of ["nav [aria-current]", ".categories [aria-pressed=true]", ".slots [aria-pressed=true]"]) {
    const el = document.querySelector(selector);
    const style = getComputedStyle(el);
    check(selector, style.boxShadow !== "none", style.boxShadow, surface(el));
  }
  for (const selector of [".os [aria-pressed=true]", ".camera [aria-pressed=true]"]) {
    const el = document.querySelector(selector);
    check(selector, !!el.offsetWidth, getComputedStyle(el).backgroundColor, surface(el.parentElement));
  }
  const swatch = document.querySelector(".cases [aria-pressed=true] i");
  check(
    "case colour",
    parseFloat(getComputedStyle(swatch).outlineWidth) >= 1,
    getComputedStyle(swatch).outlineColor,
    surface(swatch.parentElement),
  );
  const layer = document.querySelector(".layers > div:first-child [aria-pressed=true]");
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
  for (const mode of ["3d", "2d"]) {
    if (mode === "2d") await page.locator(".camera").getByText("2D").click();
    for (const theme of ["light", "dark"]) {
      if ((await page.locator("html").getAttribute("data-theme")) !== theme) await page.locator(".theme").click();
      for (const color of ["CHARCOAL", "OFF-WHITE"]) {
        await page.getByRole("button", { name: color }).click();
        await page.keyboard.press("Tab");
        await page.evaluate(() => Promise.allSettled(document.getAnimations().map((a) => a.finished)));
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
const activate = async (page, selector) => page.locator(selector).press("Enter");

export async function keyboard(page, gate) {
  const { width } = page.viewportSize();
  const key = (id) => `[data-key="${id}"]`;
  const device = ".device > button";
  const press = (key) => page.keyboard.press(key);
  await activate(page, device);
  await press("Tab");
  await focus(page, ".device select");
  const menu = await page.evaluate(targetSizes);
  assert.deepEqual(menu.small, []);
  await press("Escape");
  await focus(page, device);
  await press("Enter");
  await activate(page, ".device .capture");
  await page.locator(".device .disconnected").waitFor();
  await focus(page, device);
  await activate(page, ".commit .primary");
  await page.locator(".device .connected").waitFor();
  await focus(page, key(13));
  await activate(page, ".identity .bare");
  await focus(page, ".empty button");
  await press("Enter");
  await focus(page, key(13));
  await press("j");
  await focus(page, key(16));
  if (width === 390) assert.ok(await page.locator(".board-scroll").evaluate((el) => el.scrollLeft > 0));
  await press("f");
  await focus(page, key(13));
  if (width === 390) assert.equal(await page.locator(".board-scroll").evaluate((el) => el.scrollLeft), 0);
  await press("ArrowLeft");
  await focus(page, key(12));
  await press("Escape");
  await press("/");
  await page.locator("#search:focus").waitFor();
  assert.equal(await page.locator(key(12)).getAttribute("aria-pressed"), "true");
  await press("Escape");
  await focus(page, key(12));
  await press("/");
  await page.keyboard.type("Backspace");
  await press("Enter");
  await focus(page, key(12));
  await activate(page, ".commit summary");
  assert.deepEqual((await page.evaluate(targetSizes)).small, []);
  await press("Tab");
  await focus(page, ".commit .popover button");
  await press("Escape");
  await focus(page, ".commit summary");
  await press("Enter");
  await press("Tab");
  await press("Enter");
  await focus(page, key(12));
  await activate(page, ".accessories button:last-child");
  await activate(page, ".back");
  await focus(page, key(12));
  await activate(page, ".history button:first-child");
  await focus(page, ".history button:last-child");
  await press("Enter");
  await focus(page, ".history button:first-child");
  await activate(page, ".commit .primary");
  await page.locator(".commit > span").waitFor();
  await focus(page, key(12));
  await activate(page, "nav button:last-child");
  await activate(page, ".firmware .primary");
  await focus(page, ".firmware h2");
  await page.getByText("キーマップに戻る").waitFor();
  await focus(page, ".firmware .primary");
  await press("Enter");
  await focus(page, key(12));
  gate(`${width} keyboard focus follows actions and never falls to body`, true);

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
    await focus(page, ".advance button");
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
  await focus(page, ".advance button");
  gate(`${width} palette is one Tab stop with arrow navigation in lists and grids`, true);
}

export async function inspectionArrows(page) {
  for (const [selector, from, arrow, to] of [
    [".camera button:nth-child(2)", "13", "ArrowLeft", 12],
    [".camera button:nth-child(2)", "12", "ArrowUp", 2],
    [".accessories button:last-child", "ball", "ArrowLeft", 39],
    [".accessories button:first-child", "dial", "ArrowLeft", 31],
    [".accessories button:first-child", "dial", "ArrowRight", 39],
    [".accessories button:first-child", "dial", "ArrowUp", 32],
  ]) {
    await activate(page, selector);
    const part = page.locator(`.board-area [data-part="${from}"]`);
    await part.press(arrow);
    await focus(page, `[data-part="${to}"][aria-pressed=true]`);
  }
  await page.keyboard.press("ArrowDown");
  await focus(page, '[data-part="dial"][aria-pressed=true]');
}

// Traverse both hands without refocusing the board between keystrokes.
// The route crosses the enlarged ball and drum views as well as the split.
export async function traverseBoard(page) {
  await page.locator('[data-part="13"]').focus();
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
