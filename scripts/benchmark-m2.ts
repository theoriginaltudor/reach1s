// benchmark-m2.ts - Benchmark Milestone 2 multi-source baseline, delta candidate evaluation, & national site optimizer
// Run: npm run bench:m2

import fs from "node:fs";
import path from "node:path";
import { parseRchGraph } from "../src/engine/format.ts";
import { ReachSolver } from "../src/engine/solver.ts";
import { HistoricalTrafficModel } from "../src/engine/traffic.ts";
import {
  parsePopulationBin,
  computeBaselineAccess,
  evaluateCandidateSite,
  findOptimalSites,
  FACILITY_LAYERS,
  type FacilitiesDataset,
  type FacilityLayerId,
} from "../src/engine/optimizer.ts";

const GRAPH_PATH = path.resolve(process.cwd(), "data/denmark-car.bin");
const POP_PATH = path.resolve(process.cwd(), "data/denmark-pop.bin");
const FAC_PATH = path.resolve(process.cwd(), "data/denmark-facilities.json");

function main() {
  for (const p of [GRAPH_PATH, POP_PATH, FAC_PATH]) {
    if (!fs.existsSync(p)) {
      console.error(`Missing ${p}. Run: npm run data:denmark`);
      process.exit(1);
    }
  }

  const gBuf = fs.readFileSync(GRAPH_PATH);
  const graph = parseRchGraph(gBuf.buffer.slice(gBuf.byteOffset, gBuf.byteOffset + gBuf.byteLength));
  const pBuf = fs.readFileSync(POP_PATH);
  const population = parsePopulationBin(
    pBuf.buffer.slice(pBuf.byteOffset, pBuf.byteOffset + pBuf.byteLength),
    graph.nodeCount,
  );
  const facilities = JSON.parse(fs.readFileSync(FAC_PATH, "utf8")) as FacilitiesDataset;

  const solver = new ReachSolver(graph);
  const traffic = new HistoricalTrafficModel(graph);

  console.log("=== reach1s Milestone 2 Emergency Access Optimizer Benchmark ===");
  const layers: FacilityLayerId[] = ["hospitals", "fire_stations", "ambulances", "aeds"];

  for (const layerId of layers) {
    const cfg = FACILITY_LAYERS[layerId];
    const list = facilities[layerId];
    const base = computeBaselineAccess(graph, solver, list, population, layerId);
    const opt = findOptimalSites(graph, solver, base, population, layerId);
    const best = opt.sites[0];
    const bestImpact = best
      ? evaluateCandidateSite(graph, solver, base, population, best.node, layerId, undefined, true)
      : null;

    console.log(`\n[${cfg.label}] ${list.length} existing facilities · SLA <= ${cfg.targetSec / 60} min`);
    console.log(
      `  Baseline multi-source: ${base.stats.solveMs.toFixed(1)} ms solve + ${base.stats.contourMs.toFixed(1)} ms contours | ` +
        `Coverage: ${base.stats.coveragePct.toFixed(1)}% (${Math.round(base.stats.coveredPopulation).toLocaleString()} / ${Math.round(base.stats.totalPopulation).toLocaleString()}) | ` +
        `Avg access: ${base.stats.avgAccessMin.toFixed(1)} min`,
    );
    console.log(
      `  Auto-Optimizer (${opt.evaluatedCandidates} sites): ${opt.elapsedMs.toFixed(1)} ms total (${(opt.elapsedMs / Math.max(1, opt.evaluatedCandidates)).toFixed(2)} ms/site)`,
    );
    if (bestImpact) {
      console.log(
        `  #1 Optimal Site (${bestImpact.lat.toFixed(4)}, ${bestImpact.lon.toFixed(4)}): ` +
          `+${Math.round(bestImpact.newlyCoveredPop).toLocaleString()} newly covered (<= ${cfg.targetSec / 60}m), ` +
          `${Math.round(bestImpact.improvedPop).toLocaleString()} faster (avg -${bestImpact.avgTimeSavedMin.toFixed(1)}m) | ` +
          `delta solve ${bestImpact.solveMs.toFixed(2)} ms + gain contour ${bestImpact.contourMs.toFixed(1)} ms`,
      );
      for (const s of opt.sites.slice(1, 5)) {
        console.log(
          `    #${s.rank} (${s.lat.toFixed(4)}, ${s.lon.toFixed(4)}): +${Math.round(s.newlyCoveredPop).toLocaleString()} newly covered, avg -${s.avgTimeSavedMin.toFixed(1)}m`,
        );
      }
    }
  }

  // Check rush-hour impact on Hospital 15-min coverage
  const rushCosts = traffic.getEdgeCosts("evening-peak");
  const baseMidday = computeBaselineAccess(graph, solver, facilities.hospitals, population, "hospitals", undefined, false);
  const baseRush = computeBaselineAccess(graph, solver, facilities.hospitals, population, "hospitals", rushCosts, false);
  console.log("\n--- Hospital 15-min Coverage: Midday vs 16:30 Evening Rush ---");
  console.log(
    `  Midday (12:00):       ${baseMidday.stats.coveragePct.toFixed(1)}% covered (${Math.round(baseMidday.stats.underservedPopulation).toLocaleString()} > 15 min)`,
  );
  console.log(
    `  Evening Rush (16:30): ${baseRush.stats.coveragePct.toFixed(1)}% covered (${Math.round(baseRush.stats.underservedPopulation).toLocaleString()} > 15 min) -> ` +
      `+${Math.round(baseRush.stats.underservedPopulation - baseMidday.stats.underservedPopulation).toLocaleString()} residents lose 15-min access during rush hour!`,
  );
}

main();
