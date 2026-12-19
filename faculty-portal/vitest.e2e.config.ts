import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/** Browser tests: they build the app in mock mode, serve it, and drive Chrome. Run with `npm run test:e2e`. */
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { environment: "node", include: ["e2e/**/*.e2e.ts"], testTimeout: 60_000, hookTimeout: 420_000, fileParallelism: false },
});
