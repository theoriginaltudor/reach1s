// benchmark.ts - Automated accuracy & latency benchmark for reach1s on Denmark OSM graph
// Run: npm run bench

import fs from "node:fs";
import path from "node:path";
import { parseRchGraph, snapToNearestNode } from "../src/engine/format.ts";
import { ReachSolver } from "../src/engine/solver.ts";
import { buildIsochroneContours } from "../src/engine/contour.ts";

const GRAPH_PATH = path.resolve(process.cwd(), "data/denmark-car.bin");

const COPENHAGEN_CENTER = { name: "Copenhagen Center (Rådhuspladsen)", lat: 55.6761, lon: 12.5683 };

const CHECKPOINT_CITIES = [
  { name: "Roskilde", lat: 55.6415, lon: 12.0803, expectedMin: [34, 44] as const },
  { name: "Køge", lat: 55.4580, lon: 12.1821, expectedMin: [37, 46] as const },
  { name: "Helsingør", lat: 56.0361, lon: 12.6136, expectedMin: [40, 51] as const },
  { name: "Hillerød", lat: 55.9279, lon: 12.3008, expectedMin: [34, 45] as const },
  { name: "Ringsted", lat: 55.4426, lon: 11.7901, expectedMin: [46, 56] as const },
  { name: "Slagelse", lat: 55.4028, lon: 11.3546, expectedMin: [61, 73] as const },
  { name: "Odense", lat: 55.4038, lon: 10.4024, expectedMin: [104, 120] as const },
];

const EXTRA_ORIGINS = [
  { name: "Aarhus Center", lat: 56.1572, lon: 10.2107 },
  { name: "Odense Center", lat: 55.4038, lon: 10.4024 },
  { name: "Aalborg Center", lat: 57.0488, lon: 9.9217 },
  { name: "Esbjerg Center", lat: 55.4765, lon: 8.4594 },
];

function fmt(ms: number): string {
  return `${ms.toFixed(2)} ms`;
}

