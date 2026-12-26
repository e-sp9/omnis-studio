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

  function read(w: number, h: number, paint: () => void) {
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

export function clip(node: HTMLElement, x: number, y: number, runs: number[]) {
  let halfW = 12,
    halfH = 12;
  for (let i = 0; i < runs.length; i += 3) {
    halfW = Math.max(halfW, x - runs[i], runs[i + 1] - x);
    halfH = Math.max(halfH, y - runs[i + 2], runs[i + 2] + 1 - y);
  }
  // Keep the button centred on the dish, even when the visible silhouette
  // includes a side wall or a neighbour occludes part of the face.
  const left = Math.floor(x - halfW),
    top = Math.floor(y - halfH);
  node.style.width = 2 * (x - left) + "px";
  node.style.height = 2 * (y - top) + "px";
  let path = "";
  for (let i = 0; i < runs.length; i += 3) {
    const length = runs[i + 1] - runs[i];
    path += `M${runs[i] - left} ${runs[i + 2] - top}h${length}v1h-${length}Z`;
  }
  node.style.clipPath = path ? `path("${path}")` : "inset(50%)";
}
