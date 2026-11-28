// benchmark-m3.ts - Benchmark Milestone 3: Dynamic Road Closures & Multimodal Profiles
// Run: npm run bench:m3

import fs from "node:fs";
import path from "node:path";
import {
  parseRchGraph,
  snapToNearestNode,
  ReachSolver,
  MultimodalCostModel,
  TRAVEL_MODES,
  DISRUPTION_PRESETS,
  buildBlockedMask,
  computeDisruptionAccessLoss,
  parsePopulationBin,
  computeBaselineAccess,
  FACILITY_LAYERS,
  type FacilitiesDataset,
} from "../src/engine/index.ts";

const GRAPH_PATH = path.resolve(process.cwd(), "data/denmark-car.bin");
const POP_PATH = path.resolve(process.cwd(), "data/denmark-pop.bin");
const FAC_PATH = path.resolve(process.cwd(), "data/denmark-facilities.json");

function main() {
  const gBuf = fs.readFileSync(GRAPH_PATH);
  const graph = parseRchGraph(gBuf.buffer.slice(gBuf.byteOffset, gBuf.byteOffset + gBuf.byteLength));
  const pBuf = fs.readFileSync(POP_PATH);
  const population = parsePopulationBin(
    pBuf.buffer.slice(pBuf.byteOffset, pBuf.byteOffset + pBuf.byteLength),
    graph.nodeCount,
  );
  const facilities = JSON.parse(fs.readFileSync(FAC_PATH, "utf8")) as FacilitiesDataset;

  const solver = new ReachSolver(graph);
  const modes = new MultimodalCostModel(graph);
  const cph = snapToNearestNode(graph, 55.6761, 12.5683)!;
  const roskilde = snapToNearestNode(graph, 55.6415, 12.0803)!;
  const lyngby = snapToNearestNode(graph, 55.7704, 12.5038)!;
  const rigshosp = snapToNearestNode(graph, 55.6961, 12.5668)!;

  console.log("=== reach1s Milestone 3 Benchmark: Multimodal & Disaster Resilience ===");
  console.log("\n--- 1. Multimodal Profiles from Copenhagen Center ---");
  for (const m of TRAVEL_MODES) {
    const t0 = performance.now();
    const bundle = modes.getModeBundle(m.id, "midday");
    const buildMs = performance.now() - t0;
    const res = solver.solve([{ node: cph.node }], {
      maxTimeSec: 3600,
      edgeCost: bundle.edgeCost,
      blockedEdges: bundle.modeBlocked,
    });
    const toRigs = solver.getTimeSec(rigshosp.node) / 60;
    const toLyng = solver.getTimeSec(lyngby.node) / 60;
    const toRosk = solver.getTimeSec(roskilde.node) / 60;
    const f = (v: number) => (Number.isFinite(v) ? `${v.toFixed(1)}m` : ">60m");
    console.log(
      `  ${m.label.padEnd(24)} init ${buildMs.toFixed(1).padStart(5)}ms | 1h solve ${res.elapsedMs.toFixed(2).padStart(5)}ms (${res.settledCount.toLocaleString().padStart(7)} nodes) | Rigs ${f(toRigs).padStart(5)}, Lyngby ${f(toLyng).padStart(5)}, Roskilde ${f(toRosk).padStart(5)}`,
    );
  }

  // AED walkability vs car drive!
  console.log("\n--- 2. Denmark AEDs (2,728): 4-Min Walk vs 4-Min Car Coverage ---");
  const carBundle = modes.getModeBundle("car", "midday");
  const walkBundle = modes.getModeBundle("walk", "midday");
  const aedCar = computeBaselineAccess(graph, solver, facilities.aeds, population, "aeds", carBundle.edgeCost, false);
  const aedWalk = computeBaselineAccess(
    graph,
    solver,
    facilities.aeds,
    population,
    "aeds",
    walkBundle.edgeCost,
    false,
    walkBundle.modeBlocked,
  );
  console.log(
    `  AEDs ≤ 4 min (Car):  ${aedCar.stats.coveragePct.toFixed(1)}% covered (${Math.round(aedCar.stats.coveredPopulation).toLocaleString()} Danes)`,
  );
  console.log(
    `  AEDs ≤ 4 min (Walk): ${aedWalk.stats.coveragePct.toFixed(1)}% covered (${Math.round(aedWalk.stats.coveredPopulation).toLocaleString()} Danes, solve ${aedWalk.stats.solveMs.toFixed(1)}ms)`,
  );

  // Disaster resilience across all 5 Danish disruption presets (Hospitals <= 15 min)
  console.log("\n--- 3. Disaster Resilience: Hospital <= 15 min Access Loss Under Closures ---");
  const normalHosp = computeBaselineAccess(
    graph,
    solver,
    facilities.hospitals,
    population,
    "hospitals",
    carBundle.edgeCost,
    false,
  );
  for (const preset of DISRUPTION_PRESETS) {
    const mask = buildBlockedMask(graph, preset.zones);
    const disHosp = computeBaselineAccess(
      graph,
      solver,
      facilities.hospitals,
      population,
      "hospitals",
      carBundle.edgeCost,
      false,
      mask.blockedEdges,
    );
    const loss = computeDisruptionAccessLoss(
      graph,
      normalHosp,
      disHosp,
      population,
      FACILITY_LAYERS.hospitals.targetSec,
      FACILITY_LAYERS.hospitals.baselineMaxSec,
    );
    console.log(
      `  ${preset.label.padEnd(26)} mask ${mask.elapsedMs.toFixed(2).padStart(4)}ms (${String(mask.blockedEdgeCount).padStart(4)} edges) | ` +
        `lost ≤15m: ${Math.round(loss.lostSlaPop).toLocaleString().padStart(7)} | ` +
        `degraded (≥1m): ${Math.round(loss.degradedPop).toLocaleString().padStart(7)} (avg +${loss.avgAddedDelayMin.toFixed(1)}m)`,
    );
  }
}

main();
