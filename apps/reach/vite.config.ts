import path from "node:path";
import { defineConfig } from "vite";
import { reachDataPlugin } from "../../scripts/vite-data-plugin.ts";

export default defineConfig({
  plugins: [
    reachDataPlugin({
      dataDir: path.resolve(__dirname, "../../data"),
      dataFiles: ["denmark-car.bin"],
    }),
  ],
  worker: {
    format: "es",
  },
  server: {
    port: 5173,
    strictPort: false,
  },
});
