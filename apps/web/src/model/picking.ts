// Render part IDs at CSS pixel centres with the same transforms and depth
// test as the model. A separate, single-sample buffer keeps adjacent IDs
// from blending at the edges. Read it only after a change of geometry.
export function picking(gl: WebGLRenderingContext) {
  const frame = gl.createFramebuffer();
  const depth = gl.createRenderbuffer();
  const color = gl.createTexture();
  let width = 0,
    height = 0;
  let pixels = new Uint8Array();

  function read(w: number, h: number, paint: () => void, narrow: number) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    if (width !== w || height !== h) {
      width = w;
      height = h;
      pixels = new Uint8Array(w * h * 4);
      gl.bindTexture(gl.TEXTURE_2D, color);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    }
    gl.viewport(0, 0, w, h);
    paint();
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    widen(pixels, w, h, narrow);
    return outlines(pixels, w, h);
  }
  return {
    read,
    dispose() {
      gl.deleteFramebuffer(frame);
      gl.deleteRenderbuffer(depth);
      gl.deleteTexture(color);
    },
  };
}

// The drum is 8.4 mm across, less than a finger needs on a small screen. Let
// it take in the bare case beside it, never a pixel of another part.
const ROOM = 28;
export function widen(pixels: Uint8Array, width: number, height: number, id: number) {
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let x0 = 0;
    while (x0 < width && pixels[(row + x0) * 4] !== id) x0++;
    if (x0 === width) continue;
    let x1 = width;
    while (pixels[(row + x1 - 1) * 4] !== id) x1--;
    const free = (x: number) => x >= 0 && x < width && !pixels[(row + x) * 4];
    for (let more = true; more && x1 - x0 < ROOM;) {
      more = false;
      if (free(x0 - 1)) {
        pixels[(row + --x0) * 4] = id;
        more = true;
      }
      if (x1 - x0 < ROOM && free(x1)) {
        pixels[(row + x1++) * 4] = id;
        more = true;
      }
    }
  }
}

// Encode visible runs, including cut-outs, as disjoint SVG path segments.
// WebGL rows start at the bottom. CSS coordinates start at the top.
function outlines(pixels: Uint8Array, width: number, height: number) {
  const spans = new Map<number, number[]>();
  for (let y = 0; y < height; y++) {
    const row = (height - 1 - y) * width;
    for (let x = 0; x < width;) {
      const start = x;
      const id = pixels[(row + x++) * 4];
      if (!id) continue;
      while (x < width && pixels[(row + x) * 4] === id) x++;
      if (!spans.has(id)) spans.set(id, []);
      spans.get(id)!.push(start, x, y);
    }
  }
  return spans;
}

export function clip(node: HTMLElement, x: number, y: number, runs: number[], centreOnBounds: boolean) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < runs.length; i += 3) {
    x0 = Math.min(x0, runs[i]);
    x1 = Math.max(x1, runs[i + 1]);
    y0 = Math.min(y0, runs[i + 2]);
    y1 = Math.max(y1, runs[i + 2] + 1);
  }
  // Keep legends on their dishes. The drum has no legend, and its crown
  // projects near the edge of the visible teeth in oblique views.
  if (centreOnBounds && runs.length) {
    x = (x0 + x1) / 2;
    y = (y0 + y1) / 2;
  }
  // The camera must also expose 24 × 24 actual pixels of each key. Never pad
  // the depth mask over another key or across a chamfer to meet that size.
  const halfTarget = 24 / 2;
  const left = Math.floor(x - Math.max(halfTarget, x - x0, x1 - x)),
    top = Math.floor(y - Math.max(halfTarget, y - y0, y1 - y));
  node.style.width = 2 * (x - left) + "px";
  node.style.height = 2 * (y - top) + "px";
  let path = "";
  for (let i = 0; i < runs.length; i += 3) {
    const length = runs[i + 1] - runs[i];
    path += `M${runs[i] - left} ${runs[i + 2] - top}h${length}v1h-${length}Z`;
  }
  node.style.clipPath = path ? `path("${path}")` : "inset(50%)";
  return [x, y];
}
