// Static check of a build against the CSP in deploy/headers.mjs.
// Runtime events miss things that never load (an unused font subset, an
// icon that is not shown), so every file in dist is read and every inline
// script or style, style attribute, data: URL and outside origin is listed
// and matched against the directive that governs it.
// Usage: node verify/audit-dist.mjs [dist]
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { csp, headersFile } from "../deploy/headers.mjs";

const policy = Object.fromEntries(csp.map(([name, values]) => [name, values]));
const allowed = (directive) => policy[directive] ?? policy["default-src"];

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

// A URL is fine for a directive if it is same-origin (relative or rooted)
// and the directive allows 'self', or its scheme/origin is listed.
function permits(directive, url) {
  const list = allowed(directive);
  if (url.startsWith("//")) return false;
  if (/^data:/i.test(url)) return list.includes("data:");
  if (/^blob:/i.test(url)) return list.includes("blob:");
  if (/^https?:/i.test(url)) return list.some((v) => v !== "'self'" && v !== "'none'" && url.startsWith(v.replace(/\*$/, "")));
  return list.includes("'self'");
}

export function auditDist(dist) {
  const files = walk(dist);
  const rel = (f) => path.relative(dist, f);
  const findings = { inline: [], resources: [], external: [], problems: [], notes: [] };
  const headers = path.join(dist, "_headers");
  if (!existsSync(headers) || readFileSync(headers, "utf8") !== headersFile(files.map(rel)))
    findings.problems.push("_headers does not match the production policy and asset list");
  const models = files.filter((f) => /^assets\/rev0-[\w-]+\.bin$/.test(rel(f)));
  if (models.length !== 1 || !readFileSync(models[0]).equals(readFileSync(new URL("../src/model/rev0.bin", import.meta.url))))
    findings.problems.push("Expected one unmodified, hashed REV.0 model");
  for (const license of ["geist-OFL.txt", "ibm-plex-mono-OFL.txt", "omnis-rev0.txt"]) {
    if (!existsSync(path.join(dist, "licenses", license))) findings.problems.push(`Missing licence: ${license}`);
  }
  const resource = (file, directive, url) => {
    const ok = permits(directive, url);
    findings.resources.push({ file: rel(file), directive, url: url.length > 80 ? url.slice(0, 80) + "…" : url, ok });
    if (!ok) findings.problems.push(`${rel(file)}: ${directive} does not allow ${url.slice(0, 80)}`);
    if (ok && !/^(https?:|data:|blob:)/.test(url)) {
      const target = path.join(dist, url.startsWith("/") ? url : path.join(path.dirname(rel(file)), url)).split(/[?#]/)[0];
      if (!existsSync(target)) findings.problems.push(`${rel(file)}: ${url} is not in dist`);
    }
  };
  for (const f of files) {
    const text = /\.(html|css|js|mjs|svg|txt|json|webmanifest)$|_headers$/.test(f) ? readFileSync(f, "utf8") : null;
    if (text === null) continue;
    if (f.endsWith(".html")) {
      for (const m of text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
        const src = /\bsrc=["']([^"']+)/.exec(m[1])?.[1];
        if (src) resource(f, "script-src", src);
        else if (m[2].trim()) {
          findings.inline.push({ file: rel(f), kind: "script", text: m[2].trim().slice(0, 60) });
          findings.problems.push(`${rel(f)}: inline <script>`);
        }
      }
      for (const m of text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
        findings.inline.push({ file: rel(f), kind: "style element", text: m[1].trim().slice(0, 60) });
        findings.problems.push(`${rel(f)}: inline <style>`);
      }
      for (const m of text.matchAll(/\sstyle=["']([^"']*)/gi)) {
        findings.inline.push({ file: rel(f), kind: "style attribute", text: m[1] });
        findings.problems.push(`${rel(f)}: style attribute`);
      }
      for (const m of text.matchAll(/\son[a-z]+=["']/gi)) findings.problems.push(`${rel(f)}: inline event handler ${m[0].trim()}`);
      for (const m of text.matchAll(/<link\b([^>]*)>/gi)) {
        const href = /\bhref=["']([^"']+)/.exec(m[1])?.[1],
          relAttr = /\brel=["']([^"']+)/.exec(m[1])?.[1] ?? "";
        if (!href) continue;
        const d = /stylesheet/.test(relAttr) ? "style-src" : /icon/.test(relAttr) ? "img-src" : /modulepreload|preload/.test(relAttr) ? "script-src" : /manifest/.test(relAttr) ? "manifest-src" : null;
        if (d) resource(f, d, href);
        else if (/preconnect|dns-prefetch/.test(relAttr)) findings.external.push({ file: rel(f), url: href, use: relAttr });
      }
      for (const m of text.matchAll(/<(img|source|video|audio|iframe|object|embed)\b[^>]*\bsrc=["']([^"']+)/gi))
        resource(f, m[1] === "iframe" ? "frame-src" : m[1] === "object" || m[1] === "embed" ? "object-src" : "img-src", m[2]);
      for (const m of text.matchAll(/\bhref=["'](https?:[^"']+)/gi)) findings.external.push({ file: rel(f), url: m[1], use: "link (navigation, not loaded)" });
      if (/javascript:/i.test(text)) findings.problems.push(`${rel(f)}: javascript: URL`);
    }
    if (f.endsWith(".css")) {
      for (const m of text.matchAll(/@import\s+(?:url\()?["']?([^"')\s;]+)/gi)) resource(f, "style-src", m[1]);
      for (const m of text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) {
        const url = m[1];
        if (url.startsWith("#")) continue;
        const d = /\.(woff2?|ttf|otf)([?#]|$)/i.test(url) ? "font-src" : "img-src";
        resource(f, d, url);
      }
    }
    if (f.endsWith(".svg")) {
      if (/<script|\son[a-z]+=|href=["']https?:/i.test(text)) findings.problems.push(`${rel(f)}: script or outside reference in SVG`);
    }
    if (/\.(m?js)$/.test(f)) {
      if (statSync(f).size > 500000) findings.problems.push(`${rel(f)} exceeds 500 kB`);
      for (const m of text.matchAll(/["'`]([^"'`\s]+\.bin)["'`]/g)) resource(f, "connect-src", m[1]);
      for (const m of text.matchAll(/["'`](data:[a-z]+\/[a-z0-9.+-]+[;,][^"'`]{0,40})/gi)) {
        findings.inline.push({ file: rel(f), kind: "data: URL in script", text: m[1] });
        findings.problems.push(`${rel(f)}: data: URL string ${m[1].slice(0, 40)}`);
      }
      const origins = new Map();
      for (const m of text.matchAll(/https?:\/\/[a-z0-9.-]+(?::\d+)?/gi)) origins.set(m[0], (origins.get(m[0]) ?? 0) + 1);
      for (const [url, n] of origins) findings.external.push({ file: rel(f), url, use: `string in script (${n})` });
      for (const m of text.matchAll(/\bfetch\(|\bXMLHttpRequest\b|\bWebSocket\(|\bEventSource\(|\bsendBeacon\(/g))
        if (m[0] !== "fetch(" || !rel(f).startsWith("assets/renderer-")) findings.problems.push(`${rel(f)}: unexpected network API ${m[0]}`);
      if (/\beval\(/.test(text)) findings.notes.push(`${rel(f)}: eval( appears`);
      if (/=Function\b|new Function\b/.test(text)) findings.notes.push(`${rel(f)}: Function constructor appears (zod's compiler; jitless keeps it unused, see the runtime check)`);
    }
  }
  const requests = findings.resources.filter((r) => r.directive === "connect-src");
  if (requests.length !== 1 || !models.some((f) => "/" + rel(f) === requests[0].url))
    findings.problems.push("Expected one same-origin REV.0 model URL");
  return findings;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dist = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist"));
  const r = auditDist(dist);
  const byDir = {};
  for (const x of r.resources) byDir[x.directive] = (byDir[x.directive] ?? 0) + 1;
  console.log(`dist ${dist}`);
  console.log(`resources checked: ${JSON.stringify(byDir)}`);
  console.log(`inline code or styles: ${r.inline.length}`);
  console.log(`outside origins (links and strings, nothing loaded from them): ${[...new Set(r.external.map((e) => e.url))].join(", ") || "none"}`);
  for (const n of r.notes) console.log(`note: ${n}`);
  for (const p of r.problems) console.log(`PROBLEM: ${p}`);
  console.log(r.problems.length ? `FAIL ${r.problems.length}` : "OK 0 problems");
  process.exit(r.problems.length ? 1 : 0);
}
