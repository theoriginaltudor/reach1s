import path from "node:path";
import { defineConfig } from "vite";
import { reachDataPlugin } from "../../scripts/vite-data-plugin.ts";
import { housesRefreshPlugin } from "../../scripts/vite-houses-refresh.ts";

export default defineConfig({
  plugins: [
    reachDataPlugin({
      dataDir: path.resolve(__dirname, "../../data"),
      dataFiles: [
        "denmark-car.bin",
        "denmark-facilities.json",
        "denmark-schools.json",
        "denmark-income.geojson",
        "denmark-avoid-areas.json",
        "denmark-houses.json",
        "denmark-green.bin",
        "denmark-transit.bin",
      ],
    }),
    // Nightly Boligsiden refresh of data/denmark-houses.json while the server runs.
    housesRefreshPlugin({ repoRoot: path.resolve(__dirname, "../..") }),
  ],
  worker: {
    format: "es",
  },
  server: {
    port: 5175,
    strictPort: false,
  },
});
