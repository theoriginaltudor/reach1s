// optimizer.ts - Milestone 2 Emergency & Healthcare Access Optimizer
// Runs 100% client-side on top of the RCH1 road graph + RPOP population vector:
//  1) Single-pass multi-source Dijkstra for national baseline coverage
//  2) Early-stopping delta Dijkstra (~2-6ms) for real-time candidate facility impact
//  3) One-click national "Find Best Site" optimizer scanning top underserved hotspots (~150ms)

import { approxDistKm, type RoadGraph } from "./format.ts";
import type { ReachSolver } from "./solver.ts";
import { buildIsochroneContours, type IsochroneCollection } from "./contour.ts";

const RPOP_MAGIC = 0x504f5052;
const RPOP_VERSION = 1;

export type FacilityLayerId = "hospitals" | "fire_stations" | "ambulances" | "aeds";

export interface FacilityPoint {
  /** Facility name / description from OSM. */
  n: string;
  lat: number;
  lon: number;
  /** Pre-snapped RCH1 road graph node ID. */
  u: number;
  /** Optional flag (1 = emergency=yes for acute hospitals). */
  e?: number;
}

export interface FacilitiesDataset {
  hospitals: FacilityPoint[];
  fire_stations: FacilityPoint[];
  ambulances: FacilityPoint[];
  aeds: FacilityPoint[];
}

export interface LayerConfig {
  id: FacilityLayerId;
  label: string;
  shortLabel: string;
  /** Target response SLA in seconds (e.g. 15 min = 900s for hospitals). */
  targetSec: number;
  /** Isochrone contour bands (seconds) for existing baseline coverage. */
  baselineThresholdsSec: readonly number[];
  /** Max horizon for baseline multi-source solve (seconds). */
  baselineMaxSec: number;
  /** Max horizon for candidate delta solve (seconds). */
  candidateMaxSec: number;
  /** Minimum travel-time reduction (seconds) to count a resident as meaningfully improved. */
  minImproveSec: number;
  /** Min spacing (km) between candidate hotspots during national optimization. */
  optMinSpacingKm: number;
  /** Accent hex color for existing facility dots on the map. */
  color: string;
}

export const FACILITY_LAYERS: Record<FacilityLayerId, LayerConfig> = {
  hospitals: {
    id: "hospitals",
    label: "Hospitals",
    shortLabel: "Hospitals",
    targetSec: 900, // 15 min
    baselineThresholdsSec: [600, 900, 1200, 1800], // 10, 15, 20, 30 min
    baselineMaxSec: 3600,
    candidateMaxSec: 1800,
    minImproveSec: 60,
    optMinSpacingKm: 12,
    color: "#f43f5e",
  },
  fire_stations: {
    id: "fire_stations",
    label: "Fire Stations",
    shortLabel: "Fire",
    targetSec: 600, // 10 min
    baselineThresholdsSec: [300, 600, 900, 1200], // 5, 10, 15, 20 min
    baselineMaxSec: 2400,
    candidateMaxSec: 1200,
    minImproveSec: 45,
    optMinSpacingKm: 8,
    color: "#f97316",
  },
  ambulances: {
    id: "ambulances",
    label: "Ambulance Bases",
    shortLabel: "Ambulance",
    targetSec: 720, // 12 min
    baselineThresholdsSec: [480, 720, 1080, 1500], // 8, 12, 18, 25 min
    baselineMaxSec: 3600,
    candidateMaxSec: 1500,
    minImproveSec: 60,
    optMinSpacingKm: 12,
    color: "#eab308",
  },
  aeds: {
    id: "aeds",
    label: "Defibrillators (AEDs)",
    shortLabel: "AEDs",
    targetSec: 240, // 4 min
    baselineThresholdsSec: [120, 240, 360, 600], // 2, 4, 6, 10 min
    baselineMaxSec: 1800,
    candidateMaxSec: 600,
    minImproveSec: 20,
    optMinSpacingKm: 4,
    color: "#06b6d4",
  },
};

export interface UnderservedHotspot {
  node: number;
  lat: number;
  lon: number;
  underservedPop: number;
}

export interface BaselineStats {
  layerId: FacilityLayerId;
  facilityCount: number;
  targetMin: number;
  totalPopulation: number;
  coveredPopulation: number;
  underservedPopulation: number;
  coveragePct: number;
  avgAccessMin: number;
  solveMs: number;
  contourMs: number;
}

export interface BaselineResult {
  stats: BaselineStats;
  baselineDist: Uint32Array;
  hotspots: UnderservedHotspot[];
  geojson: IsochroneCollection;
}

