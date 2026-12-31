import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    environment: "node",
    setupFiles: ["../../scripts/no-network.mjs"],
    include: ["src/**/*.test.ts", "scripts/**/*.test.ts"],
  },
});
