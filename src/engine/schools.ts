// schools.ts - Official 2026 Danish School Reachability Engine (Walk 4.8 km/h & Bike 16 km/h)
// Uses a lazily-built symmetric (undirected non-motorway) active-mobility graph derived from RCH1
// so pedestrians & cyclists are never blocked by car one-way streets and school<->home distances match.

import { snapToNearestNode, type RoadGraph, type SnapResult } from "./format.ts";
import { ReachSolver, type ReachResult, type SourceSeed } from "./solver.ts";
import { buildIsochroneContours, type IsochroneCollection } from "./contour.ts";

export type SchoolTravelMode = "walk" | "bike";
export type SchoolTypeFilter = "all" | "public" | "private";
export type SchoolRankMetric = "gpa" | "ue";
export type SchoolTierFilter = "top10" | "top25" | "gpa85" | "all";

export interface SchoolRecord {
  /** Official 6-digit STIL Afdelingsnummer */
  id: string;
  /** School name */
  n: string;
  /** 0 = Public (Folkeskole), 1 = Private / Friskole */
  t: 0 | 1;
  /** 1 = Official Rudolf Steiner / Waldorf school (exam-free / prøvefri) */
  st?: 1;
  /** Municipality (Kommune) */
  k: string;
  /** Official street address from STIL Institutionsregisteret */
  a?: string;
  /** Official 3-year 9th-grade exam GPA (Karakter) */
  g: number;
  /** Socioeconomic expected GPA (Forventet karakter) */
  e: number;
  /** Official Teaching Effect (Undervisningseffekt = g - e) */
  ue: number;
  /** Statistically significant teaching effect (1 = Ja, 0 = Nej) */
  sig: 0 | 1;
  lat: number;
  lon: number;
  /** Pre-snapped RCH1 road graph node ID */
  u: number;
  /** National rank by 3-year Exam GPA (1 = highest) */
  rg: number;
  /** National rank by Teaching Effect UE (1 = highest) */
  ru: number;
}

export interface SchoolsDataset {
  source: string;
  totalDaySchools: number;
  schools: SchoolRecord[];
}

export interface SchoolFilterOptions {
  schoolType: SchoolTypeFilter;
  rankBy: SchoolRankMetric;
  tier: SchoolTierFilter;
  steinerOnly?: boolean;
}

export interface ReachableSchool {
  school: SchoolRecord;
  travelSec: number;
  travelMin: number;
  qualifying: boolean;
}

export interface SchoolZonesResult {
  qualifyingCount: number;
  totalTypedCount: number;
  totalSchoolsCount: number;
  tierSummary: string;
  zonesGeojson: IsochroneCollection;
  schoolsGeojson: GeoJSON.FeatureCollection;
  solveMs: number;
  contourMs: number;
}

export interface HomeSchoolsResult {
  snap: SnapResult | null;
  homeGeojson: IsochroneCollection | null;
  reachable: ReachableSchool[];
  qualifyingReachableCount: number;
  solveMs: number;
  contourMs: number;
}

const METERS_PER_DEG_LAT = 111_320;
const SINUOSITY = 1.04; // Account for gentle curvature of contracted road segments

function bikeSpeedMps(rc: number): number {
  if (rc <= 2) return 0; // Motorway blocked
  if (rc <= 4) return 14.5 / 3.6; // Trunk with bike path
  if (rc <= 8) return 17.0 / 3.6; // Primary / Secondary Danish cykelsti
  if (rc <= 13) return 15.5 / 3.6; // Tertiary / Unclassified / Residential / Living
  return 13.0 / 3.6; // Service / tracks
}

function walkSpeedMps(rc: number): number {
  if (rc <= 4) return 0; // Motorways & trunks blocked for walking
  return 4.8 / 3.6; // Realistic door-to-door urban walking pace incl. crossings
}

function edgeDeciseconds(distMeters: number, speedMps: number): number {
  if (speedMps <= 0) return 65_535;
  const ds = Math.round((distMeters / speedMps) * 10);
  return Math.max(1, Math.min(65_000, ds));
}

