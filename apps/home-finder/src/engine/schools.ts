// schools.ts - Official 2026 Danish School Reachability Engine (Walk 4.8 km/h & Bike 16 km/h)
// Uses a lazily-built symmetric (undirected non-motorway) active-mobility graph derived from RCH1
// so pedestrians & cyclists are never blocked by car one-way streets and school<->home distances match.

import {
  ActiveMobilityCache,
  ReachSolver,
  buildIsochroneContours,
  snapToNearestNode,
  type ActiveMobilityAssets,
  type IsochroneCollection,
  type ReachResult,
  type RoadGraph,
  type SnapResult,
  type SourceSeed,
} from "@reach1s/core";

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

function filterSchools(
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
  private readonly activeMobility: ActiveMobilityCache;
  private assets: ActiveMobilityAssets | null = null;
  private zoneSolver: ReachSolver | null = null;
  private homeSolver: ReachSolver | null = null;
  private cachedZone: CachedZoneSolve | null = null;

  constructor(carGraph: RoadGraph, activeMobility?: ActiveMobilityCache) {
    this.activeMobility = activeMobility ?? new ActiveMobilityCache(carGraph);
  }

  private ensureBuilt(): ActiveMobilityAssets {
    if (!this.assets) {
      this.assets = this.activeMobility.getAssets();
      this.zoneSolver = new ReachSolver(this.assets.graph);
      this.homeSolver = new ReachSolver(this.assets.graph);
    }
    return this.assets;
  }

  private getModeParams(mode: SchoolTravelMode) {
    const assets = this.ensureBuilt();
    return mode === "walk"
      ? {
          edgeCost: assets.walkCost,
          blockedEdges: assets.walkBlocked,
          snapSpeedMps: 4.8 / 3.6,
          offRoadSpeedKmh: 4.8,
        }
      : {
          edgeCost: assets.bikeCost,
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
    const { qualifying } = filterSchools(schools, filter);
    const { edgeCost, blockedEdges } = this.getModeParams(travelMode);
    const { timeSec, sourceIdx } = this.homeSolver!.solveNearestSource(
      qualifying.map((s) => s.u),
      { maxTimeSec, edgeCost, blockedEdges },
    );
    return { timeSec, schoolIdx: sourceIdx, qualifying };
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
    const graph = this.ensureBuilt().graph;
    const key = filter.steinerOnly
      ? `${travelMode}:${maxTimeSec}:steiner`
      : `${travelMode}:${maxTimeSec}:${filter.schoolType}:${filter.rankBy}:${filter.tier}`;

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
          // Steiner schools are exam-free, so they have no rank band; give them the top colour.
          const band = filter.steinerOnly
            ? 3
            : r <= top10Cut ? 3 : r <= top25Cut ? 2 : r <= totalCount * 0.55 ? 1 : 0;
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
              st: s.st ?? 0,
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
    const graph = this.ensureBuilt().graph;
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
      filter.steinerOnly
        ? a.travelSec - b.travelSec
        : filter.rankBy === "gpa"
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
