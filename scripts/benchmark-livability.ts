import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ActiveMobilityCache, HistoricalTrafficModel, parseRchGraph } from "@reach1s/core";
import { SchoolReachEngine, type SchoolsDataset } from "../apps/home-finder/src/engine/schools.ts";
import { parseTransitBin, TransitEngine } from "../apps/home-finder/src/engine/transit.ts";
import {
  parseGreenBin,
  LivabilityEngine,
  type HospitalPoint,
  type HousesDataset,
  type AvoidAreasDataset,
  type IncomeDataset,
} from "../apps/home-finder/src/engine/livability.ts";

const binBuf = readFileSync(resolve("data/denmark-car.bin"));
const graph = parseRchGraph(
  binBuf.buffer.slice(binBuf.byteOffset, binBuf.byteOffset + binBuf.byteLength),
);
const greenBuf = readFileSync(resolve("data/denmark-green.bin"));
const green = parseGreenBin(
  greenBuf.buffer.slice(greenBuf.byteOffset, greenBuf.byteOffset + greenBuf.byteLength),
  graph.nodeCount,
);
const transitBuf = readFileSync(resolve("data/denmark-transit.bin"));
const transitGraph = parseTransitBin(
  transitBuf.buffer.slice(transitBuf.byteOffset, transitBuf.byteOffset + transitBuf.byteLength),
);
const traffic = new HistoricalTrafficModel(graph);
const schools: SchoolsDataset = JSON.parse(readFileSync(resolve("data/denmark-schools.json"), "utf-8"));
const houses: HousesDataset = JSON.parse(readFileSync(resolve("data/denmark-houses.json"), "utf-8"));
const avoid: AvoidAreasDataset = JSON.parse(readFileSync(resolve("data/denmark-avoid-areas.json"), "utf-8"));
const income: IncomeDataset = JSON.parse(readFileSync(resolve("data/denmark-income.geojson"), "utf-8"));
const facilities: { hospitals: HospitalPoint[] } = JSON.parse(
  readFileSync(resolve("data/denmark-facilities.json"), "utf-8"),
);

const activeMobility = new ActiveMobilityCache(graph);
const schoolEngine = new SchoolReachEngine(graph, activeMobility);
const transitEngine = new TransitEngine(graph, activeMobility, transitGraph);
const livability = new LivabilityEngine(
  graph,
  schoolEngine,
  schools.schools,
  houses.houses,
  avoid.areas,
  income,
  facilities.hospitals,
  green,
  transitEngine,
);

const edgeCost = traffic.getEdgeCosts("morning-peak");

console.log(
  `Loaded: ${graph.nodeCount.toLocaleString()} nodes | ${houses.houses.length.toLocaleString()} live homes (houses+apts) | ${schools.schools.length.toLocaleString()} schools | ${facilities.hospitals.length} hospitals | 41,241 playgrounds + 804k green pts\n`,
);

const offices = [
  { name: "CPH Center (08:00 Rush, 30m, ≤4.5M, 3+r)", lat: 55.6761, lon: 12.5683, budget: 4_500_000 },
  { name: "Lyngby / DTU (08:00 Rush, 30m, ≤4.5M, 3+r)", lat: 55.7856, lon: 12.5214, budget: 4_500_000 },
  { name: "Ballerup (08:00 Rush, 30m, ≤4.5M, 3+r)", lat: 55.7314, lon: 12.3633, budget: 4_500_000 },
  { name: "Aarhus C (08:00 Rush, 30m, ≤4.5M, 3+r)", lat: 56.1572, lon: 10.2107, budget: 4_500_000 },
];

