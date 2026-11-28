import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";

// Serve local compiled binary graphs from ./data/ at /data/* without duplicating files into public/
function serveDataDirPlugin(): Plugin {
  const dataDir = path.resolve(__dirname, "data");
  return {
    name: "serve-data-dir",
    configureServer(server) {
      server.middlewares.use("/data", (req, res, next) => {
        const cleanUrl = (req.url ?? "/").split("?")[0];
        const filePath = path.join(dataDir, path.basename(cleanUrl));
        const isBin = filePath.endsWith(".bin");
        const isJson = filePath.endsWith(".json") || filePath.endsWith(".geojson");
        if ((!isBin && !isJson) || !fs.existsSync(filePath)) {
          return next();
        }
        const stat = fs.statSync(filePath);
        res.setHeader("Content-Type", isJson ? "application/json; charset=utf-8" : "application/octet-stream");
        res.setHeader("Content-Length", String(stat.size));
        res.setHeader("Cache-Control", "public, max-age=3600");
        fs.createReadStream(filePath).pipe(res);
      });
    },
  };
}

export default defineConfig({
  plugins: [serveDataDirPlugin()],
  worker: {
    format: "es",
  },
  server: {
    port: 5173,
    strictPort: false,
  },
});