function hasEdge(
  headOffsets: Uint32Array,
  edgeTarget: Uint32Array,
  u: number,
  target: number,
): boolean {
  const s = headOffsets[u];
  const e = headOffsets[u + 1];
  for (let i = s; i < e; i++) {
    if (edgeTarget[i] === target) return true;
  }
  return false;
}

/**
 * Builds a symmetric (undirected non-motorway) RoadGraph + Walk/Bike cost arrays from RCH1.
 * Runs once lazily (~30-45 ms for 907k nodes) so walking & cycling never loop around car one-way streets
 * and school->home == home->school exactly.
 */
function buildActiveMobilityGraph(carGraph: RoadGraph): {
  graph: RoadGraph;
  bikeCost: Uint16Array;
  bikeBlocked: Uint8Array;
  walkCost: Uint16Array;
  walkBlocked: Uint8Array;
} {
  const n = carGraph.nodeCount;
  const { nodeLat, nodeLon, headOffsets, edgeTarget, edgeClass } = carGraph;

  // Pass 1: count outgoing degree per node including missing reverse edges for rc >= 3
  const deg = new Uint32Array(n);
  let totalEdges = 0;
  for (let u = 0; u < n; u++) {
    const s = headOffsets[u];
    const e = headOffsets[u + 1];
    for (let idx = s; idx < e; idx++) {
      const rc = edgeClass[idx];
      if (rc <= 2) continue; // Never allow motorways for walk or bike
      const v = edgeTarget[idx];
      deg[u]++;
      totalEdges++;
      if (!hasEdge(headOffsets, edgeTarget, v, u)) {
        deg[v]++;
        totalEdges++;
      }
    }
  }

  const newHead = new Uint32Array(n + 1);
  for (let u = 0; u < n; u++) {
    newHead[u + 1] = newHead[u] + deg[u];
  }

  const newTarget = new Uint32Array(totalEdges);
  const newClass = new Uint8Array(totalEdges);
  const bikeCost = new Uint16Array(totalEdges);
  const bikeBlocked = new Uint8Array(totalEdges); // all 0 since motorways excluded
  const walkCost = new Uint16Array(totalEdges);
  const walkBlocked = new Uint8Array(totalEdges);
  const cursor = new Uint32Array(newHead.subarray(0, n));

  // Pass 2: fill forward + missing reverse edges with exact symmetric walk/bike costs
  for (let u = 0; u < n; u++) {
    const latU = nodeLat[u];
    const lonU = nodeLon[u];
    const cosLat = Math.cos((latU * Math.PI) / 180);
    const mpdl = METERS_PER_DEG_LAT * cosLat;
    const s = headOffsets[u];
    const e = headOffsets[u + 1];
    for (let idx = s; idx < e; idx++) {
      const rc = edgeClass[idx];
      if (rc <= 2) continue;
      const v = edgeTarget[idx];
      const dy = (nodeLat[v] - latU) * METERS_PER_DEG_LAT;
      const dx = (nodeLon[v] - lonU) * mpdl;
      const distM = Math.hypot(dx, dy) * SINUOSITY;

      const bc = edgeDeciseconds(distM, bikeSpeedMps(rc));
      const wc = edgeDeciseconds(distM, walkSpeedMps(rc));
      const wBlk = rc <= 4 ? 1 : 0;

      const p1 = cursor[u]++;
      newTarget[p1] = v;
      newClass[p1] = rc;
      bikeCost[p1] = bc;
      walkCost[p1] = wc;
      walkBlocked[p1] = wBlk;

      if (!hasEdge(headOffsets, edgeTarget, v, u)) {
        const p2 = cursor[v]++;
        newTarget[p2] = u;
        newClass[p2] = rc;
        bikeCost[p2] = bc;
        walkCost[p2] = wc;
        walkBlocked[p2] = wBlk;
      }
    }
  }

  const graph: RoadGraph = {
    ...carGraph,
    edgeCount: totalEdges,
    headOffsets: newHead,
    edgeTarget: newTarget,
    edgeCost: bikeCost,
    edgeClass: newClass,
  };

  return { graph, bikeCost, bikeBlocked, walkCost, walkBlocked };
}