export interface CandidateImpact {
  node: number;
  lat: number;
  lon: number;
  newlyCoveredPop: number;
  improvedPop: number;
  avgTimeSavedMin: number;
  personMinutesSaved: number;
  newCoveragePct: number;
  settledNodes: number;
  solveMs: number;
  contourMs: number;
  gainGeojson: IsochroneCollection | null;
}

export interface RankedSite {
  rank: number;
  node: number;
  lat: number;
  lon: number;
  newlyCoveredPop: number;
  improvedPop: number;
  avgTimeSavedMin: number;
  personMinutesSaved: number;
}

export interface OptimizationResult {
  sites: RankedSite[];
  evaluatedCandidates: number;
  elapsedMs: number;
  topSiteImpact: CandidateImpact | null;
}

const INF = 0xffffffff;

export function parsePopulationBin(buffer: ArrayBuffer, expectedNodeCount: number): Float32Array {
  if (buffer.byteLength < 16) {
    throw new Error(`Invalid RPOP buffer: too small (${buffer.byteLength} bytes)`);
  }
  const view = new DataView(buffer);
  const magic = view.getUint32(0, true);
  if (magic !== RPOP_MAGIC) {
    throw new Error(`Invalid RPOP magic: 0x${magic.toString(16)}`);
  }
  const version = view.getUint32(4, true);
  if (version !== RPOP_VERSION) {
    throw new Error(`Unsupported RPOP version: ${version}`);
  }
  const nodeCount = view.getUint32(8, true);
  if (nodeCount !== expectedNodeCount) {
    throw new Error(`Population nodeCount (${nodeCount}) != graph nodeCount (${expectedNodeCount})`);
  }
  return new Float32Array(buffer, 16, nodeCount);
}

export class FacilityOptimizer {
  private readonly graph: RoadGraph;
  private readonly solver: ReachSolver;
  private readonly population: Float32Array;
  private readonly facilities: FacilitiesDataset;
  private readonly baselineCache: Array<{
    layerId: FacilityLayerId;
    edgeCost: Uint16Array;
    result: BaselineResult;
  }> = [];
  private readonly facilitiesGeojsonCache = new Map<FacilityLayerId, GeoJSON.FeatureCollection>();

  constructor(
    graph: RoadGraph,
    solver: ReachSolver,
    population: Float32Array,
    facilities: FacilitiesDataset,
  ) {
    this.graph = graph;
    this.solver = solver;
    this.population = population;
    this.facilities = facilities;
  }

