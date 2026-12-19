import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { defineConfig, type Plugin } from "vite";
import { headersFile } from "./deploy/headers.mjs";

const require = createRequire(import.meta.url);

// Writes dist/_headers and the font licences next to the build
function deployFiles(): Plugin {
  return {
    name: "omnis-deploy-files",
    apply: "build",
    generateBundle(_, bundle) {
      this.emitFile({ type: "asset", fileName: "_headers", source: headersFile(Object.keys(bundle)) });
      for (const [pkg, name] of [
        ["@fontsource-variable/jost", "jost-OFL.txt"],
        ["@fontsource/share-tech-mono", "share-tech-mono-OFL.txt"],
      ])
        this.emitFile({
          type: "asset",
          fileName: `licenses/${name}`,
          source: readFileSync(require.resolve(`${pkg}/LICENSE`)),
        });
    },
  };
}

export default defineConfig({
  plugins: [deployFiles()],
  build: {
    // Never inline assets as data: URLs; the CSP allows files from this site only
    assetsInlineLimit: 0,
    // The polyfill fetches preloads with fetch(), which the CSP does not
    // allow (no connect-src). Every browser that can run the studio
    // supports modulepreload natively.
    modulePreload: { polyfill: false },
  },
});
