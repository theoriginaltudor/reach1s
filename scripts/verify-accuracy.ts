// verify-accuracy.ts - Validate reach1s driving times against Google Maps ground truth,
// live OSRM (router.project-osrm.org), and live Valhalla (valhalla1.openstreetmap.de).
// Run: npm run verify:accuracy [-- --offline]

import fs from "node:fs";
import path from "node:path";
import { parseRchGraph, snapToNearestNode } from "../src/engine/format.ts";
import { ReachSolver } from "../src/engine/solver.ts";
import { HistoricalTrafficModel, TRAFFIC_PROFILES } from "../src/engine/traffic.ts";

interface ReferenceRoute {
  label: string;
  category: "urban" | "regional" | "intercity" | "jutland" | "funen";
  origin: readonly [number, number]; // [lat, lon]
  dest: readonly [number, number];   // [lat, lon]
  /** Live Google Maps (normal traffic) baseline in minutes, when recorded for exact coordinates. */
  googleMapsMin?: number;
}

const GRAPH_PATH = path.resolve(process.cwd(), "data/denmark-car.bin");

const ROUTES: ReferenceRoute[] = [
  // Urban Copenhagen
  { label: "CPH Center -> Rigshospitalet", category: "urban", origin: [55.6761, 12.5683], dest: [55.6961, 12.5668] },
  { label: "CPH Center -> CPH Terminal 3", category: "urban", origin: [55.6761, 12.5683], dest: [55.6290, 12.6494] },
  { label: "CPH Center -> Kongens Lyngby", category: "urban", origin: [55.6761, 12.5683], dest: [55.7704, 12.5038] },
  { label: "CPH Center -> Dragør", category: "urban", origin: [55.6761, 12.5683], dest: [55.5936, 12.6716] },
  // Regional Zealand (with live Google Maps normal-traffic baselines recorded for exact coords)
  { label: "CPH Center -> Roskilde", category: "regional", origin: [55.6761, 12.5683], dest: [55.6415, 12.0803], googleMapsMin: 40 },
  { label: "CPH Center -> Hillerød", category: "regional", origin: [55.6761, 12.5683], dest: [55.9279, 12.3008] },
  { label: "CPH Center -> Køge", category: "regional", origin: [55.6761, 12.5683], dest: [55.4580, 12.1821], googleMapsMin: 42 },
  { label: "CPH Center -> Helsingør", category: "regional", origin: [55.6761, 12.5683], dest: [56.0361, 12.6136], googleMapsMin: 47 },
  { label: "CPH Center -> Ringsted", category: "regional", origin: [55.6761, 12.5683], dest: [55.4426, 11.7901], googleMapsMin: 51 },
  { label: "CPH Center -> Holbæk", category: "regional", origin: [55.6761, 12.5683], dest: [55.7175, 11.7128] },
  { label: "CPH Center -> Slagelse", category: "regional", origin: [55.6761, 12.5683], dest: [55.4028, 11.3546], googleMapsMin: 67 },
  // Intercity
  { label: "CPH Center -> Odense", category: "intercity", origin: [55.6761, 12.5683], dest: [55.4038, 10.4024], googleMapsMin: 112 },
  { label: "CPH Center -> Aarhus", category: "intercity", origin: [55.6761, 12.5683], dest: [56.1572, 10.2107] },
  // Jutland & Funen
  { label: "Aarhus -> Randers", category: "jutland", origin: [56.1572, 10.2107], dest: [56.4607, 10.0364] },
  { label: "Aarhus -> Silkeborg", category: "jutland", origin: [56.1572, 10.2107], dest: [56.1697, 9.5451] },
  { label: "Aarhus -> Vejle", category: "jutland", origin: [56.1572, 10.2107], dest: [55.7093, 9.5357] },
  { label: "Odense -> Svendborg", category: "funen", origin: [55.4038, 10.4024], dest: [55.0598, 10.6068] },
  { label: "Aalborg -> Frederikshavn", category: "jutland", origin: [57.0488, 9.9217], dest: [57.4407, 10.5366] },
];

async function queryOSRM(a: readonly [number, number], b: readonly [number, number]): Promise<number | null> {
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${a[1]},${a[0]};${b[1]},${b[0]}?overview=false`;
    const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!r.ok) return null;
    const j = (await r.json()) as { routes?: { duration: number }[] };
    return j.routes?.[0] ? j.routes[0].duration / 60 : null;
  } catch {
    return null;
  }
}

async function queryValhalla(a: readonly [number, number], b: readonly [number, number]): Promise<number | null> {
  try {
    const r = await fetch("https://valhalla1.openstreetmap.de/route", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        locations: [
          { lat: a[0], lon: a[1] },
          { lat: b[0], lon: b[1] },
        ],
        costing: "auto",
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) return null;
    const j = (await r.json()) as { trip?: { summary?: { time: number } } };
    return j.trip?.summary ? j.trip.summary.time / 60 : null;
  } catch {
    return null;
  }
}

function fmtMin(v: number | null | undefined): string {
  return v == null ? "    — " : `${v.toFixed(1).padStart(5)}m`;
}

function fmtPct(actual: number, ref: number | null | undefined): string {
  if (ref == null || ref <= 0) return "     —";
  const pct = ((actual - ref) / ref) * 100;
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`.padStart(6);
}