export function filterSchools(
  schools: readonly SchoolRecord[],
  filter: SchoolFilterOptions,
): { allTyped: SchoolRecord[]; qualifying: SchoolRecord[]; tierSummary: string } {
  if (filter.steinerOnly) {
    const steiner = schools.filter((s) => s.st === 1);
    return {
      allTyped: steiner,
      qualifying: steiner,
      tierSummary: `Rudolf Steiner (${steiner.length})`,
    };
  }

  const allTyped = schools.filter((s) => {
    if (s.st === 1 && s.g === 0) return false;
    if (filter.schoolType === "public") return s.t === 0;
    if (filter.schoolType === "private") return s.t === 1;
    return true;
  });

  const sorted = [...allTyped].sort((a, b) =>
    filter.rankBy === "gpa"
      ? b.g - a.g || b.ue - a.ue
      : b.ue - a.ue || b.g - a.g,
  );

  let qualifying: SchoolRecord[];
  let tierSummary: string;

  if (filter.tier === "top10") {
    const k = Math.max(1, Math.ceil(sorted.length * 0.1));
    qualifying = sorted.slice(0, k);
    const cutoff = qualifying[qualifying.length - 1];
    tierSummary =
      filter.rankBy === "gpa"
        ? `Top 10% (GPA ≥ ${cutoff ? cutoff.g.toFixed(1) : "—"})`
        : `Top 10% (UE ≥ ${cutoff ? `${cutoff.ue >= 0 ? "+" : ""}${cutoff.ue.toFixed(1)}` : "—"})`;
  } else if (filter.tier === "top25") {
    const k = Math.max(1, Math.ceil(sorted.length * 0.25));
    qualifying = sorted.slice(0, k);
    const cutoff = qualifying[qualifying.length - 1];
    tierSummary =
      filter.rankBy === "gpa"
        ? `Top 25% (GPA ≥ ${cutoff ? cutoff.g.toFixed(1) : "—"})`
        : `Top 25% (UE ≥ ${cutoff ? `${cutoff.ue >= 0 ? "+" : ""}${cutoff.ue.toFixed(1)}` : "—"})`;
  } else if (filter.tier === "gpa85") {
    qualifying = sorted.filter((s) => s.g >= 8.5);
    tierSummary = `GPA ≥ 8.5`;
  } else {
    qualifying = sorted;
    tierSummary = `All ${sorted.length.toLocaleString()} schools`;
  }

  return { allTyped, qualifying, tierSummary };
}

interface CachedZoneSolve {
  key: string;
  dist: Uint32Array;
  visitedGen: Uint32Array;
  settledNodes: Uint32Array;
  settledCount: number;
  generation: number;
  costUnitScale: number;
  qualifyingCount: number;
  totalTypedCount: number;
  tierSummary: string;
  schoolsGeojson: GeoJSON.FeatureCollection;
  solveMs: number;
}

export class SchoolReachEngine {
  private readonly carGraph: RoadGraph;
  private activeGraph: RoadGraph | null = null;
  private bikeCost: Uint16Array | null = null;
  private walkCost: Uint16Array | null = null;
  private walkBlocked: Uint8Array | null = null;
  private zoneSolver: ReachSolver | null = null;
  private homeSolver: ReachSolver | null = null;
  private cachedZone: CachedZoneSolve | null = null;

  constructor(carGraph: RoadGraph) {
    this.carGraph = carGraph;
  }

