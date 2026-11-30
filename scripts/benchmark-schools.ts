import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseRchGraph } from "@reach1s/core";
import {
  SchoolReachEngine,
  type SchoolsDataset,
  type SchoolFilterOptions,
} from "../apps/home-finder/src/engine/schools.ts";

const binBuf = readFileSync(resolve("data/denmark-car.bin"));
const graph = parseRchGraph(
  binBuf.buffer.slice(binBuf.byteOffset, binBuf.byteOffset + binBuf.byteLength),
);
const dataset: SchoolsDataset = JSON.parse(
  readFileSync(resolve("data/denmark-schools.json"), "utf-8"),
);

console.log(
  `Loaded RCH1 (${graph.nodeCount.toLocaleString()} nodes) + ${dataset.schools.length.toLocaleString()} / ${dataset.totalDaySchools.toLocaleString()} official schools`,
);
console.log(`Source: ${dataset.source}\n`);

const engine = new SchoolReachEngine(graph);
const filter: SchoolFilterOptions = { schoolType: "all", rankBy: "gpa", tier: "top10" };

// 1. Multi-source Top 10% Sweet-Spot Zones (Bike 10m & Walk 10m)
const tInit0 = performance.now();
const bikeZones = engine.computeSweetSpotZones(dataset.schools, filter, "bike", 600);
const tInitMs = performance.now() - tInit0;
console.log(
  `[Bike ≤10m Top 10% National] (incl. 1-time symmetric graph build): total ${tInitMs.toFixed(1)} ms | solve ${bikeZones.solveMs.toFixed(1)} ms | contour ${bikeZones.contourMs.toFixed(1)} ms | qualifying ${bikeZones.qualifyingCount} (${bikeZones.tierSummary})`,
);

const bikeCph = engine.computeSweetSpotZones(
  dataset.schools,
  filter,
  "bike",
  600,
  [12.40, 55.62, 12.66, 55.82],
);
console.log(
  `[Bike ≤10m Top 10% CPH Zoom] (cached Dijkstra + local contour):    contour ${bikeCph.contourMs.toFixed(1)} ms | cell ${bikeCph.zonesGeojson.meta.cellSizeMeters.toFixed(0)} m`,
);

const walkZones = engine.computeSweetSpotZones(
  dataset.schools,
  filter,
  "walk",
  600,
  [12.40, 55.62, 12.66, 55.82],
);
console.log(
  `[Walk ≤10m Top 10% CPH Zoom] solve ${walkZones.solveMs.toFixed(1)} ms | contour ${walkZones.contourMs.toFixed(1)} ms | cell ${walkZones.zonesGeojson.meta.cellSizeMeters.toFixed(0)} m\n`,
);

// 2. Spot-check Home Pin Reachable Ranked Schools in key neighborhoods
const homes = [
  { name: "Østerbro (Trianglen)", lat: 55.7015, lon: 12.5785 },
  { name: "Frederiksberg C", lat: 55.6794, lon: 12.5346 },
  { name: "Hellerup (Gentofte)", lat: 55.7360, lon: 12.5670 },
  { name: "Aarhus C", lat: 56.1530, lon: 10.2050 },
];

for (const h of homes) {
  const wRes = engine.queryHomeSchools(dataset.schools, filter, h.lat, h.lon, "walk", 600);
  const bRes = engine.queryHomeSchools(dataset.schools, filter, h.lat, h.lon, "bike", 600);
  console.log(`=== ${h.name} ===`);
  console.log(
    `  Walk ≤10m: ${wRes.reachable.length} schools (${wRes.qualifyingReachableCount} Top 10%) in ${(wRes.solveMs + wRes.contourMs).toFixed(1)} ms (solve ${wRes.solveMs.toFixed(2)} ms)`,
  );
  for (const r of wRes.reachable.slice(0, 3)) {
    const k = r.school.t === 0 ? "Pub " : "Priv";
    console.log(
      `    #${String(r.school.rg).padStart(3)} ${r.school.n.padEnd(32)} ${k} GPA ${r.school.g.toFixed(1)} (UE ${r.school.ue >= 0 ? "+" : ""}${r.school.ue.toFixed(1)})  ${r.travelMin.toFixed(1)} min walk`,
    );
  }
  console.log(
    `  Bike ≤10m: ${bRes.reachable.length} schools (${bRes.qualifyingReachableCount} Top 10%) in ${(bRes.solveMs + bRes.contourMs).toFixed(1)} ms (solve ${bRes.solveMs.toFixed(2)} ms)`,
  );
  for (const r of bRes.reachable.slice(0, 5)) {
    const k = r.school.t === 0 ? "Pub " : "Priv";
    console.log(
      `    #${String(r.school.rg).padStart(3)} ${r.school.n.padEnd(32)} ${k} GPA ${r.school.g.toFixed(1)} (UE ${r.school.ue >= 0 ? "+" : ""}${r.school.ue.toFixed(1)})  ${r.travelMin.toFixed(1)} min bike`,
    );
  }
}
