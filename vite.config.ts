import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 5183, strictPort: true, watch: { ignored: ["**/src-tauri/**", "**/target/**"] } },
  build: { target: "safari16" },
  // 測試一律從中文開始，不跟著跑測試的電腦
  // 隨機測試跑幾百次，慢的機器要十幾秒；時限只用來擋真的卡死
  test: { setupFiles: ["tests/setup.ts"], testTimeout: 60_000 },
});
