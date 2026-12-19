import { defineConfig } from "vitest/config";

// The components import no CSS (the apps do); tests only need markup
export default defineConfig({ test: { css: false } });
