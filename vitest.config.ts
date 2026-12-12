import { defineConfig } from "vitest/config";

export default defineConfig({
  define: { __TCU_DEV__: "false" },
  test: { include: ["tests/**/*.test.ts"] },
});
