import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { defineConfig, type Plugin } from "vite";

const require = createRequire(import.meta.url);

// The font licences, next to the fonts in the app bundle (SIL OFL 1.1)
function licences(): Plugin {
  return {
    name: "omnis-font-licences",
    apply: "build",
    generateBundle() {
      for (const [pkg, name] of [
        ["@fontsource-variable/jost", "jost-OFL.txt"],
        ["@fontsource/share-tech-mono", "share-tech-mono-OFL.txt"],
      ])
        this.emitFile({ type: "asset", fileName: `licenses/${name}`, source: readFileSync(require.resolve(`${pkg}/LICENSE`)) });
    },
  };
}

export default defineConfig({
  plugins: [licences()],
  build: {
    // Never inline assets as data: URLs; fonts and the grain texture are files
    assetsInlineLimit: 0,
    // The preload polyfill uses fetch(); the CSP only allows the IPC origin
    modulePreload: { polyfill: false },
  },
});
