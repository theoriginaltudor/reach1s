import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Logger, Plugin } from "vite";

export interface HousesRefreshOptions {
  /** Repo root: holds `tools/build-livability.py` and `data/`. */
  repoRoot: string;
  /** Local hour (0–23) for the nightly run. Default 3. */
  hour?: number;
  /** On start, refresh right away when the file is older than this. Default 20 h. */
  maxAgeHours?: number;
}

const HOUSES_FILE = "data/denmark-houses.json";
const TAG = "[houses-refresh]";
/** How often to compare the wall clock with the next run time. */
const CHECK_EVERY_MS = 5 * 60_000;

/**
 * Keeps `data/denmark-houses.json` (a Boligsiden snapshot) fresh while a dev or preview
 * server runs: once at startup if the file is stale, then every night at `hour`.
 * Runs `tools/build-livability.py --houses-only`, which swaps the file atomically and
 * keeps the old one if the fetch looks broken. Opt out with `HOUSES_REFRESH=0`.
 * Open pages keep the listings they loaded; the next page load gets the new ones.
 */
export function housesRefreshPlugin(options: HousesRefreshOptions): Plugin {
  const hour = options.hour ?? 3;
  const maxAgeMs = (options.maxAgeHours ?? 20) * 3_600_000;
  const housesPath = path.join(options.repoRoot, HOUSES_FILE);
  const script = path.join(options.repoRoot, "tools/build-livability.py");

  let timer: NodeJS.Timeout | null = null;
  let child: ChildProcess | null = null;
  let started = false;
  let nextRunAt = 0;

  function nextRunAfter(now: Date): number {
    const next = new Date(now);
    next.setHours(hour, 0, 0, 0);
    if (next <= now) next.setDate(next.getDate() + 1);
    return next.getTime();
  }

  function fileAgeMs(): number {
    try {
      return Date.now() - fs.statSync(housesPath).mtimeMs;
    } catch {
      return Number.POSITIVE_INFINITY;
    }
  }

  function refresh(logger: Logger, reason: string): void {
    if (child) return;
    const t0 = Date.now();
    logger.info(`${TAG} refreshing home listings from Boligsiden (${reason})…`, { timestamp: true });
    const proc = spawn("python3", [script, "--houses-only"], { cwd: options.repoRoot });
    child = proc;
    let tail = "";
    const keepTail = (chunk: Buffer) => {
      tail = (tail + chunk.toString()).slice(-2000);
    };
    proc.stdout?.on("data", keepTail);
    proc.stderr?.on("data", keepTail);
    proc.on("error", (err) => {
      child = null;
      logger.warn(`${TAG} could not start python3: ${err.message}`, { timestamp: true });
    });
    proc.on("close", (code, signal) => {
      child = null;
      if (signal) return; // stopped with the server; the next start re-checks staleness
      const secs = Math.round((Date.now() - t0) / 1000);
      const last = tail.trim().split("\n").pop() ?? "";
      if (code === 0) {
        logger.info(`${TAG} done in ${secs}s. ${last.replace("[build-livability] ", "")}`, { timestamp: true });
      } else {
        logger.warn(`${TAG} failed (exit ${code}) after ${secs}s; keeping the current listings.\n${tail.trim()}`, {
          timestamp: true,
        });
      }
    });
  }

  /**
   * Polls the wall clock instead of one long setTimeout: Node timers run on a
   * monotonic clock that pauses while a laptop sleeps, which would push a 03:00
   * run hours late. A check every few minutes catches up right after wake.
   */
  function schedule(logger: Logger): void {
    nextRunAt = nextRunAfter(new Date());
    timer = setInterval(() => {
      const now = new Date();
      if (now.getTime() < nextRunAt) return;
      nextRunAt = nextRunAfter(now);
      refresh(logger, "nightly");
    }, CHECK_EVERY_MS);
    // Don't keep the process alive just for this timer.
    timer.unref();
  }

  function start(logger: Logger, httpServer: { once(event: "close", cb: () => void): unknown } | null): void {
    if (started || process.env.HOUSES_REFRESH === "0") return;
    started = true;
    const ageH = fileAgeMs() / 3_600_000;
    if (fileAgeMs() > maxAgeMs) {
      refresh(logger, Number.isFinite(ageH) ? `${Math.round(ageH)} h old` : "file missing");
    } else {
      logger.info(`${TAG} listings are ${Math.round(ageH)} h old; next refresh at ${String(hour).padStart(2, "0")}:00.`, {
        timestamp: true,
      });
    }
    schedule(logger);
    httpServer?.once("close", () => {
      if (timer) clearInterval(timer);
      timer = null;
      // Vite restarts on config edits; don't leave a refresh running into the next instance.
      child?.kill();
      child = null;
      started = false;
    });
  }

  return {
    name: "houses-refresh",
    configureServer(server) {
      start(server.config.logger, server.httpServer);
    },
    configurePreviewServer(server) {
      start(server.config.logger, server.httpServer);
    },
  };
}
