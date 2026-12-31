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
        ["@fontsource-variable/geist", "geist-OFL.txt"],
        ["@fontsource/ibm-plex-mono", "ibm-plex-mono-OFL.txt"],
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
    // Never inline assets as data: URLs; the CSP disallows data: URLs
    assetsInlineLimit: 0,
    // Studio targets browsers with native modulepreload support.
    modulePreload: { polyfill: false },
    // React changes far less often than the studio, so a browser that has
    // been here before keeps it when the studio is updated
    rolldownOptions: {
      output: { codeSplitting: { groups: [{ name: "react", test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/ }] } },
    },
  },
});
