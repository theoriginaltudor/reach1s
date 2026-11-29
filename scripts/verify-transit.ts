import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseRchGraph, snapToNearestNode } from "../src/engine/format.ts";
import { SchoolReachEngine } from "../src/engine/schools.ts";
import { parseTransitBin, TransitEngine } from "../src/engine/transit.ts";

const carBuf = readFileSync(resolve("data/denmark-car.bin"));
const graph = parseRchGraph(
  carBuf.buffer.slice(carBuf.byteOffset, carBuf.byteOffset + carBuf.byteLength),
);
const trBuf = readFileSync(resolve("data/denmark-transit.bin"));
const transitGraph = parseTransitBin(
  trBuf.buffer.slice(trBuf.byteOffset, trBuf.byteOffset + trBuf.byteLength),
);

const schoolEngine = new SchoolReachEngine(graph);
const transit = new TransitEngine(graph, schoolEngine, transitGraph);

console.log(
  `Loaded Transit RTRN: ${transitGraph.stopCount.toLocaleString()} stops | ${transitGraph.patternCount.toLocaleString()} patterns | ${transitGraph.tripCount.toLocaleString()} weekday AM+PM trips\n`,
);

// Reference weekday rush-hour door-to-door transit times (Rejseplanen / Google Maps typical weekday 08:00/16:30)
interface TransitCheck {
  label: string;
  workLat: number;
  workLon: number;
  homeLat: number;
  homeLon: number;
  refMin: number; // Typical Rejseplanen / Google Maps door-to-door weekday rush min
  expectedRel: string;
}

const CHECKS: TransitCheck[] = [
  // Work = Copenhagen Center (København H / Rådhuspladsen area: 55.6752, 12.5685)
  { label: "CPH C <-> Frederiksberg C (Metro)", workLat: 55.6761, workLon: 12.5683, homeLat: 55.6794, homeLon: 12.5346, refMin: 15, expectedRel: "Reliable" },
  { label: "CPH C <-> Ørestad (Metro)", workLat: 55.6761, workLon: 12.5683, homeLat: 55.6295, homeLon: 12.5790, refMin: 19, expectedRel: "Reliable" },
  { label: "CPH C <-> Hellerup (S-tog)", workLat: 55.6761, workLon: 12.5683, homeLat: 55.7316, homeLon: 12.5675, refMin: 22, expectedRel: "Reliable" },
  { label: "CPH C <-> Lyngby St. (S-tog)", workLat: 55.6761, workLon: 12.5683, homeLat: 55.7695, homeLon: 12.5045, refMin: 28, expectedRel: "Reliable" },
  { label: "CPH C <-> Virum (S-tog)", workLat: 55.6761, workLon: 12.5683, homeLat: 55.7964, homeLon: 12.4660, refMin: 34, expectedRel: "Reliable" },
  { label: "CPH C <-> Ballerup (S-tog)", workLat: 55.6761, workLon: 12.5683, homeLat: 55.7314, homeLon: 12.3633, refMin: 35, expectedRel: "Reliable" },
  { label: "CPH C <-> Allerød (S-tog)", workLat: 55.6761, workLon: 12.5683, homeLat: 55.8707, homeLon: 12.3568, refMin: 44, expectedRel: "Reliable" },
  { label: "CPH C <-> Solrød Strand (S-tog)", workLat: 55.6761, workLon: 12.5683, homeLat: 55.5336, homeLon: 12.2165, refMin: 43, expectedRel: "Reliable" },
  { label: "CPH C <-> Roskilde (DSB Regional)", workLat: 55.6761, workLon: 12.5683, homeLat: 55.6395, homeLon: 12.0888, refMin: 34, expectedRel: "Delays common" },
  { label: "CPH C <-> Køge (S-tog / Reg)", workLat: 55.6761, workLon: 12.5683, homeLat: 55.4580, homeLon: 12.1821, refMin: 48, expectedRel: "Reliable/Delays" },
  { label: "CPH C <-> Bagsværd (S-tog/Bus)", workLat: 55.6761, workLon: 12.5683, homeLat: 55.7606, homeLon: 12.4547, refMin: 34, expectedRel: "Reliable/Bus" },
  { label: "CPH C <-> Dragør (Bus/Metro)", workLat: 55.6761, workLon: 12.5683, homeLat: 55.5940, homeLon: 12.6700, refMin: 46, expectedRel: "Usually on time" },
  // Work = Aarhus Center (Aarhus H: 56.1505, 10.2045)
  { label: "Aarhus C <-> Risskov (Letbane/Bus)", workLat: 56.1505, workLon: 10.2045, homeLat: 56.1885, homeLon: 10.2280, refMin: 21, expectedRel: "Usually on time" },
  { label: "Aarhus C <-> Skanderborg (Regional)", workLat: 56.1505, workLon: 10.2045, homeLat: 56.0365, homeLon: 9.9277, refMin: 27, expectedRel: "Delays common" },
  // Work = Odense Center (Odense St.: 55.4015, 10.3865)
  { label: "Odense C <-> Hjallese (Letbane)", workLat: 55.4015, workLon: 10.3865, homeLat: 55.3620, homeLon: 10.3980, refMin: 23, expectedRel: "Usually on time" },
];

