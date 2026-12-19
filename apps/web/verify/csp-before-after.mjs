// Shows that the CSP check is not blind: the same steps are run against
// three builds, each served by `wrangler dev` with the production headers.
//   after   this build (zod jitless)
//   nojit   this source with `jitless: true` turned off in packages/core
//   main    origin/main (Phase 1), with this branch's _headers added
// Before the fix the probe zod runs when it builds a schema is reported as a
// securitypolicyviolation; after it, nothing is.
//
//   node apps/web/verify/csp-before-after.mjs [--out DIR] [--skip-main]
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "vite";
import { serve, webDir } from "./serve.mjs";
import { headersFile } from "../deploy/headers.mjs";

const argv = process.argv.slice(2);
const OUT = path.resolve(argv.includes("--out") ? argv[argv.indexOf("--out") + 1] : process.env.OMNIS_SCRATCH ? path.join(process.env.OMNIS_SCRATCH, "csp") : path.join(tmpdir(), "omnis-csp"));
const repo = path.resolve(webDir, "../..");
const { chromium } = createRequire(path.join(repo, "package.json"))("playwright");
mkdirSync(OUT, { recursive: true });

const builds = { after: path.join(webDir, "dist") };
if (!existsSync(path.join(builds.after, "index.html"))) throw new Error("Build first: pnpm --filter @omnis/web build");

// This source, jitless off
builds.nojit = path.join(OUT, "dist-nojit");
await build({
  root: webDir,
  configFile: path.join(webDir, "vite.config.ts"),
  logLevel: "warn",
  build: { outDir: builds.nojit, emptyOutDir: true },
  plugins: [
    {
      name: "jitless-off",
      enforce: "pre",
      transform(code, id) {
        if (id.endsWith("/packages/core/src/zod.ts")) {
          if (!code.includes("jitless: true")) throw new Error("zod.ts no longer sets jitless: true");
          return code.replace("jitless: true", "jitless: false");
        }
      },
    },
  ],
});

// origin/main, built in a scratch copy
if (!argv.includes("--skip-main")) {
  const src = path.join(OUT, "main-src");
  rmSync(src, { recursive: true, force: true });
  mkdirSync(src, { recursive: true });
  const tar = execFileSync("git", ["-C", repo, "archive", "--format=tar", "origin/main"]);
  execFileSync("tar", ["-x", "-C", src], { input: tar });
  execFileSync("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], { cwd: src, stdio: "ignore" });
  execFileSync("pnpm", ["--filter", "@omnis/web", "build"], { cwd: src, stdio: "ignore" });
  builds.main = path.join(src, "apps/web/dist");
  writeFileSync(path.join(builds.main, "_headers"), headersFile(readdirSync(path.join(builds.main, "assets")).map((f) => "assets/" + f)));
}

const browser = await chromium.launch({ headless: true });
const results = {};
try {
  for (const [name, dist] of Object.entries(builds)) {
    const server = await serve({ dist });
    try {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await ctx.addInitScript(() => {
        window.__csp = [];
        document.addEventListener("securitypolicyviolation", (e) =>
          window.__csp.push({ directive: e.violatedDirective, blocked: e.blockedURI, sample: e.sample, line: e.lineNumber }),
        );
      });
      const page = await ctx.newPage();
      const consoleErrors = [];
      page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
      const res = await page.goto(server.url + "/");
      const csp = res.headers()["content-security-policy"];
      await page.waitForTimeout(500);
      // Parse settings through zod: edit, connect, write
      if (name === "main") {
        await page.selectOption("select[aria-label=tap]", "Esc").catch(() => {});
      } else {
        await page.click('[data-key="0"]');
        await page.click('.pk[data-v="Esc"]');
        await page.click(".band [data-act=connect]");
        await page.click("[data-act=pick]");
        await page.click("[data-act=pickgo]");
        await page.click(".band [data-act=write]");
        await page.waitForTimeout(800);
      }
      const violations = await page.evaluate(() => window.__csp);
      results[name] = { dist, cspHeader: csp, violations: violations.length, samples: violations.slice(0, 3), consoleErrors };
      await ctx.close();
    } finally {
      await server.stop();
    }
    console.log(`${name}: securitypolicyviolation ${results[name].violations}${results[name].samples[0] ? ` (${results[name].samples[0].directive} ${results[name].samples[0].blocked})` : ""}`);
  }
} finally {
  await browser.close();
}
writeFileSync(path.join(OUT, "csp-before-after.json"), JSON.stringify(results, null, 2));
const ok = results.after.violations === 0 && results.nojit.violations > 0 && (!results.main || results.main.violations > 0);
console.log(ok ? "OK: before > 0, after = 0" : "FAIL");
process.exit(ok ? 0 : 1);