  private ensureBuilt(): void {
    if (this.activeGraph) return;
    const built = buildActiveMobilityGraph(this.carGraph);
    this.activeGraph = built.graph;
    this.bikeCost = built.bikeCost;
    this.walkCost = built.walkCost;
    this.walkBlocked = built.walkBlocked;
    this.zoneSolver = new ReachSolver(built.graph);
    this.homeSolver = new ReachSolver(built.graph);
  }

  /** Expose the shared symmetric Walk/Bike graph & costs for TransitEngine first/last mile. */
  getActiveMobilityAssets(): {
    graph: RoadGraph;
    walkCost: Uint16Array;
    walkBlocked: Uint8Array;
    bikeCost: Uint16Array;
  } {
    this.ensureBuilt();
    return {
      graph: this.activeGraph!,
      walkCost: this.walkCost!,
      walkBlocked: this.walkBlocked!,
      bikeCost: this.bikeCost!,
    };
  }

  private getModeParams(mode: SchoolTravelMode) {
    this.ensureBuilt();
    return mode === "walk"
      ? {
          edgeCost: this.walkCost!,
          blockedEdges: this.walkBlocked!,
          snapSpeedMps: 4.8 / 3.6,
          offRoadSpeedKmh: 4.8,
        }
      : {
          edgeCost: this.bikeCost!,
          blockedEdges: undefined,
          snapSpeedMps: 15.0 / 3.6,
          offRoadSpeedKmh: 12.0,
        };
  }

  /**
   * Compute dense per-node minimum walk/bike time (seconds) AND exact originating qualifying school index
   * from any qualifying top school to every road node (time = 1e9, schoolIdx = -1 if > maxTimeSec).
   * Guarantees 100% consistent school name, GPA, and exact road-network travel time.
   */
  computeNodeSchoolField(
    schools: readonly SchoolRecord[],
    filter: SchoolFilterOptions,
    travelMode: SchoolTravelMode,
    maxTimeSec: number,
  ): { timeSec: Float32Array; schoolIdx: Int32Array; qualifying: SchoolRecord[] } {
    this.ensureBuilt();
    const graph = this.activeGraph!;
    const { qualifying } = filterSchools(schools, filter);
    const { edgeCost, blockedEdges } = this.getModeParams(travelMode);

    const n = graph.nodeCount;
    const scale = graph.costUnitScale;
    const maxCost = Math.max(1, Math.round(maxTimeSec * scale));
    const timeSec = new Float32Array(n);
    const schoolIdx = new Int32Array(n);
    timeSec.fill(1e9);
    schoolIdx.fill(-1);

    if (qualifying.length === 0) {
      return { timeSec, schoolIdx, qualifying };
    }

    // Compact Dial's multi-source Dijkstra propagating exact source school index
    // (tie-break equal distance toward higher-ranked qualifying school since qualifying is already sorted!)
    const dist = new Uint32Array(n);
    dist.fill(0xffffffff);
    const bucketHead = new Int32Array(maxCost + 2);
    bucketHead.fill(-1);
    const prev = new Int32Array(n);
    const next = new Int32Array(n);
    const { headOffsets, edgeTarget } = graph;

    let queued = 0;
    for (let i = 0; i < qualifying.length; i++) {
      const u = qualifying[i].u;
      if (dist[u] === 0) continue; // Keep higher-ranked school at same node
      dist[u] = 0;
      schoolIdx[u] = i;
      const h = bucketHead[0];
      prev[u] = -1;
      next[u] = h;
      if (h !== -1) prev[h] = u;
      bucketHead[0] = u;
      queued++;
    }

    const invScale = 1 / scale;
    for (let b = 0; b <= maxCost && queued > 0; b++) {
      let u = bucketHead[b];
      if (u === -1) continue;
      bucketHead[b] = -1;
      while (u !== -1) {
        const nextU = next[u];
        queued--;
        timeSec[u] = b * invScale;
        const srcIdx = schoolIdx[u];

        const s = headOffsets[u];
        const e = headOffsets[u + 1];
        for (let ei = s; ei < e; ei++) {
          if (blockedEdges && blockedEdges[ei] !== 0) continue;
          const v = edgeTarget[ei];
          const nd = b + edgeCost[ei];
          if (nd > maxCost) continue;
          const oldD = dist[v];
          if (nd < oldD) {
            if (oldD !== 0xffffffff) {
              const p = prev[v];
              const nx = next[v];
              if (p !== -1) next[p] = nx;
              else bucketHead[oldD] = nx;
              if (nx !== -1) prev[nx] = p;
              queued--;
            }
            dist[v] = nd;
            schoolIdx[v] = srcIdx;
            const h = bucketHead[nd];
            prev[v] = -1;
            next[v] = h;
            if (h !== -1) prev[h] = v;
            bucketHead[nd] = v;
            queued++;
          } else if (nd === oldD && srcIdx < schoolIdx[v]) {
            schoolIdx[v] = srcIdx;
          }
        }
        u = nextU;
      }
    }

    return { timeSec, schoolIdx, qualifying };
  }

