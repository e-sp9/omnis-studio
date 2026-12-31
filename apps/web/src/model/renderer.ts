import { PHONE, TIGHT, type Pose } from "./camera";
import modelUrl from "./rev0.bin?url";
import { clip, picking } from "./picking";
import { dial, keys, macroOffset } from "@omnis/core";

// REV.0 in mm, +Y away from the typist, +Z up. See /licenses/omnis-rev0.txt.
// Meshes: gzip JSON, little-endian Q8 positions, snorm8 normals, uint16 triangles.
// Assembly transforms are column-major, including the reflected right deck.
type Side = "left" | "right";
type Part = {
  name: string;
  side: Side;
  id: number;
  kind: "switch" | "body" | "plate" | "trim" | "key" | "lamp" | "ball" | "dial";
  pos: number[];
  rot: number[];
};
type Model = {
  heights: Record<string, number>;
  stl: Record<string, string>;
  meshes: Record<string, [string, string, string]>;
  parts: Part[];
};
const decode = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export async function unpack(response: Response): Promise<Model> {
  if (!response.ok || !response.body) throw Error("REV.0 model unavailable");
  const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).json();
}
export type Target = number | "dial" | "ball";
export type Params = {
  pose: Pose;
  // Red and pressed in
  selected: readonly Target[];
  // Red where they stand
  marked: readonly number[];
  // Pressed in, without a colour: keys that keep a layer open
  held: readonly number[];
  white: boolean;
  lit: boolean;
  press: number;
  active: Side | null;
  hover: Target | null;
};
const vertex = `
attribute vec3 position, normal;
uniform mat3 rotation;
uniform vec3 origin;
uniform vec3 scale;
varying vec3 n,local;
void main(){
  local=position/256.;
  n=rotation*normal;
  gl_Position=vec4((rotation*local+origin)*scale,1.);
}`;
const fragment = `
precision highp float;
varying vec3 n,local;
uniform vec3 pigment;
uniform float material;

void main(){
  if(material<0.){gl_FragColor=vec4(pigment,1.);return;}
  vec3 N=normalize(n);
  vec3 L=normalize(vec3(-.18,.62,.92));
  float sky=.5+.5*N.y;
  float key=max(0.,dot(N,L));
  float rim=pow(max(0.,1.-N.z),3.);
  float highlight=pow(max(0.,dot(normalize(L+vec3(0,0,1)),N)),26.);
  float diffuse=.48+sky*.19+.41*key;
  vec3 color=pigment*diffuse+vec3(.055*highlight+.048*rim);
  if(material==1.){
    float edge=smoothstep(5.,8.4,local.z);
    color*=.49+.51*edge;
  }else if(material==2.){
    vec3 r=reflect(vec3(0.,0.,-1.),N);
    vec2 panel=mat2(.92,.39,-.39,.92)*(N.xy-vec2(-.35,.23));
    float box=1.-smoothstep(.095,.19,max(abs(panel.x)*.74,abs(panel.y)));
    float soft=pow(max(0.,dot(N,normalize(vec3(-.45,.38,.9)))),10.);
    color=vec3(.082,.088,.102)+vec3(.098*sky+.134*soft+.24*box+.2*rim+.035*N.z);
    color+=.1*smoothstep(.97,1.,dot(r,normalize(vec3(.9,.42,.1))));
    color*=.55+.45*smoothstep(.1,.68,N.z);
  }else if(material==3.) color=pigment;
  else if(material==4.) color*=(.91+.09*sky)*(.80+.20*smoothstep(0.,23.,local.z));
  else if(material==5.) color*=.44+.56*smoothstep(3.4,6.5,local.z);
  else if(material==6.) color*=.48+.52*(1.-smoothstep(.4,4.,local.z));
  float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005838))))-.5;
  gl_FragColor=vec4(color+grain*.018,1.);
}`;
const rad = (deg: number) => (deg * Math.PI) / 180;
function program(gl: WebGLRenderingContext) {
  const p = gl.createProgram()!;
  function attach(kind: number, code: string) {
    const shader = gl.createShader(kind)!;
    gl.shaderSource(shader, code);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader) ?? "GLSL");
    gl.attachShader(p, shader);
    gl.deleteShader(shader);
  }
  attach(gl.VERTEX_SHADER, vertex);
  attach(gl.FRAGMENT_SHADER, fragment);
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error("WebGL");
  gl.useProgram(p);
  return p;
}
export async function renderer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl", { alpha: true, antialias: true, preserveDrawingBuffer: false });
  if (!gl) throw Error("WebGL");
  const { meshes, parts, heights } = await unpack(
    await fetch(modelUrl, { signal: AbortSignal.timeout(10_000) }),
  );
  const bezel = parts.find((part) => part.name === "right_ball_bezel")!;
  const frame = parts.find((part) => part.name === "left_control_frame")!;
  const ball = parts.find((part) => part.kind === "ball")!;
  const wheel = parts.find((part) => part.kind === "dial")!;
  // Local +Y points out of the module, +Z runs along the drum axis.
  const rim = wheel.pos.map(
    (v, i) => v + (wheel.rot[i + 3] * dial.diameter) / 2 + (wheel.rot[i + 6] * dial.width) / 2,
  );
  const aperture = bezel.pos.map((v, i) => v - ball.pos[i]) as [number, number, number];
  const p = program(gl);
  const uniform = (name: string) => gl.getUniformLocation(p, name);
  const origin = uniform("origin"),
    rotation = uniform("rotation"),
    scale = uniform("scale"),
    pigment = uniform("pigment"),
    material = uniform("material");
  const position = gl.getAttribLocation(p, "position"),
    normal = gl.getAttribLocation(p, "normal");
  gl.enableVertexAttribArray(position);
  gl.enableVertexAttribArray(normal);
  gl.enable(gl.DEPTH_TEST);
  const buffers: WebGLBuffer[] = [];
  function upload(a: string, mode: number) {
    const buf = gl!.createBuffer()!;
    buffers.push(buf);
    gl!.bindBuffer(mode, buf);
    const bytes = decode(a);
    gl!.bufferData(mode, bytes, gl!.STATIC_DRAW);
    return { buf, length: bytes.length };
  }
  const models = Object.fromEntries(
    Object.entries(meshes).map(([name, [v, n, f]]) => [
      name,
      {
        points: upload(v, gl.ARRAY_BUFFER),
        normals: upload(n, gl.ARRAY_BUFFER),
        indices: upload(f, gl.ELEMENT_ARRAY_BUFFER),
      },
    ]),
  );
  const hit = picking(gl);
  const drum = parts.indexOf(wheel) + 1;
  let clipped = "";
  function draw({ pose, selected, marked, held, white, lit, press, active, hover }: Params, area: HTMLElement) {
    if (!gl) return;
    const width = area.clientWidth,
      height = area.clientHeight;
    if (!width || !height) return;
    const ratio = Math.min(devicePixelRatio, 2);
    const w = Math.round(width * ratio),
      h = Math.round(height * ratio);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    const tight = width < TIGHT;
    const close = Math.abs(pose.pan);
    // At the detail angle each shell spans 124 × 99 mm, including the top
    // row behind the slope. Leave a margin on narrow screens too.
    // On a phone that is no larger than the whole keyboard was: there the
    // 61 mm surround fills the picture.
    const detailScale = width < PHONE ? Math.min(width / 84, height / 76) : Math.min(width / 132, height / 108);
    // Without much room the two 115 mm shells stand side by side with only
    // their shadows between them, so that every key stays large enough.
    const boardScale = tight ? Math.min(width / 231, height / 126) : Math.min(width / 274, height / 147);
    const mm = (1 - close) * boardScale + close * detailScale;
    const cp = Math.cos(rad(pose.pitch)),
      sp = Math.sin(rad(pose.pitch));
    gl.uniform3f(scale, (2 * mm) / width, (2 * mm) / height, -0.003);
    const geometry = JSON.stringify([width, height, pose, selected, held, press]);
    const interactive =
      !area.classList.contains("updating") && (!area.classList.contains("inspect") || pose.pan === 1);
    const refresh =
      interactive &&
      (geometry !== clipped || !area.querySelector<HTMLElement>(".cap")?.style.clipPath);
    const paths = refresh ? hit.read(width, height, () => paint(true), drum) : null;
    if (!interactive) clipped = "";
    if (refresh) clipped = geometry;
    gl.viewport(0, 0, w, h);
    paint(false);
    area.dataset.settled = "true";

    function paint(ids: boolean) {
      if (!gl) return;
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      for (const [index, part] of parts.entries()) {
        const { kind, id, side, name, rot, pos } = part;
        const sign = side === "left" ? 1 : -1;
        if (pose.pan * sign < -0.97) continue;
        const yaw = rad(-sign * pose.spread);
        const c = Math.cos(yaw),
          s = Math.sin(yaw);
        function rotate(x: number, y: number, z: number) {
          const v = s * x + c * y;
          return [c * x - s * y, cp * v + sp * z, -sp * v + cp * z];
        }
        const r = [
          ...rotate(rot[0], rot[1], rot[2]),
          ...rotate(rot[3], rot[4], rot[5]),
          ...rotate(rot[6], rot[7], rot[8]),
        ];
        const o = rotate(pos[0] - sign * 54, pos[1] + 4, pos[2] - 43);
        // Frame the entire surround and the slope behind it. Only the
        // picking overlay follows the off-centre crown of the drum.
        const aim = side === "left" ? frame.pos : bezel.pos;
        const centre = rotate(aim[0] - sign * 54, aim[1] + 4, aim[2] - 43);
        o[0] -= sign * (tight ? 57.5 : 65) * (1 - pose.pan * sign) + centre[0] * close;
        o[1] -= tight ? 2 : (centre[1] + 2) * close;
        const target = kind === "key" ? id : kind === "ball" || kind === "dial" ? kind : null;
        const focus = target !== null && selected.includes(target);
        const down = kind === "key" && (focus || held.includes(id));
        if (down) for (let i = 0; i < 3; i++) o[i] -= r[i + 6] * press;
        if (!ids && target !== null && (paths || !clipped)) {
          const node = area.querySelector<HTMLElement>(`[data-part="${target}"]`);
          if (node) {
            const z = heights[name] ?? 0;
            // Aim the overlay at the bezel aperture, not the buried sphere centre.
            const offset =
              target === "ball"
                ? rotate(...aperture)
                : target === "dial"
                  ? rotate(rim[0] - pos[0], rim[1] - pos[1], rim[2] - pos[2])
                  : name === "macro"
                    ? [-macroOffset * r[3], -macroOffset * r[4]]
                    : [0, 0];
            let x = width / 2 + (o[0] + r[6] * z + offset[0]) * mm,
              y = height / 2 - (o[1] + r[7] * z + offset[1]) * mm;
            if (paths) {
              [x, y] = clip(node, x, y, paths.get(index + 1) ?? [], target === "dial");
            } else {
              node.style.clipPath = "none";
              node.style.width = (target === "ball" ? 45 : target === "dial" ? dial.width : keys[target].width) * mm + "px";
              node.style.height =
                (target === "ball" ? 45 : target === "dial" ? dial.diameter : keys[target].depth) * mm + "px";
            }
            node.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%)`;
          }
        }
        if (ids) {
          gl.uniform1f(material, -1);
          gl.uniform3f(pigment, target === null ? 0 : (index + 1) / 255, 0, 0);
        } else {
          const cap = kind === "key";
          const red =
            ((focus || marked.includes(id)) && cap) || (kind === "lamp" && (lit || active === side)) || (kind === "dial" && focus);
          const dark = kind === "dial" || kind === "lamp" || kind === "switch";
          let tone = dark
            ? kind === "dial"
              ? 0.37
              : 0.12
            : white
              ? cap
                ? 0.932
                : kind === "trim"
                  ? 0.89
                  : 0.85
              : cap
                ? 0.335
                : kind === "trim"
                  ? 0.28
                  : 0.263;
          if (white && cap && keys[id].plane === "corner") tone += 0.08;
          if (target !== null && target === hover) tone += white ? 0.04 : 0.041;
          const color = red
            ? [0.81, 0.065, 0.098]
            : white && !dark
              ? [tone, tone * 0.997, tone * 0.964]
              : [tone * 0.97, tone, tone * 1.054];
          gl.uniform3fv(pigment, color);
          gl.uniform1f(
            material,
            cap
              ? 1
              : kind === "ball"
                ? 2
                : kind === "lamp"
                  ? 3
                  : kind === "plate"
                    ? 5
                    : kind === "trim"
                      ? 6
                      : 4,
          );
        }
        gl.uniform3fv(origin, o);
        gl.uniformMatrix3fv(rotation, false, r);
        const mesh = models[name];
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.points.buf);
        gl.vertexAttribPointer(position, 3, gl.SHORT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.normals.buf);
        gl.vertexAttribPointer(normal, 3, gl.BYTE, true, 0, 0);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.indices.buf);
        gl.drawElements(gl.TRIANGLES, mesh.indices.length / 2, gl.UNSIGNED_SHORT, 0);
      }
    }
  }
  return {
    draw,
    dispose() {
      buffers.forEach((b) => gl.deleteBuffer(b));
      hit.dispose();
      gl.deleteProgram(p);
    },
  };
}
