// Wait for what is moving to come to rest. The promises of an animation can
// stay open when its element changes halfway, so look again instead.
export async function still() {
  const moving = (a) => a.playState === "running" && a.effect.getComputedTiming().endTime !== Infinity;
  while (document.getAnimations().some(moving)) await new Promise(requestAnimationFrame);
}

// The projected key polygons have intersecting bounding boxes. Hit-test the
// actual controls and legends, including the clipped surfaces on the corner.
export function layout() {
  const issues = [];
  const controls = [...document.querySelectorAll("button, input, select, summary, a[href]")].filter(
    (el) => el.checkVisibility({ checkVisibilityCSS: true }) && el.getBoundingClientRect().width,
  );
  const name = (el) => el.getAttribute("aria-label") || el.textContent.trim() || el.tagName;
  const sticky = (el) => el.closest("footer") && getComputedStyle(el.closest("footer")).position === "sticky";
  const board = document.querySelector(".board-scroll");
  const scrollLeft = board.scrollLeft;
  const bounds = (el) =>
    el.closest(".board-scroll") ? { left: -scrollLeft, right: board.scrollWidth - scrollLeft } : { left: 0, right: innerWidth };
  const outside = (rect, bounds) => rect.left < bounds.left - 1 || rect.right > bounds.right + 1;
  if (document.documentElement.scrollWidth > innerWidth) issues.push("horizontal page overflow");
  // What shows of a control in the panel, and in a list that scrolls inside it
  const shown = (el) => {
    let { left, right, top, bottom } = el.getBoundingClientRect();
    for (const box of [el.closest(".palette"), el.closest(".inspector")]) {
      if (!box || getComputedStyle(box).overflowY === "visible") continue;
      const r = box.getBoundingClientRect();
      [top, bottom] = [Math.max(top, r.top), Math.min(bottom, r.bottom)];
    }
    return { left, right, top, bottom };
  };
  for (const [i, el] of controls.entries()) {
    const rect = shown(el);
    if (outside(rect, bounds(el))) issues.push("off screen: " + name(el));
    if (
      el.matches("button,summary") &&
      getComputedStyle(el).overflow !== "visible" &&
      (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
    )
      issues.push("clipped control: " + name(el));
    if (el.matches(":disabled") || getComputedStyle(el).pointerEvents === "none") continue;
    for (const other of controls.slice(i + 1)) {
      if (el.contains(other) || other.contains(el)) continue;
      // The footer floats above a scrollable page. Check reachability below.
      if (!!sticky(el) !== !!sticky(other)) continue;
      // Slanted keys, and the names over them, have boxes that cross. What can
      // be pressed is checked below.
      if (el.closest(".board-area:not(.flat)") && other.closest(".board-area:not(.flat)")) continue;
      const b = shown(other);
      if (
        Math.min(rect.right, b.right) - Math.max(rect.left, b.left) > 1 &&
        Math.min(rect.bottom, b.bottom) - Math.max(rect.top, b.top) > 1
      )
        issues.push("overlap: " + name(el) + " / " + name(other));
    }
  }
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let n; (n = walker.nextNode());) {
    const el = n.parentElement;
    if (
      !n.textContent.trim() ||
      el.closest("script,style,option,noscript") ||
      !el.checkVisibility({ checkVisibilityCSS: true })
    )
      continue;
    range.selectNodeContents(n);
    const control = el.closest("button, summary");
    for (const line of range.getClientRects()) {
      if (!line.width) continue;
      if (outside(line, bounds(el)) || (control && outside(line, control.getBoundingClientRect())))
        issues.push("text overflow: " + n.textContent);
      for (let p = el; p; p = p.parentElement) {
        const style = getComputedStyle(p),
          box = p.getBoundingClientRect();
        if (
          (["hidden", "clip"].includes(style.overflowX) && outside(line, box)) ||
          (["hidden", "clip"].includes(style.overflowY) && (line.top < box.top - 1 || line.bottom > box.bottom + 1))
        ) {
          issues.push("clipped text: " + n.textContent);
          break;
        }
      }
    }
  }

  // Bring each control into view, including inside a scrolling inspector.
  const scrollers = [document.scrollingElement, ...document.querySelectorAll(".inspector, .palette")];
  const before = scrollers.map((el) => el.scrollTop);
  for (const el of controls) {
    if (el.matches(":disabled") || getComputedStyle(el).pointerEvents === "none") continue;
    if (!sticky(el)) el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    if (!el.contains(hit)) issues.push("covered: " + name(el) + " by " + hit?.tagName + "." + hit?.className);
    const legend = el.querySelector(".legend")?.getBoundingClientRect();
    if (
      legend?.width &&
      [0.15, 0.85].some((x) =>
        [0.3, 0.7].some(
          (y) => !el.contains(document.elementFromPoint(legend.x + legend.width * x, legend.y + legend.height * y)),
        ),
      )
    )
      issues.push("clipped or covered legend: " + name(el));
  }
  scrollers.forEach((el, i) => (el.scrollTop = before[i]));
  board.scrollLeft = scrollLeft;
  return { controls: controls.length, issues: [...new Set(issues)] };
}