  /**
   * Compute unified multi-source "Sweet Spot" zones around all qualifying top schools.
   * Caches the Dijkstra distance field so zooming/panning re-contours in ~4-10 ms without re-solving.
   */
  computeSweetSpotZones(
    schools: readonly SchoolRecord[],
    filter: SchoolFilterOptions,
    travelMode: SchoolTravelMode,
    maxTimeSec: number,
    clipBbox?: readonly [number, number, number, number],
  ): SchoolZonesResult {
    this.ensureBuilt();
    const graph = this.activeGraph!;
    const key = `${travelMode}:${maxTimeSec}:${filter.schoolType}:${filter.rankBy}:${filter.tier}`;

    let zone = this.cachedZone && this.cachedZone.key === key ? this.cachedZone : null;

    if (!zone) {
      const { allTyped, qualifying, tierSummary } = filterSchools(schools, filter);
      const qualifyingIds = new Set(qualifying.map((s) => s.id));
      const { edgeCost, blockedEdges } = this.getModeParams(travelMode);

      const sources: SourceSeed[] = qualifying.map((s) => ({ node: s.u }));
      const reach = this.zoneSolver!.solve(sources, {
        maxTimeSec,
        edgeCost,
        blockedEdges,
      });

      const totalCount = Math.max(1, schools.length);
      const top10Cut = Math.ceil(totalCount * 0.1);
      const top25Cut = Math.ceil(totalCount * 0.25);

      const schoolsGeojson: GeoJSON.FeatureCollection = {
        type: "FeatureCollection",
        features: allTyped.map((s) => {
          const r = filter.rankBy === "gpa" ? s.rg : s.ru;
          const band = r <= top10Cut ? 3 : r <= top25Cut ? 2 : r <= totalCount * 0.55 ? 1 : 0;
          return {
            type: "Feature",
            properties: {
              id: s.id,
              n: s.n,
              t: s.t,
              k: s.k,
              a: s.a ?? "",
              g: s.g,
              e: s.e,
              ue: s.ue,
              sig: s.sig,
              rg: s.rg,
              ru: s.ru,
              q: qualifyingIds.has(s.id) ? 1 : 0,
              band,
            },
            geometry: {
              type: "Point",
              coordinates: [s.lon, s.lat],
            },
          };
        }),
      };

      zone = {
        key,
        dist: reach.dist,
        visitedGen: reach.visitedGen,
        settledNodes: reach.settledNodes,
        settledCount: reach.settledCount,
        generation: reach.generation,
        costUnitScale: reach.costUnitScale,
        qualifyingCount: qualifying.length,
        totalTypedCount: allTyped.length,
        tierSummary,
        schoolsGeojson,
        solveMs: reach.elapsedMs,
      };
      this.cachedZone = zone;
    }

    const reachView: ReachResult = {
      settledCount: zone.settledCount,
      settledNodes: zone.settledNodes,
      dist: zone.dist,
      visitedGen: zone.visitedGen,
      generation: zone.generation,
      costUnitScale: zone.costUnitScale,
      algorithm: "dial",
      elapsedMs: zone.solveMs,
    };

    const { offRoadSpeedKmh } = this.getModeParams(travelMode);
    const halfSec = Math.round(maxTimeSec * 0.5);
    const isWalk = travelMode === "walk";

    const zonesGeojson = buildIsochroneContours(graph, reachView, {
      thresholdsSec: [halfSec, maxTimeSec],
      maxGridDim: clipBbox ? 300 : 420,
      targetCellMeters: isWalk ? 45 : 95,
      maxOffRoadMeters: isWalk ? 180 : 380,
      offRoadSpeedKmh,
      smoothPasses: 1,
      clipBbox,
    });

    return {
      qualifyingCount: zone.qualifyingCount,
      totalTypedCount: zone.totalTypedCount,
      totalSchoolsCount: schools.length,
      tierSummary: zone.tierSummary,
      zonesGeojson,
      schoolsGeojson: zone.schoolsGeojson,
      solveMs: zone.solveMs,
      contourMs: zonesGeojson.meta.contourMs,
    };
  }

