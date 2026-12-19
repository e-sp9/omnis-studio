import { defineConfig } from "vitest/config";

// The CSS is imported by main.tsx only; tests render markup
export default defineConfig({ test: { css: false } });