// Do something while the page has a few more rules. The policy of the site
// refuses style tags, and so the `style` of a screenshot.
export async function styled(page, css, run) {
  const sheet = await page.evaluateHandle((css) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    document.adoptedStyleSheets.push(sheet);
    return sheet;
  }, css);
  try {
    return await run();
  } finally {
    await sheet.evaluate((s) => (document.adoptedStyleSheets = document.adoptedStyleSheets.filter((t) => t !== s)));
    await sheet.dispose();
  }
}

// Compare the computed foreground to the actual background under glyphs.
// A pair of captures isolates the ink, including over the WebGL canvas. Use
// the specified colour (not antialiased edge pixels) for the WCAG calculation.
export async function contrast(page) {
  const targets = await page.evaluate(() => {
    const rows = [];
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let n; (n = w.nextNode());) {
      const el = n.parentElement,
        text = n.textContent.trim();
      if (
        !text ||
        el.closest("script,style,option,noscript,[disabled]") ||
        !el.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })
      )
        continue;
      const css = getComputedStyle(el);
      const color = el instanceof SVGElement ? css.fill : css.color;
      const size = parseFloat(css.fontSize);
      let opacity = 1;
      for (let p = el; p; p = p.parentElement) opacity *= +getComputedStyle(p).opacity;
      range.selectNodeContents(n);
      for (const b of range.getClientRects()) {
        if (!b.width || !b.height || b.bottom > innerHeight || b.top < 0 || b.left < 0 || b.right > innerWidth) continue;
        // Scrolled out of a list inside the panel
        const list = el.closest(".palette")?.getBoundingClientRect();
        if (list && (b.top < list.top || b.bottom > list.bottom)) continue;
        const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
        if (css.pointerEvents !== "none" && !(el.contains(hit) || hit?.contains(el))) continue;
        rows.push({
          text,
          key: el.closest(".cap")?.dataset.key,
          color,
          opacity,
          x: b.x,
          y: b.y,
          w: b.width,
          h: b.height,
          threshold: size >= 24 || (size >= 18.67 && +css.fontWeight >= 700) ? 3 : 4.5,
        });
      }
    }
    return rows;
  });
  const visible = await page.screenshot({ animations: "disabled" });
  const hidden = await styled(
    page,
    "*{-webkit-text-fill-color:transparent!important;caret-color:transparent!important} svg text{fill:transparent!important}",
    () => page.screenshot({ animations: "disabled" }),
  );
  return page.evaluate(
    async ({ targets, visible, hidden }) => {
      async function load(b64) {
        const img = await createImageBitmap(new Blob([Uint8Array.fromBase64(b64)], { type: "image/png" }));
        const ctx = new OffscreenCanvas(img.width, img.height).getContext("2d", { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        return ctx.getImageData(0, 0, img.width, img.height).data;
      }
      const ink = await load(visible),
        bg = await load(hidden);
      const linear = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      const luminance = ([r, g, b]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
      const results = [];
      for (const t of targets) {
        const rgb = t.color.match(/[\d.]+/g).map(Number);
        const a = (rgb[3] ?? 1) * t.opacity;
        let ratio = Infinity;
        for (let y = Math.floor(t.y); y < Math.ceil(t.y + t.h); y++) {
          for (let x = Math.floor(t.x); x < Math.ceil(t.x + t.w); x++) {
            const i = (y * innerWidth + x) * 4;
            const pixel = [bg[i], bg[i + 1], bg[i + 2]];
            if (!pixel.some((v, j) => Math.abs(ink[i + j] - v) > 8)) continue;
            const l1 = luminance(pixel),
              l2 = luminance(pixel.map((v, j) => rgb[j] * a + v * (1 - a)));
            ratio = Math.min(ratio, (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05));
          }
        }
        results.push({ text: t.text, key: t.key, ratio: Number.isFinite(ratio) ? ratio : 0, threshold: t.threshold });
      }
      return results;
    },
    { targets, visible: visible.toString("base64"), hidden: hidden.toString("base64") },
  );
}
