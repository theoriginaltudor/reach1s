import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseRchGraph, snapToNearestNode } from "@reach1s/core";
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
const filter: SchoolFilterOptions = { schoolType: "all", rankBy: "gpa", tier: "top25" };

// 1. National nearest-top-school field (what the Home Finder score reads per node)
for (const mode of ["bike", "walk"] as const) {
  const t0 = performance.now();
  const field = engine.computeNodeSchoolField(dataset.schools, filter, mode, 600);
  const ms = performance.now() - t0;
  let reached = 0;
  for (let i = 0; i < field.schoolIdx.length; i++) if (field.schoolIdx[i] >= 0) reached++;
  console.log(
    `[${mode} ≤10m Top 25% field] ${ms.toFixed(1)} ms (first call includes the walk/bike graph build) | ${field.qualifying.length} schools | ${reached.toLocaleString()} nodes in reach`,
  );
}
console.log("");

// 2. Schools listed in a home's popup (nearby-schools worker message)
const homes = [
  { name: "Østerbro (Trianglen)", lat: 55.7015, lon: 12.5785 },
  { name: "Frederiksberg C", lat: 55.6794, lon: 12.5346 },
  { name: "Hellerup (Gentofte)", lat: 55.7360, lon: 12.5670 },
  { name: "Aarhus C", lat: 56.1530, lon: 10.2050 },
];

const nodeOf = (h: { lat: number; lon: number }) => snapToNearestNode(graph, h.lat, h.lon, 3000)?.node ?? -1;

for (const h of homes) {
  for (const mode of ["walk", "bike"] as const) {
    const t0 = performance.now();
    const list = engine.nearbySchools(dataset.schools, filter, nodeOf(h), mode, 600);
    const ms = performance.now() - t0;
    const top = list.filter((r) => r.qualifying).length;
    console.log(`${h.name} ${mode} ≤10m: ${list.length} schools (${top} Top 25%) in ${ms.toFixed(1)} ms`);
    for (const r of list.slice(0, 3)) {
      const k = r.school.t === 0 ? "Pub " : "Priv";
      console.log(`    ${r.school.n.padEnd(32)} ${k} GPA ${r.school.g.toFixed(1)}  ${r.travelMin.toFixed(1)} min`);
    }
  }
}

const steiner = engine.nearbySchools(
  dataset.schools,
  { ...filter, steinerOnly: true },
  nodeOf(homes[0]),
  "bike",
  900,
);
console.log(`\nSteiner within 15 min bike of ${homes[0].name}: ${steiner.map((r) => r.school.n).join(", ") || "none"}`);
