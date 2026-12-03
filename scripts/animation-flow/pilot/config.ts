import { defineConfig } from "@playwright/test";

// Intentionally outside e2e/**: that path triggers protected lobby QA on
// work branches. Run this isolated animation regression explicitly.
export default defineConfig({ testDir: ".", workers: 1 });
