// schools.ts - Official 2026 Danish School Reachability Engine (Walk 4.8 km/h & Bike 16 km/h)
// Uses a lazily-built symmetric (undirected non-motorway) active-mobility graph derived from RCH1
// so pedestrians & cyclists are never blocked by car one-way streets and school<->home distances match.

import {
  ActiveMobilityCache,
  ReachSolver,
  snapToNearestNode,
  type ActiveMobilityAssets,
  type RoadGraph,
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

/** The schools a filter covers (`allTyped`) and the ones in its tier (`qualifying`). */
function filterSchools(
  schools: readonly SchoolRecord[],
  filter: SchoolFilterOptions,
): { allTyped: SchoolRecord[]; qualifying: SchoolRecord[] } {
  if (filter.steinerOnly) {
    const steiner = schools.filter((s) => s.st === 1);
    return { allTyped: steiner, qualifying: steiner };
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
  if (filter.tier === "top10") {
    qualifying = sorted.slice(0, Math.max(1, Math.ceil(sorted.length * 0.1)));
  } else if (filter.tier === "top25") {
    qualifying = sorted.slice(0, Math.max(1, Math.ceil(sorted.length * 0.25)));
  } else if (filter.tier === "gpa85") {
    qualifying = sorted.filter((s) => s.g >= 8.5);
  } else {
    qualifying = sorted;
  }

  return { allTyped, qualifying };
}

export class SchoolReachEngine {
  private readonly activeMobility: ActiveMobilityCache;
  private assets: ActiveMobilityAssets | null = null;
  private solver: ReachSolver | null = null;

  constructor(carGraph: RoadGraph, activeMobility?: ActiveMobilityCache) {
    this.activeMobility = activeMobility ?? new ActiveMobilityCache(carGraph);
  }

  private ensureBuilt(): ActiveMobilityAssets {
    if (!this.assets) {
      this.assets = this.activeMobility.getAssets();
      this.solver = new ReachSolver(this.assets.graph);
    }
    return this.assets;
  }

  private getModeParams(mode: SchoolTravelMode) {
    const assets = this.ensureBuilt();
    return mode === "walk"
      ? { edgeCost: assets.walkCost, blockedEdges: assets.walkBlocked, snapSpeedMps: 4.8 / 3.6 }
      : { edgeCost: assets.bikeCost, blockedEdges: undefined, snapSpeedMps: 15.0 / 3.6 };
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
    const { timeSec, sourceIdx } = this.solver!.solveNearestSource(
      qualifying.map((s) => s.u),
      { maxTimeSec, edgeCost, blockedEdges },
    );
    return { timeSec, schoolIdx: sourceIdx, qualifying };
  }

  /**
   * Every school (of the filter's type, or every Steiner school) reachable from a point within
   * maxTimeSec by walk or bike, best first: Steiner by travel time, otherwise by the rank metric.
   * `qualifying` marks the ones in the filter's tier, the same set the Home Finder score uses.
   */
  nearbySchools(
    schools: readonly SchoolRecord[],
    filter: SchoolFilterOptions,
    lat: number,
    lon: number,
    travelMode: SchoolTravelMode,
    maxTimeSec: number,
  ): ReachableSchool[] {
    const graph = this.ensureBuilt().graph;
    const snap = snapToNearestNode(graph, lat, lon, 2500);
    if (!snap) return [];

    const { edgeCost, blockedEdges, snapSpeedMps } = this.getModeParams(travelMode);
    const initialCostSec = Math.min(maxTimeSec, snap.distanceMeters / snapSpeedMps);
    this.solver!.solve([{ node: snap.node, initialCostSec }], { maxTimeSec, edgeCost, blockedEdges });

    const { allTyped, qualifying } = filterSchools(schools, filter);
    const qualifyingIds = new Set(qualifying.map((s) => s.id));

    const reachable: ReachableSchool[] = [];
    for (const s of allTyped) {
      const tSec = this.solver!.getTimeSec(s.u);
      if (tSec <= maxTimeSec) {
        reachable.push({ school: s, travelSec: tSec, travelMin: tSec / 60, qualifying: qualifyingIds.has(s.id) });
      }
    }

    reachable.sort((a, b) =>
      filter.steinerOnly
        ? a.travelSec - b.travelSec
        : filter.rankBy === "gpa"
          ? b.school.g - a.school.g || b.school.ue - a.school.ue || a.travelSec - b.travelSec
          : b.school.ue - a.school.ue || b.school.g - a.school.g || a.travelSec - b.travelSec,
    );
    return reachable;
  }
}