const relLabel = (t: number) =>
  t === 3 ? "Reliable" : t === 2 ? "Usually on time" : t === 1 ? "Delays common" : "—";

// Group by unique work origin so we measure real end-to-end spread latency too
const byWork = new Map<string, { lat: number; lon: number; items: TransitCheck[] }>();
for (const c of CHECKS) {
  const k = `${c.workLat},${c.workLon}`;
  if (!byWork.has(k)) byWork.set(k, { lat: c.workLat, lon: c.workLon, items: [] });
  byWork.get(k)!.items.push(c);
}

let absErrSum = 0;
let pctErrSum = 0;
let nValid = 0;

for (const grp of byWork.values()) {
  const resWalk = transit.solveCommuteSpread(grp.lat, grp.lon, 3600, "transit")!;
  const walkSnap = grp.items.map((c) => {
    const sn = snapToNearestNode(graph, c.homeLat, c.homeLon, 2000)!;
    const wVis = resWalk.reach.visitedGen[sn.node] === resWalk.reach.generation;
    return {
      node: sn.node,
      wMin: wVis ? resWalk.reach.dist[sn.node] / (resWalk.reach.costUnitScale * 60) : Infinity,
      wRel: wVis ? relLabel(resWalk.nodeRelTier[sn.node]) : "Unreachable",
    };
  });
  const walkTotalMs = resWalk.totalMs;
  const walkRaptorMs = resWalk.raptorMs;
  const walkLastMileMs = resWalk.lastMileMs;

  const resBike = transit.solveCommuteSpread(grp.lat, grp.lon, 3600, "bike_transit")!;
  console.log(
    `=== Work (${grp.lat.toFixed(4)}, ${grp.lon.toFixed(4)}) | Walk+Transit: ${walkTotalMs.toFixed(1)} ms (RAPTOR ${walkRaptorMs.toFixed(1)} ms + last-mile ${walkLastMileMs.toFixed(1)} ms) | Bike+Train: ${resBike.totalMs.toFixed(1)} ms ===`,
  );

  for (let i = 0; i < grp.items.length; i++) {
    const c = grp.items[i];
    const { node, wMin, wRel } = walkSnap[i];

    const bVis = resBike.reach.visitedGen[node] === resBike.reach.generation;
    const bMin = bVis ? resBike.reach.dist[node] / (resBike.reach.costUnitScale * 60) : Infinity;

    if (Number.isFinite(wMin)) {
      const err = wMin - c.refMin;
      absErrSum += Math.abs(err);
      pctErrSum += (Math.abs(err) / c.refMin) * 100;
      nValid++;
      console.log(
        `  ${c.label.padEnd(38)} | ours ${wMin.toFixed(1).padStart(4)}m (bike+tr ${bMin.toFixed(1).padStart(4)}m) | ref ${String(c.refMin).padStart(2)}m | Δ ${(err >= 0 ? "+" : "") + err.toFixed(1)}m | ${wRel}`,
      );
    } else {
      console.log(`  ${c.label.padEnd(38)} | UNREACHABLE (>60m) | ref ${c.refMin}m`);
    }
  }
}

console.log(
  `\nAccuracy across ${nValid}/${CHECKS.length} Danish commutes: MAE = ${(absErrSum / nValid).toFixed(1)} min | MAPE = ${(pctErrSum / nValid).toFixed(1)}%`,
);