async function main() {
  if (!fs.existsSync(GRAPH_PATH)) {
    console.error(`Missing graph at ${GRAPH_PATH}. Run: npm run data:denmark`);
    process.exit(1);
  }

  const offline = process.argv.includes("--offline");
  const buf = fs.readFileSync(GRAPH_PATH);
  const graph = parseRchGraph(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const solver = new ReachSolver(graph);

  const solvedByOrigin = new Map<string, Uint32Array>();
  const getReachMin = (a: readonly [number, number], b: readonly [number, number]): number => {
    const key = `${a[0]},${a[1]}`;
    let dist = solvedByOrigin.get(key);
    if (!dist) {
      const sa = snapToNearestNode(graph, a[0], a[1]);
      if (!sa) throw new Error(`Failed to snap origin ${key}`);
      solver.solve([{ node: sa.node }], { maxTimeSec: Infinity, algorithm: "heap" });
      dist = solver.snapshotBaseline();
      solvedByOrigin.set(key, dist);
    }
    const sb = snapToNearestNode(graph, b[0], b[1]);
    if (!sb) throw new Error(`Failed to snap dest ${b}`);
    return dist[sb.node] / (graph.costUnitScale * 60);
  };

  console.log("=== reach1s Travel-Time Accuracy Verification ===");
  console.log(
    `${"Route".padEnd(28)} ${"reach1s".padStart(7)}  ${"GMaps".padStart(6)} ${"ΔGMaps".padStart(6)}  ${"OSRM".padStart(6)} ${"ΔOSRM".padStart(6)}  ${"Valh.".padStart(6)}`,
  );
  console.log("-".repeat(78));

  const gmapsAbsErrs: number[] = [];
  const osrmAbsErrs: number[] = [];

  for (const rt of ROUTES) {
    const r1s = getReachMin(rt.origin, rt.dest);
    const [osrm, val] = offline
      ? [null, null]
      : await Promise.all([queryOSRM(rt.origin, rt.dest), queryValhalla(rt.origin, rt.dest)]);

    if (rt.googleMapsMin != null) {
      gmapsAbsErrs.push(Math.abs((r1s - rt.googleMapsMin) / rt.googleMapsMin) * 100);
    }
    if (osrm != null && rt.label !== "CPH Center -> Aarhus") {
      osrmAbsErrs.push(Math.abs((r1s - osrm) / osrm) * 100);
    }

    console.log(
      `${rt.label.padEnd(28)} ${fmtMin(r1s).padStart(7)}  ${fmtMin(rt.googleMapsMin)} ${fmtPct(r1s, rt.googleMapsMin)}  ${fmtMin(osrm)} ${fmtPct(r1s, osrm)}  ${fmtMin(val)}`,
    );
  }

  console.log("-".repeat(78));
  if (gmapsAbsErrs.length > 0) {
    const mape = gmapsAbsErrs.reduce((a, b) => a + b, 0) / gmapsAbsErrs.length;
    console.log(`Google Maps MAPE (${gmapsAbsErrs.length} routes): ${mape.toFixed(2)}%`);
  }
  if (osrmAbsErrs.length > 0) {
    const mape = osrmAbsErrs.reduce((a, b) => a + b, 0) / osrmAbsErrs.length;
    console.log(`OSRM MAPE        (${osrmAbsErrs.length} routes): ${mape.toFixed(2)}%`);
  }

  // Time-of-day historical traffic sanity check (inbound vs outbound asymmetry)
  console.log("\n=== Historical Time-of-Day Traffic Estimates (minutes) ===");
  const trafficModel = new HistoricalTrafficModel(graph);
  const todRoutes: { label: string; a: readonly [number, number]; b: readonly [number, number] }[] = [
    { label: "CPH -> Kongens Lyngby (metro)", a: [55.6761, 12.5683], b: [55.7704, 12.5038] },
    { label: "CPH -> Roskilde (outbound)", a: [55.6761, 12.5683], b: [55.6415, 12.0803] },
    { label: "Roskilde -> CPH (inbound)", a: [55.6415, 12.0803], b: [55.6761, 12.5683] },
    { label: "CPH -> Køge (outbound)", a: [55.6761, 12.5683], b: [55.4580, 12.1821] },
    { label: "Køge -> CPH (inbound)", a: [55.4580, 12.1821], b: [55.6761, 12.5683] },
    { label: "CPH -> Helsingør (outbound)", a: [55.6761, 12.5683], b: [56.0361, 12.6136] },
    { label: "CPH -> Odense (intercity)", a: [55.6761, 12.5683], b: [55.4038, 10.4024] },
  ];

  console.log(
    `${"Route".padEnd(30)} ${TRAFFIC_PROFILES.map((p) => p.shortLabel.padStart(7)).join(" ")}`,
  );
  console.log("-".repeat(72));

  // Precompute edge costs and report build cost
  const profileCosts = new Map<string, Uint16Array>();
  for (const p of TRAFFIC_PROFILES) {
    profileCosts.set(p.id, trafficModel.getEdgeCosts(p.id));
  }

  for (const r of todRoutes) {
    const sa = snapToNearestNode(graph, r.a[0], r.a[1])!;
    const sb = snapToNearestNode(graph, r.b[0], r.b[1])!;
    const vals = TRAFFIC_PROFILES.map((p) => {
      solver.solve([{ node: sa.node }], { maxTimeSec: 12_000, algorithm: "heap", edgeCost: profileCosts.get(p.id) });
      return `${(solver.getTimeSec(sb.node) / 60).toFixed(1)}m`.padStart(7);
    });
    console.log(`${r.label.padEnd(30)} ${vals.join(" ")}`);
  }
}

main();
