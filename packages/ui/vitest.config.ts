import { defineConfig } from "vitest/config";

// ui.css and proof.css are imported by the components; tests only need markup
export default defineConfig({ test: { css: false } });