for (let i = 0; i < offices.length; i++) {
  const o = offices[i];
  const res = livability.computePerfectSpotSpread(
    {
      workLat: o.lat,
      workLon: o.lon,
      maxCommuteMin: 30,
      maxBudgetDkk: o.budget,
      homeType: "all",
      minRooms: 3,
      sortBy: "fit",
      schoolMode: "bike",
      schoolMaxMin: 10,
      schoolType: "all",
      schoolTier: "top25",
      minAvoidKm: 2.5,
      includePrevention: true,
    },
    edgeCost,
  );
  const tag = i === 0 ? " (cold, incl. 1-time school+hospital fields)" : " (warm drag)";
  console.log(
    `[${o.name}]${tag}\n  total ${res.totalMs.toFixed(1)} ms | work Dijkstra ${res.solveMs.toFixed(1)} ms | Green-Red raster ${res.rasterMs.toFixed(1)} ms | ${res.dreamHouseCount} great / ${res.matchingHouseCount} homes`,
  );
  for (const h of res.topHouses.slice(0, 3)) {
    const kind = h.house.t === 2 ? "Apt  " : h.house.t === 1 ? "Townh" : "House";
    console.log(
      `    ${h.fitLabel} (${h.score}) | ${(h.house.p / 1e6).toFixed(2)}M ${kind} ${h.house.m2}m² ${h.house.r}r | ${Math.round(h.commuteMin)}m work | ${h.bestSchoolName ?? "—"} (${h.bestSchoolGpa?.toFixed(1) ?? "—"}, ${Math.round(h.schoolTravelMin ?? 0)}m bike) | ER: ${h.hospitalName ?? "—"} (${h.hospitalMin !== null ? Math.round(h.hospitalMin) + "m" : "—"}) | Play ${h.playgroundWalkMin ?? "—"}m | ${h.house.a}`,
    );
  }
}

const tight = livability.computePerfectSpotSpread(
  {
    workLat: 55.6761,
    workLon: 12.5683,
    maxCommuteMin: 20,
    maxBudgetDkk: 4_000_000,
    homeType: "house",
    minRooms: 4,
    sortBy: "fit",
    schoolMode: "bike",
    schoolMaxMin: 10,
    schoolType: "all",
    schoolTier: "top25",
    minAvoidKm: 2.5,
    includePrevention: true,
  },
  edgeCost,
);
console.log(`\n[Smart Fallback Test: House only, ≤4.0M, 4+r, 20m from CPH] total ${tight.totalMs.toFixed(1)} ms`);
console.log(`  relaxedNote: ${tight.relaxedNote}`);
for (const h of tight.topHouses.slice(0, 3)) {
  const kind = h.house.t === 2 ? "Apt  " : h.house.t === 1 ? "Townh" : "House";
  console.log(
    `    ${h.fitLabel} (${h.score}) | ${(h.house.p / 1e6).toFixed(2)}M ${kind} ${h.house.m2}m² ${h.house.r}r | ${Math.round(h.commuteMin)}m work | ${h.bestSchoolName ?? "—"} (${h.bestSchoolGpa?.toFixed(1) ?? "—"}, ${Math.round(h.schoolTravelMin ?? 0)}m bike) | ${h.house.a}`,
  );
}

// Test Transit & Bike+Train modes end-to-end inside LivabilityEngine
const relLbl = (t: number) => (t === 3 ? "Reliable" : t === 2 ? "Usually on time" : t === 1 ? "Delays common" : "—");
for (const mode of ["transit", "bike_transit"] as const) {
  const trRes = livability.computePerfectSpotSpread(
    {
      workLat: 55.6761,
      workLon: 12.5683,
      commuteMode: mode,
      maxCommuteMin: 45,
      maxBudgetDkk: 4_500_000,
      homeType: "all",
      minRooms: 3,
      sortBy: "fit",
      schoolMode: "bike",
      schoolMaxMin: 10,
      schoolType: "all",
      schoolTier: "top25",
      minAvoidKm: 2.5,
      includePrevention: true,
    },
    edgeCost,
  );
  console.log(
    `\n[CPH Center · ${mode} · 45m AM+PM avg · ≤4.5M · 3+r] total ${trRes.totalMs.toFixed(1)} ms (solve ${trRes.solveMs.toFixed(1)} ms + raster ${trRes.rasterMs.toFixed(1)} ms) | ${trRes.dreamHouseCount} great / ${trRes.matchingHouseCount} homes`,
  );
  for (const h of trRes.topHouses.slice(0, 4)) {
    const kind = h.house.t === 2 ? "Apt  " : h.house.t === 1 ? "Townh" : "House";
    console.log(
      `    ${h.fitLabel} (${h.score}) | ${(h.house.p / 1e6).toFixed(2)}M ${kind} ${h.house.m2}m² ${h.house.r}r | ${Math.round(h.commuteMin)}m ${mode} [${relLbl(h.commuteRelTier)}] | ${h.bestSchoolName ?? "—"} | ${h.house.a}`,
    );
  }
}
