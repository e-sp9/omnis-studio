import path from "node:path";
import { build } from "vite";
import { webDir } from "./serve.mjs";

// The page script that plugs in the keyboard of keyboard-entry.ts
export async function fakeKeyboard() {
  const { output } = (
    await build({
      configFile: false,
      root: webDir,
      logLevel: "error",
      publicDir: false,
      build: { write: false, minify: false, lib: { entry: path.join(webDir, "verify/keyboard-entry.ts"), formats: ["iife"], name: "keyboard" } },
    })
  ).flat()[0];
  return output[0].code;
}
