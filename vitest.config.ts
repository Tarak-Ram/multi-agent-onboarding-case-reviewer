import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["{packages,server,web}/**/src/**/*.test.{ts,tsx}"] }
});
