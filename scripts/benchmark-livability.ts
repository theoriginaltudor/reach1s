import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  parseRchGraph,
  HistoricalTrafficModel,
  SchoolReachEngine,
  LivabilityEngine,
  type SchoolsDataset,
  type HousesDataset,
  type AvoidAreasDataset,
  type IncomeDataset,
} from "../src/engine/index.ts";

const binBuf = readFileSync(resolve("data/denmark-car.bin"));
const graph = parseRchGraph(
  binBuf.buffer.slice(binBuf.byteOffset, binBuf.byteOffset + binBuf.byteLength),
);
const traffic = new HistoricalTrafficModel(graph);
const schools: SchoolsDataset = JSON.parse(readFileSync(resolve("data/denmark-schools.json"), "utf-8"));
const houses: HousesDataset = JSON.parse(readFileSync(resolve("data/denmark-houses.json"), "utf-8"));
const avoid: AvoidAreasDataset = JSON.parse(readFileSync(resolve("data/denmark-avoid-areas.json"), "utf-8"));
const income: IncomeDataset = JSON.parse(readFileSync(resolve("data/denmark-income.geojson"), "utf-8"));

const schoolEngine = new SchoolReachEngine(graph);
const livability = new LivabilityEngine(
  graph,
  schoolEngine,
  schools.schools,
  houses.houses,
  avoid.areas,
  income,
);

const edgeCost = traffic.getEdgeCosts("morning-peak");

console.log(
  `Loaded: ${graph.nodeCount.toLocaleString()} road nodes | ${houses.houses.length.toLocaleString()} live houses | ${schools.schools.length.toLocaleString()} official schools | ${income.features.length} income municipalities | ${avoid.areas.length} list areas\n`,
);

const offices = [
  { name: "CPH Center (08:00 Rush, 45m, ≤6M)", lat: 55.6761, lon: 12.5683, budget: 6_000_000 },
  { name: "Lyngby / DTU (08:00 Rush, 45m, ≤6M)", lat: 55.7856, lon: 12.5214, budget: 6_000_000 },
  { name: "Ballerup (08:00 Rush, 45m, ≤5M)", lat: 55.7314, lon: 12.3633, budget: 5_000_000 },
  { name: "Aarhus C (08:00 Rush, 45m, ≤5M)", lat: 56.1572, lon: 10.2107, budget: 5_000_000 },
];

for (let i = 0; i < offices.length; i++) {
  const o = offices[i];
  const res = livability.computePerfectSpotSpread({
    workLat: o.lat,
    workLon: o.lon,
    maxCommuteMin: 45,
    maxBudgetDkk: o.budget,
    schoolMode: "bike",
    schoolMaxMin: 10,
    schoolType: "all",
    schoolTier: "top25",
    minAvoidKm: 2.5,
    includePrevention: true,
    edgeCost,
  });
  const tag = i === 0 ? " (cold, incl. 1-time school field)" : " (warm drag)";
  console.log(
    `[${o.name}]${tag}\n  total ${res.totalMs.toFixed(1)} ms | work Dijkstra ${res.solveMs.toFixed(1)} ms | Green-Red raster ${res.rasterMs.toFixed(1)} ms | ${res.dreamHouseCount} ideal / ${res.matchingHouseCount} houses under budget`,
  );
  for (const h of res.topHouses.slice(0, 3)) {
    console.log(
      `    Score ${h.score} | ${(h.house.p / 1e6).toFixed(2)}M DKK | ${h.house.m2}m² | ${h.commuteMin.toFixed(0)}m drive | ${h.bestSchoolName ?? "—"} (${h.bestSchoolGpa?.toFixed(1) ?? "—"}) | ${h.nearestAvoidKm.toFixed(1)}km clear | ${h.house.a}`,
    );
  }
}