  /**
   * Evaluate a candidate Home pin: find all ranked Danish schools reachable within maxTimeSec
   * by Walk or Bike, plus draw the exact razor-sharp Home reachability isochrone.
   */
  queryHomeSchools(
    schools: readonly SchoolRecord[],
    filter: SchoolFilterOptions,
    lat: number,
    lon: number,
    travelMode: SchoolTravelMode,
    maxTimeSec: number,
  ): HomeSchoolsResult {
    this.ensureBuilt();
    const graph = this.activeGraph!;
    const snap = snapToNearestNode(graph, lat, lon, 2500);
    if (!snap) {
      return {
        snap: null,
        homeGeojson: null,
        reachable: [],
        qualifyingReachableCount: 0,
        solveMs: 0,
        contourMs: 0,
      };
    }

    const { edgeCost, blockedEdges, snapSpeedMps, offRoadSpeedKmh } = this.getModeParams(travelMode);
    const initialCostSec = Math.min(maxTimeSec, snap.distanceMeters / snapSpeedMps);
    const reach = this.homeSolver!.solve([{ node: snap.node, initialCostSec }], {
      maxTimeSec,
      edgeCost,
      blockedEdges,
    });

    const { allTyped, qualifying } = filterSchools(schools, filter);
    const qualifyingIds = new Set(qualifying.map((s) => s.id));

    const reachable: ReachableSchool[] = [];
    for (let i = 0; i < allTyped.length; i++) {
      const s = allTyped[i];
      const tSec = this.homeSolver!.getTimeSec(s.u);
      if (tSec <= maxTimeSec) {
        reachable.push({
          school: s,
          travelSec: tSec,
          travelMin: tSec / 60,
          qualifying: qualifyingIds.has(s.id),
        });
      }
    }

    reachable.sort((a, b) =>
      filter.rankBy === "gpa"
        ? b.school.g - a.school.g || b.school.ue - a.school.ue || a.travelSec - b.travelSec
        : b.school.ue - a.school.ue || b.school.g - a.school.g || a.travelSec - b.travelSec,
    );

    const qualifyingReachableCount = reachable.reduce((acc, r) => acc + (r.qualifying ? 1 : 0), 0);

    const isWalk = travelMode === "walk";
    const halfSec = Math.round(maxTimeSec * 0.5);
    const homeGeojson = buildIsochroneContours(graph, reach, {
      thresholdsSec: [halfSec, maxTimeSec],
      maxGridDim: 220,
      targetCellMeters: isWalk ? 35 : 70,
      maxOffRoadMeters: isWalk ? 160 : 320,
      offRoadSpeedKmh,
      smoothPasses: 1,
    });

    return {
      snap,
      homeGeojson,
      reachable,
      qualifyingReachableCount,
      solveMs: reach.elapsedMs,
      contourMs: homeGeojson.meta.contourMs,
    };
  }
}