function main() {
  if (!fs.existsSync(GRAPH_PATH)) {
    console.error(`Missing compiled graph at ${GRAPH_PATH}. Run: npm run data:denmark`);
    process.exit(1);
  }

  const tLoad0 = performance.now();
  const buf = fs.readFileSync(GRAPH_PATH);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const graph = parseRchGraph(ab);
  const tLoad1 = performance.now();

  console.log("=== reach1s Denmark Graph Benchmark ===");
  console.log(
    `Graph loaded: ${graph.nodeCount.toLocaleString()} nodes, ${graph.edgeCount.toLocaleString()} edges (${(graph.byteLength / (1024 * 1024)).toFixed(2)} MB) in ${fmt(tLoad1 - tLoad0)}`,
  );
  console.log(
    `BBox: lon [${graph.bbox[0].toFixed(4)}, ${graph.bbox[2].toFixed(4)}], lat [${graph.bbox[1].toFixed(4)}, ${graph.bbox[3].toFixed(4)}]`,
  );

  const solver = new ReachSolver(graph);

  const tSnap0 = performance.now();
  const originSnap = snapToNearestNode(graph, COPENHAGEN_CENTER.lat, COPENHAGEN_CENTER.lon);
  const tSnap1 = performance.now();
  if (!originSnap) throw new Error("Failed to snap Copenhagen Center");
  console.log(
    `\nOrigin snap (${COPENHAGEN_CENTER.name}): node #${originSnap.node} (${originSnap.distanceMeters.toFixed(1)} m away) in ${fmt(tSnap1 - tSnap0)}`,
  );

  // 1. Verify exact travel times from Copenhagen Center (2.5h horizon so Odense is included)
  console.log("\n--- Travel Time Accuracy Check (from Copenhagen Center) ---");
  const fullRes = solver.solve([{ node: originSnap.node }], { maxTimeSec: 9000, algorithm: "heap" });
  let allPass = true;
  for (const city of CHECKPOINT_CITIES) {
    const snap = snapToNearestNode(graph, city.lat, city.lon);
    if (!snap) throw new Error(`Failed to snap ${city.name}`);
    const sec = solver.getTimeSec(snap.node);
    const min = sec / 60;
    const [lo, hi] = city.expectedMin;
    const ok = min >= lo && min <= hi;
    if (!ok) allPass = false;
    console.log(
      `  ${city.name.padEnd(12)} ${min.toFixed(1).padStart(6)} min  (expected ${lo}-${hi} min)  ${ok ? "PASS" : "CHECK"}  [snap ${snap.distanceMeters.toFixed(0)}m]`,
    );
  }
  console.log(`  2.5h 4-ary heap search settled ${fullRes.settledCount.toLocaleString()} nodes in ${fmt(fullRes.elapsedMs)}`);

  // 2. Benchmark 1-hour reachability: Dial's Bucket Queue vs 4-ary Heap (warmed JIT)
  const WARMUP = 3;
  const RUNS = 10;
  for (let i = 0; i < WARMUP; i++) {
    solver.solve([{ node: originSnap.node }], { maxTimeSec: 3600, algorithm: "dial" });
    solver.solve([{ node: originSnap.node }], { maxTimeSec: 3600, algorithm: "heap" });
  }

  let dialSum = 0;
  let dialMin = Infinity;
  let dialSettled = 0;
  for (let i = 0; i < RUNS; i++) {
    const r = solver.solve([{ node: originSnap.node }], { maxTimeSec: 3600, algorithm: "dial" });
    dialSum += r.elapsedMs;
    if (r.elapsedMs < dialMin) dialMin = r.elapsedMs;
    dialSettled = r.settledCount;
  }

  let heapSum = 0;
  let heapMin = Infinity;
  let heapSettled = 0;
  for (let i = 0; i < RUNS; i++) {
    const r = solver.solve([{ node: originSnap.node }], { maxTimeSec: 3600, algorithm: "heap" });
    heapSum += r.elapsedMs;
    if (r.elapsedMs < heapMin) heapMin = r.elapsedMs;
    heapSettled = r.settledCount;
  }

  console.log("\n--- 1-Hour Copenhagen Reachability Solver Benchmark (10 runs) ---");
  console.log(
    `  Dial's Bucket Queue: avg ${fmt(dialSum / RUNS)}, best ${fmt(dialMin)}  (settled ${dialSettled.toLocaleString()} nodes)`,
  );
  console.log(
    `  4-ary Min-Heap:      avg ${fmt(heapSum / RUNS)}, best ${fmt(heapMin)}  (settled ${heapSettled.toLocaleString()} nodes)`,
  );

  // Verify exact equivalence between Dial and Heap
  if (dialSettled !== heapSettled) {
    console.warn(`  WARNING: settled count mismatch (dial=${dialSettled}, heap=${heapSettled})`);
  }

  // 3. End-to-end 1-hour search + 15/30/45/60m Marching Squares contour generation
  let contourSum = 0;
  let contourMin = Infinity;
  let lastIso = null as ReturnType<typeof buildIsochroneContours> | null;
  for (let i = 0; i < RUNS; i++) {
    const r = solver.solve([{ node: originSnap.node }], { maxTimeSec: 3600 });
    const iso = buildIsochroneContours(graph, r, { thresholdsSec: [900, 1800, 2700, 3600] });
    contourSum += iso.meta.contourMs;
    if (iso.meta.contourMs < contourMin) contourMin = iso.meta.contourMs;
    lastIso = iso;
  }
  const avgEndToEnd = dialSum / RUNS + contourSum / RUNS;
  console.log("\n--- End-to-End 1-Hour Isochrone (Solve + 15/30/45/60m Marching Squares) ---");
  console.log(
    `  Contour generation:  avg ${fmt(contourSum / RUNS)}, best ${fmt(contourMin)}  (grid ${lastIso!.meta.gridCols}x${lastIso!.meta.gridRows}, ~${lastIso!.meta.cellSizeMeters}m/cell)`,
  );
  console.log(`  TOTAL END-TO-END:    avg ${fmt(avgEndToEnd)}  (target < 1000 ms, stretch < 200 ms)`);
  for (const f of lastIso!.features) {
    const pts = f.geometry.coordinates.reduce(
      (acc, poly) => acc + poly.reduce((s, r) => s + r.length, 0),
      0,
    );
    console.log(
      `    ${String(f.properties.thresholdMin).padStart(2)} min band: ${f.geometry.coordinates.length} polygons, ${pts} vertices`,
    );
  }

  // 4. Multi-city check across Denmark + Milestone 2 delta evaluation smoke test
  console.log("\n--- Other Danish Cities (1-Hour End-to-End) ---");
  for (const city of EXTRA_ORIGINS) {
    const snap = snapToNearestNode(graph, city.lat, city.lon);
    if (!snap) continue;
    const r = solver.solve([{ node: snap.node }], { maxTimeSec: 3600 });
    const iso = buildIsochroneContours(graph, r, { thresholdsSec: [900, 1800, 2700, 3600] });
    console.log(
      `  ${city.name.padEnd(16)} solve ${fmt(r.elapsedMs).padStart(8)} + contour ${fmt(iso.meta.contourMs).padStart(8)} = ${fmt(r.elapsedMs + iso.meta.contourMs).padStart(8)}  (${r.settledCount.toLocaleString()} nodes)`,
    );
  }

  // 5. Milestone 2 readiness preview: multi-source + early-stopping delta evaluation
  console.log("\n--- Milestone 2 Readiness: Multi-Source + Candidate Pin Delta ---");
  const hospitalSeeds = [COPENHAGEN_CENTER, ...EXTRA_ORIGINS].map((c) => ({
    node: snapToNearestNode(graph, c.lat, c.lon)!.node,
  }));
  const baseRes = solver.solve(hospitalSeeds, { maxTimeSec: 3600 });
  const baselineDist = solver.snapshotBaseline();
  const candidateSnap = snapToNearestNode(graph, 55.4426, 11.7901)!; // Ringsted
  const deltaRes = solver.solve([{ node: candidateSnap.node }], {
    maxTimeSec: 3600,
    baselineDist,
  });
  console.log(
    `  5-city multi-source (1h): ${fmt(baseRes.elapsedMs)} (${baseRes.settledCount.toLocaleString()} nodes)`,
  );
  console.log(
    `  New candidate at Ringsted (delta early-stop): ${fmt(deltaRes.elapsedMs)} (${deltaRes.settledCount.toLocaleString()} improved nodes)`,
  );

  if (!allPass) {
    console.warn("\nNOTE: Some city travel times fell slightly outside expected heuristic bounds; inspect speeds.");
  }
}

main();