  getFacilitiesGeojson(layerId: FacilityLayerId): GeoJSON.FeatureCollection {
    const cached = this.facilitiesGeojsonCache.get(layerId);
    if (cached) return cached;
    const fc: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: this.facilities[layerId].map((f) => ({
        type: "Feature",
        properties: {
          name: f.n || FACILITY_LAYERS[layerId].label,
          emergency: f.e ?? 0,
        },
        geometry: {
          type: "Point",
          coordinates: [f.lon, f.lat],
        },
      })),
    };
    this.facilitiesGeojsonCache.set(layerId, fc);
    return fc;
  }

  /**
   * Computes (or returns cached) national baseline access from all existing facilities
   * in one multi-source Dijkstra pass, plus population coverage stats and underserved hotspots.
   */
  getBaseline(
    layerId: FacilityLayerId,
    edgeCost?: Uint16Array,
    includeContours = true,
  ): BaselineResult {
    const cost = edgeCost ?? this.graph.edgeCost;
    const hit = this.baselineCache.find((e) => e.layerId === layerId && e.edgeCost === cost);
    if (hit) return hit.result;

    const cfg = FACILITY_LAYERS[layerId];
    const list = this.facilities[layerId];
    const scale = this.graph.costUnitScale;
    const targetDs = Math.round(cfg.targetSec * scale);
    const capDs = Math.round(cfg.baselineMaxSec * scale);

    const seeds = list.map((f) => ({ node: f.u }));
    const reach = this.solver.solve(seeds, {
      maxTimeSec: cfg.baselineMaxSec,
      edgeCost: cost,
    });
    const baselineDist = this.solver.snapshotBaseline();

    const [minLon, minLat, maxLon, maxLat] = this.graph.bbox;
    const lonSpan = Math.max(1e-5, maxLon - minLon);
    const latSpan = Math.max(1e-5, maxLat - minLat);
    const hCols = 72;
    const hRows = 72;
    const cellUnderserved = new Float64Array(hCols * hRows);
    const cellBestNode = new Int32Array(hCols * hRows);
    cellBestNode.fill(-1);
    const cellBestNodePop = new Float32Array(hCols * hRows);

    const n = this.graph.nodeCount;
    const { nodeLat, nodeLon } = this.graph;
    const population = this.population;
    let totalPop = 0;
    let coveredPop = 0;
    let weightedSecSum = 0;

    for (let u = 0; u < n; u++) {
      const pop = population[u];
      if (pop <= 0) continue;
      totalPop += pop;
      const d = baselineDist[u];
      if (d <= targetDs) {
        coveredPop += pop;
        weightedSecSum += pop * (d / scale);
      } else {
        const capped = d === INF ? capDs : Math.min(d, capDs);
        weightedSecSum += pop * (capped / scale);

        const c = Math.max(0, Math.min(hCols - 1, Math.floor(((nodeLon[u] - minLon) / lonSpan) * hCols)));
        const r = Math.max(0, Math.min(hRows - 1, Math.floor(((nodeLat[u] - minLat) / latSpan) * hRows)));
        const cid = r * hCols + c;
        cellUnderserved[cid] += pop;
        if (pop > cellBestNodePop[cid]) {
          cellBestNodePop[cid] = pop;
          cellBestNode[cid] = u;
        }
      }
    }

    const hotspots: UnderservedHotspot[] = [];
    for (let cid = 0; cid < hCols * hRows; cid++) {
      const uPop = cellUnderserved[cid];
      const bestU = cellBestNode[cid];
      if (uPop > 50 && bestU >= 0) {
        hotspots.push({
          node: bestU,
          lat: nodeLat[bestU],
          lon: nodeLon[bestU],
          underservedPop: uPop,
        });
      }
    }
    hotspots.sort((a, b) => b.underservedPop - a.underservedPop);

    const geojson: IsochroneCollection = includeContours
      ? buildIsochroneContours(this.graph, reach, {
          thresholdsSec: cfg.baselineThresholdsSec,
          maxGridDim: 220,
          targetCellMeters: 1200,
          maxOffRoadMeters: 1800,
        })
      : {
          type: "FeatureCollection",
          features: [],
          meta: { gridCols: 0, gridRows: 0, cellSizeMeters: 0, contourMs: 0 },
        };

    const underservedPop = Math.max(0, totalPop - coveredPop);
    const result: BaselineResult = {
      stats: {
        layerId,
        facilityCount: list.length,
        targetMin: Math.round(cfg.targetSec / 60),
        totalPopulation: totalPop,
        coveredPopulation: coveredPop,
        underservedPopulation: underservedPop,
        coveragePct: totalPop > 0 ? (100 * coveredPop) / totalPop : 0,
        avgAccessMin: totalPop > 0 ? weightedSecSum / (totalPop * 60) : 0,
        solveMs: reach.elapsedMs,
        contourMs: geojson.meta.contourMs,
      },
      baselineDist,
      hotspots,
      geojson,
    };

    if (includeContours) {
      if (this.baselineCache.length >= 8) {
        this.baselineCache.shift();
      }
      this.baselineCache.push({ layerId, edgeCost: cost, result });
    }
    return result;
  }

  /**
   * Evaluates dropping 1 new candidate facility at `candidateNode` using exact early-stopping delta Dijkstra.
   */
  evaluateCandidateNode(
    candidateNode: number,
    layerId: FacilityLayerId,
    edgeCost?: Uint16Array,
    includeContour = true,
  ): CandidateImpact {
    const cost = edgeCost ?? this.graph.edgeCost;
    const baseline = this.getBaseline(layerId, cost, true);
    return this.scoreCandidate(baseline, candidateNode, layerId, cost, includeContour);
  }

  /**
   * Evaluates up to `maxCandidates` spatially diverse underserved hotspots across Denmark
   * and returns the Top K highest-impact locations plus contoured impact for site #1.
   */
  findOptimalSites(
    layerId: FacilityLayerId,
    edgeCost?: Uint16Array,
    topK = 5,
    maxCandidates = 48,
  ): OptimizationResult {
    const t0 = performance.now();
    const cost = edgeCost ?? this.graph.edgeCost;
    const baseline = this.getBaseline(layerId, cost, true);
    const cfg = FACILITY_LAYERS[layerId];

    const candidates: UnderservedHotspot[] = [];
    const seedSepKm = Math.max(4, cfg.optMinSpacingKm * 0.55);
    for (const h of baseline.hotspots) {
      if (candidates.length >= maxCandidates) break;
      if (candidates.some((c) => approxDistKm(h.lat, h.lon, c.lat, c.lon) < seedSepKm)) continue;
      candidates.push(h);
    }

    const scored: Omit<RankedSite, "rank">[] = [];
    for (const cand of candidates) {
      const res = this.scoreCandidate(baseline, cand.node, layerId, cost, false);
      scored.push({
        node: res.node,
        lat: res.lat,
        lon: res.lon,
        newlyCoveredPop: res.newlyCoveredPop,
        improvedPop: res.improvedPop,
        avgTimeSavedMin: res.avgTimeSavedMin,
        personMinutesSaved: res.personMinutesSaved,
      });
    }

    scored.sort((a, b) => {
      if (Math.abs(b.newlyCoveredPop - a.newlyCoveredPop) > 1) {
        return b.newlyCoveredPop - a.newlyCoveredPop;
      }
      return b.personMinutesSaved - a.personMinutesSaved;
    });

    const topSites: RankedSite[] = [];
    for (const s of scored) {
      if (topSites.length >= topK) break;
      if (topSites.some((chosen) => approxDistKm(s.lat, s.lon, chosen.lat, chosen.lon) < cfg.optMinSpacingKm)) {
        continue;
      }
      topSites.push({ rank: topSites.length + 1, ...s });
    }

    const elapsedMs = performance.now() - t0;
    const topSiteImpact = topSites[0]
      ? this.scoreCandidate(baseline, topSites[0].node, layerId, cost, true)
      : null;

    return {
      sites: topSites,
      evaluatedCandidates: candidates.length,
      elapsedMs,
      topSiteImpact,
    };
  }

  private scoreCandidate(
    baseline: BaselineResult,
    candidateNode: number,
    layerId: FacilityLayerId,
    edgeCost: Uint16Array,
    includeContour: boolean,
  ): CandidateImpact {
    const cfg = FACILITY_LAYERS[layerId];
    const scale = this.graph.costUnitScale;
    const targetDs = Math.round(cfg.targetSec * scale);
    const minImproveDs = Math.round(cfg.minImproveSec * scale);
    const capDs = Math.round(cfg.baselineMaxSec * scale);
    const baselineDist = baseline.baselineDist;

    const reach = this.solver.solve([{ node: candidateNode }], {
      maxTimeSec: cfg.candidateMaxSec,
      baselineDist,
      edgeCost,
    });

    const { settledCount, settledNodes, dist } = reach;
    const population = this.population;
    let newlyCoveredPop = 0;
    let improvedPop = 0;
    let improvedPersonDs = 0;
    let totalPersonDs = 0;

    for (let i = 0; i < settledCount; i++) {
      const u = settledNodes[i];
      const pop = population[u];
      if (pop <= 0) continue;

      const newD = dist[u];
      const oldD = baselineDist[u];
      if (newD >= oldD) continue;

      const oldCapped = oldD === INF ? capDs : Math.min(oldD, capDs);
      const savedDs = Math.max(0, oldCapped - newD);
      totalPersonDs += pop * savedDs;

      if (oldD > targetDs && newD <= targetDs) {
        newlyCoveredPop += pop;
      }
      if (savedDs >= minImproveDs) {
        improvedPop += pop;
        improvedPersonDs += pop * savedDs;
      }
    }

    const gainGeojson =
      includeContour && settledCount > 0
        ? buildIsochroneContours(this.graph, reach, {
            thresholdsSec: [cfg.targetSec, cfg.candidateMaxSec],
            maxGridDim: 160,
            targetCellMeters: 450,
            maxOffRoadMeters: 1100,
          })
        : null;

    const newCoveredTotal = baseline.stats.coveredPopulation + newlyCoveredPop;
    const newCoveragePct =
      baseline.stats.totalPopulation > 0
        ? (100 * newCoveredTotal) / baseline.stats.totalPopulation
        : baseline.stats.coveragePct;

    return {
      node: candidateNode,
      lat: this.graph.nodeLat[candidateNode],
      lon: this.graph.nodeLon[candidateNode],
      newlyCoveredPop,
      improvedPop,
      avgTimeSavedMin: improvedPop > 0 ? improvedPersonDs / (improvedPop * scale * 60) : 0,
      personMinutesSaved: totalPersonDs / (scale * 60),
      newCoveragePct,
      settledNodes: settledCount,
      solveMs: reach.elapsedMs,
      contourMs: gainGeojson ? gainGeojson.meta.contourMs : 0,
      gainGeojson,
    };
  }
}
