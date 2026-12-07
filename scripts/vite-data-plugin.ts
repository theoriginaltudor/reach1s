import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import type { Plugin } from "vite";

function serveFromDir(dataDir: string) {
  return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const cleanUrl = (req.url ?? "/").split("?")[0];
    const filePath = path.join(dataDir, path.basename(cleanUrl));
    const isBin = filePath.endsWith(".bin");
    const isJson = filePath.endsWith(".json") || filePath.endsWith(".geojson");
    if ((!isBin && !isJson) || !fs.existsSync(filePath)) {
      return next();
    }
    // Open once and stat the descriptor, so Content-Length and the bytes sent come from
    // the same file even if a refresh swaps it (os.replace) mid-request.
    const fd = fs.openSync(filePath, "r");
    const stat = fs.fstatSync(fd);
    res.setHeader("Content-Type", isJson ? "application/json; charset=utf-8" : "application/octet-stream");
    res.setHeader("Content-Length", String(stat.size));
    // JSON can change under a running server (nightly listings refresh): revalidate it.
    // The binaries only change with a full data rebuild.
    res.setHeader("Cache-Control", isJson ? "no-cache" : "public, max-age=3600");
    res.setHeader("Last-Modified", stat.mtime.toUTCString());
    fs.createReadStream("", { fd }).pipe(res);
  };
}

export function reachDataPlugin(options: { dataDir: string; dataFiles: readonly string[] }): Plugin {
  let outDir = "dist";
  return {
    name: "reach-data-plugin",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use("/data", serveFromDir(options.dataDir));
    },
    configurePreviewServer(server) {
      server.middlewares.use("/data", serveFromDir(options.dataDir));
    },
    closeBundle() {
      if (process.env.COPY_DATA !== "1") return;
      const destDir = path.join(outDir, "data");
      fs.mkdirSync(destDir, { recursive: true });
      for (const file of options.dataFiles) {
        const src = path.join(options.dataDir, file);
        if (!fs.existsSync(src)) {
          console.warn(`[reach-data-plugin] Missing data file for staging: ${src}`);
          continue;
        }
        fs.copyFileSync(src, path.join(destDir, file));
      }
    },
  };
}
