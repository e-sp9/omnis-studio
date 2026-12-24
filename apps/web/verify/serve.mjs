// Serve a build with the production configuration: `wrangler dev` running
// workerd locally, reading the same wrangler.jsonc and the dist/_headers
// that the build wrote. Ports are picked free so running servers are left alone.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.unref();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

// JSONC without comments; strings are copied untouched
export function readJsonc(file) {
  const src = readFileSync(file, "utf8");
  let out = "",
    i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '"') {
      let j = i + 1;
      while (src[j] !== '"') j += src[j] === "\\" ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
    } else if (src.startsWith("//", i)) i = src.indexOf("\n", i) === -1 ? src.length : src.indexOf("\n", i);
    else if (src.startsWith("/*", i)) i = src.indexOf("*/", i) + 2;
    else out += src[i++];
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

// dist: absolute path of the build to serve. The real config is used as is
// for apps/web/dist; any other build gets a copy of it with only the
// directory changed.
export async function serve({ dist = path.join(webDir, "dist"), log = () => {} } = {}) {
  const port = await freePort(),
    inspector = await freePort();
  let config = path.join(webDir, "wrangler.jsonc");
  if (path.resolve(dist) !== path.join(webDir, "dist")) {
    const c = readJsonc(config);
    delete c.$schema;
    c.assets.directory = path.resolve(dist);
    const dir = mkdtempSync(path.join(process.env.OMNIS_SCRATCH ?? tmpdir(), "omnis-wrangler-"));
    config = path.join(dir, "wrangler.json");
    writeFileSync(config, JSON.stringify(c, null, 2));
  }
  const bin = path.join(webDir, "node_modules", ".bin", "wrangler");
  const child = spawn(bin, ["dev", "-c", config, "--port", String(port), "--inspector-port", String(inspector), "--ip", "127.0.0.1", "--log-level", "warn"], {
    cwd: webDir,
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true", CI: "1" },
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (d) => (output += d));
  child.stderr.on("data", (d) => (output += d));
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url + "/");
      if (r.ok) break;
    } catch {
      /* not up yet */
    }
    if (child.exitCode !== null || i > 120) throw new Error(`wrangler dev did not start:\n${output}`);
    await new Promise((r) => setTimeout(r, 250));
  }
  log(`wrangler dev ${url} (pid ${child.pid}, inspector ${inspector})`);
  return {
    url,
    output: () => output,
    stop: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once("exit", () => resolve());
        try {
          process.kill(-child.pid, "SIGTERM");
        } catch {
          child.kill("SIGTERM");
        }
        setTimeout(() => {
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {
            /* gone */
          }
          resolve();
        }, 4000).unref();
      }),
  };
}
