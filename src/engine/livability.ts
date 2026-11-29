// livability.ts - Family Home & Spot Finder Engine:
// Combines ALL 6 family pillars into a real-time Green <-> Amber <-> Red spread from the Work Pin:
//  1) Fast Work Commute (rush-hour car drive from dropped Work Pin)
//  2) Independent Kids' School Access (<=10 min walk/bike to strong official 2026 Danish schools)
//  3) Budget Fit (live Boligsiden houses, townhouses & family apartments >=75m2)
//  4) Nearby Parks & Playgrounds (41,241 OSM playgrounds & 804,673 green/park/forest/beach points)
//  5) Emergency Medical Access (multi-source drive time to nearest of 97 Danish hospitals)
//  6) Watch-List Avoidance (Dec 2025 official lists) & 2025 Danmarks Statistik Median Income

import { snapToNearestNode, type RoadGraph, type SnapResult } from "./format.ts";
import { ReachSolver, type ReachResult } from "./solver.ts";
import { buildIsochroneContours, type IsochroneCollection } from "./contour.ts";
import type { FacilityPoint } from "./optimizer.ts";
import {
  SchoolReachEngine,
  type SchoolRecord,
  type SchoolTravelMode,
  type SchoolTypeFilter,
  type SchoolTierFilter,
} from "./schools.ts";
import {
  TransitEngine,
  type CommuteMode,
  type TransitReliabilityTier,
} from "./transit.ts";

export const RGRN_MAGIC = 0x4e524752; // "RGRN"

export interface GreenProximityData {
  /** Distance to nearest OSM playground in 10m units (0..255 => 0..2550m) per RCH1 node */
  playDist10m: Uint8Array;
  /** Distance to nearest OSM park/forest/nature/beach in 10m units (0..255 => 0..2550m) per RCH1 node */
  parkDist10m: Uint8Array;
}

export function parseGreenBin(buffer: ArrayBuffer, expectedNodeCount: number): GreenProximityData {
  const view = new DataView(buffer);
  const magic = view.getUint32(0, true);
  if (magic !== RGRN_MAGIC) {
    throw new Error(`Invalid RGRN magic: 0x${magic.toString(16)}`);
  }
  const nodeCount = view.getUint32(8, true);
  if (nodeCount !== expectedNodeCount) {
    throw new Error(`RGRN nodeCount (${nodeCount}) != graph nodeCount (${expectedNodeCount})`);
  }
  const playDist10m = new Uint8Array(buffer, 16, nodeCount);
  const parkDist10m = new Uint8Array(buffer, 16 + nodeCount, nodeCount);
  return { playDist10m, parkDist10m };
}

export interface MunicipalityIncomeProps {
  code: string;
  name: string;
  medDisp: number; // Official 2025 median equivalised disposable income (DKK/yr)
  avgWage: number; // Official 2025 avg gross wage/salary (DKK/yr)
  avgPreTax: number; // Official 2025 avg pre-tax income (DKK/yr)
  rankMed: number;
  rankWage: number;
  lat: number;
  lon: number;
}

export interface IncomeDataset {
  type: "FeatureCollection";
  source: string;
  features: Array<{
    type: "Feature";
    properties: MunicipalityIncomeProps;
    geometry: GeoJSON.MultiPolygon;
  }>;
}

export type AvoidCategory = "parallelsamfund" | "udsat" | "forebyggelse";

export interface AvoidArea {
  n: string;
  k: string;
  cat: AvoidCategory;
  lat: number;
  lon: number;
}

export interface AvoidAreasDataset {
  source: string;
  areas: AvoidArea[];
}

export type HomeTypeFilter = "all" | "house" | "apartment";
export type HomeSortBy = "fit" | "price" | "commute";

export interface HouseRecord {
  /** Boligsiden slug -> https://www.boligsiden.dk/adresse/{id} */
  id: string;
  /** Cash price in DKK */
  p: number;
  /** Price per m² in DKK */
  pm: number;
  /** Living area m² */
  m2: number;
  /** Lot area m² */
  lot: number;
  /** Number of rooms */
  r: number;
  /** Year built */
  y: number;
  /** Energy label */
  e: string;
  /** 0 = House (villa), 1 = Townhouse (rækkehus), 2 = Apartment (ejerlejlighed ≥75m²) */
  t: 0 | 1 | 2;
  /** Street address + zip/city */
  a: string;
  /** Municipality name */
  k: string;
  /** 3-digit municipality code */
  kc: string;
  lat: number;
  lon: number;
  /** Pre-snapped RCH1 node ID */
  u: number;
}

export interface HousesDataset {
  source: string;
  totalCount: number;
  houses: HouseRecord[];
}

export interface LivabilityQuery {
  workLat: number;
  workLon: number;
  commuteMode?: CommuteMode; // car | transit | bike_transit (default "car")
  maxCommuteMin: number; // e.g. 20, 30, 45, 60 (default 30)
  maxBudgetDkk: number; // default 4_500_000
  homeType: HomeTypeFilter; // all | house | apartment
  minRooms: number; // 0 (any) | 3 | 4
  sortBy: HomeSortBy; // fit | price | commute
  schoolMode: SchoolTravelMode; // walk | bike
  schoolMaxMin: number; // e.g. 10
  schoolType: SchoolTypeFilter; // all | public | private
  schoolTier: SchoolTierFilter; // top10 | top25 | gpa85 | all
  steinerOnly?: boolean; // When true, bypasses Top-25%/GPA and matches ONLY official Rudolf Steiner schools
  minAvoidKm: number; // e.g. 1.5, 2.5, 4.0
  includePrevention: boolean;
  savedIds?: readonly string[]; // Always preserve saved shortlist homes past top-80 cap
  edgeCost: Uint16Array; // car edge costs (respecting traffic profile)
}

export interface NeighborhoodSnapshot {
  lat: number;
  lon: number;
  commuteMode: CommuteMode;
  commuteMin: number | null;
  commuteRelTier: TransitReliabilityTier;
  schoolName: string | null;
  schoolGpa: number | null;
  schoolType: 0 | 1 | null;
  schoolIsSteiner: boolean;
  schoolTravelMin: number | null;
  hospitalMin: number | null;
  hospitalName: string | null;
  playgroundWalkMin: number | null;
  parkWalkMin: number | null;
  nearestAvoidKm: number;
  nearestAvoidName: string;
  muniName: string | null;
  muniMedDisp: number | null;
  muniAvgWage: number | null;
  localMedianPrice: number | null;
  nearbyHomesCount: number;
  score: number;
  fitLabel: "Great fit" | "Good fit" | "Mixed";
}

export interface ScoredHouse {
  house: HouseRecord;
  score: number; // 0..100 Family Fit
  fitLabel: "Great fit" | "Good fit" | "Mixed";
  commuteMode: CommuteMode;
  commuteMin: number;
  commuteRelTier: TransitReliabilityTier;
  bestSchoolName: string | null;
  bestSchoolGpa: number | null;
  bestSchoolRank: number | null;
  bestSchoolType: 0 | 1 | null;
  bestSchoolIsSteiner: boolean;
  schoolTravelMin: number | null;
  hospitalMin: number | null;
  hospitalName: string | null;
  playgroundWalkMin: number | null;
  parkWalkMin: number | null;
  nearestAvoidKm: number;
  nearestAvoidName: string;
  muniMedDisp: number | null;
  muniAvgWage: number | null;
}

export interface LivabilityResult {
  snap: SnapResult | null;
  raster: {
    width: number;
    height: number;
    rgba: Uint8ClampedArray;
    bounds: [number, number, number, number];
  } | null;
  commuteRings: IsochroneCollection | null;
  topHouses: ScoredHouse[];
  housesGeojson: GeoJSON.FeatureCollection;
  matchingHouseCount: number;
  dreamHouseCount: number;
  /** Non-null when strict filters had < 3 viable homes and soft constraints were relaxed (never budget!). */
  relaxedNote: string | null;
  solveMs: number;
  rasterMs: number;
  totalMs: number;
}

const INF = 1e9;
const METERS_PER_DEG_LAT = 111_320;
const WALK_M_PER_MIN = 80; // ~4.8 km/h family walking pace

function distKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const cosLat = Math.cos(((lat1 + lat2) * 0.5 * Math.PI) / 180);
  return Math.hypot((lat2 - lat1) * 111.32, (lon2 - lon1) * 111.32 * cosLat);
}

function scoreToRgba(s: number, edgeFade: number): [number, number, number, number] {
  const c = Math.max(0, Math.min(1, s));
  let r: number;
  let g: number;
  let b: number;

  if (c < 0.28) {
    const t = c / 0.28;
    r = 220 + (239 - 220) * t;
    g = 38 + (68 - 38) * t;
    b = 38 + (68 - 38) * t;
  } else if (c < 0.52) {
    const t = (c - 0.28) / 0.24;
    r = 239 + (245 - 239) * t;
    g = 68 + (158 - 68) * t;
    b = 68 + (11 - 68) * t;
  } else if (c < 0.72) {
    const t = (c - 0.52) / 0.20;
    r = 245 + (132 - 245) * t;
    g = 158 + (204 - 158) * t;
    b = 11 + (22 - 11) * t;
  } else {
    const t = (c - 0.72) / 0.28;
    r = 132 + (16 - 132) * t;
    g = 204 + (185 - 204) * t;
    b = 22 + (129 - 22) * t;
  }

  const baseAlpha = c >= 0.72 ? 154 : c <= 0.28 ? 150 : 120;
  const a = Math.round(baseAlpha * edgeFade);
  return [Math.round(r), Math.round(g), Math.round(b), a];
}

interface CachedSchoolField {
  key: string;
  timeSec: Float32Array;
  schoolIdx: Int32Array;
  qualifying: SchoolRecord[];
}

interface AcuteHospital {
  name: string;
  u: number;
}

const NON_ER_HOSPITAL_RE =
  /psykiat|dyre|vet|hospice|privat|aleris|capio|rehab|isolation|kragskov|tand|klinik|skodsborg|sclerose|epilepsi|gigt|ortopædi|øjen|hud|lægehus|apotek|palliativ|sikrings|støttecenter|sano|neurocenter|rygmarv|mølholm/i;

const KNOWN_PUBLIC_ER_NAME_RE =
  /sygehus sønderjylland, aabenraa|regionshospitalet gødstrup|nyt aalborg universitetshospital|regionshospital viborg/i;

// Key public Danish Akutsygehuse that may be mapped as multipolygons or lack emergency=yes in OSM
const SUPPLEMENTAL_DANISH_ERS: readonly [string, number, number][] = [
  ["Nordsjællands Hospital – Hillerød", 55.9255, 12.3135],
  ["Sygehus Lillebælt – Kolding", 55.5023, 9.4832],
  ["Sygehus Lillebælt – Vejle", 55.7166, 9.5469],
  ["Nykøbing Falster Sygehus", 54.772, 11.8692],
  ["Sygehus Sønderjylland – Sønderborg", 54.9102, 9.8058],
  ["Regionshospitalet Viborg", 56.4472, 9.4068],
];

export class LivabilityEngine {
  private readonly graph: RoadGraph;
  private readonly workSolver: ReachSolver;
  private readonly schoolEngine: SchoolReachEngine;
  private readonly transitEngine: TransitEngine | null;
  private readonly schools: readonly SchoolRecord[];
  private readonly houses: readonly HouseRecord[];
  private readonly avoidAreas: readonly AvoidArea[];
  private readonly acuteHospitals: AcuteHospital[];
  private readonly green: GreenProximityData | null;
  private readonly incomeByCode = new Map<string, MunicipalityIncomeProps>();
  private readonly incomeList: MunicipalityIncomeProps[] = [];

  private cachedSchoolField: CachedSchoolField | null = null;
  private cachedHospitalField: {
    edgeCostRef: Uint16Array;
    timeSec: Float32Array;
    hospIdx: Int16Array;
  } | null = null;
  private lastSpreadReach: ReachResult | null = null;
  private lastSpreadRelTier: Uint8Array | null = null;
  private lastSpreadMode: CommuteMode = "car";

  constructor(
    graph: RoadGraph,
    schoolEngine: SchoolReachEngine,
    schools: readonly SchoolRecord[],
    houses: readonly HouseRecord[],
    avoidAreas: readonly AvoidArea[],
    income: IncomeDataset | null,
    hospitals: readonly FacilityPoint[] = [],
    green: GreenProximityData | null = null,
    transitEngine: TransitEngine | null = null,
  ) {
    this.graph = graph;
    this.workSolver = new ReachSolver(graph);
    this.schoolEngine = schoolEngine;
    this.transitEngine = transitEngine;
    this.schools = schools;
    this.houses = houses;
    this.avoidAreas = avoidAreas;
    this.green = green;

    // Strictly filter to real public acute somatic ER hospitals (excludes vets, hospices, private elective clinics, psych)
    const erList: AcuteHospital[] = [];
    const erCoords: Array<[number, number]> = [];
    for (const h of hospitals) {
      const name = (h.n ?? "").trim();
      if (!name || NON_ER_HOSPITAL_RE.test(name)) continue;
      if (h.e === 1 || KNOWN_PUBLIC_ER_NAME_RE.test(name)) {
        const cleanName = name.replace(/^Patienthotellet\s+/i, "");
        erList.push({ name: cleanName, u: h.u });
        erCoords.push([h.lat, h.lon]);
      }
    }
    for (const [name, lat, lon] of SUPPLEMENTAL_DANISH_ERS) {
      const nearExisting = erCoords.some(([la, lo]) => distKm(lat, lon, la, lo) < 2.0);
      if (nearExisting) continue;
      const snapped = snapToNearestNode(graph, lat, lon, 3000);
      if (snapped) {
        erList.push({ name, u: snapped.node });
        erCoords.push([lat, lon]);
      }
    }
    this.acuteHospitals = erList;

    if (income) {
      for (const f of income.features) {
        this.incomeByCode.set(f.properties.code, f.properties);
        this.incomeList.push(f.properties);
      }
    }
  }

  private getTopSchoolField(query: LivabilityQuery): CachedSchoolField {
    const isSteiner = Boolean(query.steinerOnly);
    const key = isSteiner
      ? `${query.schoolMode}:${query.schoolMaxMin}:steiner`
      : `${query.schoolMode}:${query.schoolMaxMin}:${query.schoolType}:${query.schoolTier}`;
    if (this.cachedSchoolField && this.cachedSchoolField.key === key) {
      return this.cachedSchoolField;
    }

    const filter = {
      schoolType: query.schoolType,
      rankBy: "gpa" as const,
      tier: query.schoolTier,
      steinerOnly: isSteiner,
    };
    const maxSec = query.schoolMaxMin * 60;
    const { timeSec, schoolIdx, qualifying } = this.schoolEngine.computeNodeSchoolField(
      this.schools,
      filter,
      query.schoolMode,
      maxSec,
    );

    this.cachedSchoolField = { key, timeSec, schoolIdx, qualifying };
    return this.cachedSchoolField;
  }

  /**
   * Multi-source drive time + exact nearest hospital index for real Danish acute somatic ER hospitals.
   * Cached per traffic profile (~12 ms once, 0 ms on subsequent drags).
   */
  private getHospitalField(edgeCost: Uint16Array): { timeSec: Float32Array; hospIdx: Int16Array } {
    if (this.cachedHospitalField && this.cachedHospitalField.edgeCostRef === edgeCost) {
      return {
        timeSec: this.cachedHospitalField.timeSec,
        hospIdx: this.cachedHospitalField.hospIdx,
      };
    }
    const n = this.graph.nodeCount;
    const scale = this.graph.costUnitScale;
    const maxCost = Math.round(2100 * scale); // 35 min cap
    const timeSec = new Float32Array(n);
    const hospIdx = new Int16Array(n);
    timeSec.fill(INF);
    hospIdx.fill(-1);

    if (this.acuteHospitals.length > 0) {
      const dist = new Uint32Array(n);
      dist.fill(0xffffffff);
      const bucketHead = new Int32Array(maxCost + 2);
      bucketHead.fill(-1);
      const prev = new Int32Array(n);
      const next = new Int32Array(n);
      const { headOffsets, edgeTarget } = this.graph;

      let queued = 0;
      for (let i = 0; i < this.acuteHospitals.length; i++) {
        const u = this.acuteHospitals[i].u;
        if (dist[u] === 0) continue;
        dist[u] = 0;
        hospIdx[u] = i;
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
          const srcH = hospIdx[u];

          const s = headOffsets[u];
          const e = headOffsets[u + 1];
          for (let ei = s; ei < e; ei++) {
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
              hospIdx[v] = srcH;
              const h = bucketHead[nd];
              prev[v] = -1;
              next[v] = h;
              if (h !== -1) prev[h] = v;
              bucketHead[nd] = v;
              queued++;
            }
          }
          u = nextU;
        }
      }
    }

    this.cachedHospitalField = { edgeCostRef: edgeCost, timeSec, hospIdx };
    return { timeSec, hospIdx };
  }

  private getActiveAvoidAreas(includePrevention: boolean): AvoidArea[] {
    if (includePrevention) return [...this.avoidAreas];
    return this.avoidAreas.filter((a) => a.cat === "parallelsamfund" || a.cat === "udsat");
  }

  private nearestAvoid(
    lat: number,
    lon: number,
    activeAvoid: readonly AvoidArea[],
  ): { km: number; name: string } {
    let bestKm = 999;
    let bestName = "";
    for (let i = 0; i < activeAvoid.length; i++) {
      const a = activeAvoid[i];
      const d = distKm(lat, lon, a.lat, a.lon);
      if (d < bestKm) {
        bestKm = d;
        bestName = `${a.n} (${a.k})`;
      }
    }
    return { km: bestKm, name: bestName };
  }

  private nearestIncomeMedDisp(lat: number, lon: number): number {
    if (this.incomeList.length === 0) return 320_000;
    let bestD = Infinity;
    let bestVal = 320_000;
    for (let i = 0; i < this.incomeList.length; i++) {
      const m = this.incomeList[i];
      const d = distKm(lat, lon, m.lat, m.lon);
      if (d < bestD) {
        bestD = d;
        bestVal = m.medDisp;
      }
    }
    return bestVal;
  }

  private matchesHomeType(t: 0 | 1 | 2, filter: HomeTypeFilter): boolean {
    if (filter === "all") return true;
    if (filter === "house") return t === 0 || t === 1;
    return t === 2;
  }

  private greenScoreForNode(u: number): { score: number; playMin: number | null; parkMin: number | null } {
    if (!this.green) return { score: 0.65, playMin: null, parkMin: null };
    const playM = this.green.playDist10m[u] * 10;
    const parkM = this.green.parkDist10m[u] * 10;
    // Playgrounds: <= 300m (~3.5m walk) = 1.0, >= 1400m = 0.1
    const playS = playM <= 300 ? 1.0 : playM >= 1400 ? 0.1 : 1.0 - ((playM - 300) / 1100) * 0.9;
    // Parks/forests/beaches: <= 400m (~5m walk) = 1.0, >= 1800m = 0.15
    const parkS = parkM <= 400 ? 1.0 : parkM >= 1800 ? 0.15 : 1.0 - ((parkM - 400) / 1400) * 0.85;
    return {
      score: 0.55 * playS + 0.45 * parkS,
      playMin: playM < 2500 ? Math.max(1, Math.round(playM / WALK_M_PER_MIN)) : null,
      parkMin: parkM < 2500 ? Math.max(1, Math.round(parkM / WALK_M_PER_MIN)) : null,
    };
  }

  private hospitalScoreForSec(hospSec: number): number {
    if (hospSec >= INF) return 0.18;
    const m = hospSec / 60;
    if (m <= 10) return 1.0;
    if (m >= 28) return 0.2;
    return 1.0 - ((m - 10) / 18) * 0.8;
  }

  computePerfectSpotSpread(query: LivabilityQuery): LivabilityResult {
    const tTotal0 = performance.now();
    const snap = snapToNearestNode(this.graph, query.workLat, query.workLon, 15_000);
    if (!snap) {
      return {
        snap: null,
        raster: null,
        commuteRings: null,
        topHouses: [],
        housesGeojson: { type: "FeatureCollection", features: [] },
        matchingHouseCount: 0,
        dreamHouseCount: 0,
        relaxedNote: null,
        solveMs: 0,
        rasterMs: 0,
        totalMs: performance.now() - tTotal0,
      };
    }

    const commuteMode: CommuteMode =
      query.commuteMode && query.commuteMode !== "car" && this.transitEngine
        ? query.commuteMode
        : "car";
    const maxCommuteSec = query.maxCommuteMin * 60;

    const solveCommute = (
      capSec: number,
    ): { reach: ReachResult; nodeRelTier: Uint8Array | null } => {
      if (commuteMode === "car" || !this.transitEngine) {
        const r = this.workSolver.solve([{ node: snap.node }], {
          maxTimeSec: capSec,
          edgeCost: query.edgeCost,
        });
        return { reach: r, nodeRelTier: null };
      }
      const tr = this.transitEngine.solveCommuteSpread(
        query.workLat,
        query.workLon,
        capSec,
        commuteMode,
      );
      if (!tr) {
        const r = this.workSolver.solve([{ node: snap.node }], {
          maxTimeSec: capSec,
          edgeCost: query.edgeCost,
        });
        return { reach: r, nodeRelTier: null };
      }
      return { reach: tr.reach, nodeRelTier: tr.nodeRelTier };
    };

    const primarySolve = solveCommute(maxCommuteSec);
    const reach = primarySolve.reach;
    let activeReach: ReachResult = reach;
    let activeRelTier: Uint8Array | null = primarySolve.nodeRelTier;
    const solveMs = reach.elapsedMs;

    const schoolField = this.getTopSchoolField(query);
    const schoolTime = schoolField.timeSec;
    const hospField = this.getHospitalField(query.edgeCost);
    const hospitalTime = hospField.timeSec;
    const hospitalIdxArr = hospField.hospIdx;
    const schoolMaxSec = query.schoolMaxMin * 60;
    const activeAvoid = this.getActiveAvoidAreas(query.includePrevention);

    // 1. Build crisp Green-Amber-Red raster spreading outward from the Work Pin
    const tRaster0 = performance.now();
    const { settledCount, settledNodes, dist, costUnitScale } = reach;
    const { nodeLat, nodeLon } = this.graph;

    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLon = Infinity;
    let maxLon = -Infinity;
    const maxDs = Math.round(maxCommuteSec * costUnitScale);

    for (let i = 0; i < settledCount; i++) {
      const u = settledNodes[i];
      if (dist[u] > maxDs) break;
      const la = nodeLat[u];
      const lo = nodeLon[u];
      if (la < minLat) minLat = la;
      if (la > maxLat) maxLat = la;
      if (lo < minLon) minLon = lo;
      if (lo > maxLon) maxLon = lo;
    }

    if (!Number.isFinite(minLat)) {
      minLat = query.workLat - 0.01;
      maxLat = query.workLat + 0.01;
      minLon = query.workLon - 0.015;
      maxLon = query.workLon + 0.015;
    }

    const midLat = 0.5 * (minLat + maxLat);
    const metersPerDegLon = METERS_PER_DEG_LAT * Math.cos((midLat * Math.PI) / 180);
    const maxOffRoadM = commuteMode === "transit" ? 550 : 1100;
    const padLat = (maxOffRoadM + 600) / METERS_PER_DEG_LAT;
    const padLon = (maxOffRoadM + 600) / metersPerDegLon;
    minLat -= padLat;
    maxLat += padLat;
    minLon -= padLon;
    maxLon += padLon;

    const widthM = Math.max(2000, (maxLon - minLon) * metersPerDegLon);
    const heightM = Math.max(2000, (maxLat - minLat) * METERS_PER_DEG_LAT);
    const maxDim = 220;
    const cellSizeM = Math.max(240, widthM / (maxDim - 2), heightM / (maxDim - 2));
    const cols = Math.min(maxDim, Math.max(24, Math.ceil(widthM / cellSizeM) + 2));
    const rows = Math.min(maxDim, Math.max(24, Math.ceil(heightM / cellSizeM) + 2));
    const dLon = (maxLon - minLon) / (cols - 1);
    const dLat = (maxLat - minLat) / (rows - 1);
    const invDLon = 1 / dLon;
    const invDLat = 1 / dLat;
    const stepXM = dLon * metersPerDegLon;
    const stepYM = dLat * METERS_PER_DEG_LAT;
    const stepDiagM = Math.hypot(stepXM, stepYM);

    const totalCells = cols * rows;
    const commGrid = new Float32Array(totalCells);
    const offRoad = new Float32Array(totalCells);
    const schGrid = new Float32Array(totalCells);
    const hospGrid = new Float32Array(totalCells);
    const greenGrid = new Float32Array(totalCells);
    const priceSum = new Float64Array(totalCells);
    const priceCnt = new Uint32Array(totalCells);
    const affordCnt = new Uint32Array(totalCells);

    commGrid.fill(INF);
    offRoad.fill(INF);
    schGrid.fill(INF);
    hospGrid.fill(INF);
    greenGrid.fill(-1);

    const invScale = 1 / costUnitScale;

    for (let i = 0; i < settledCount; i++) {
      const u = settledNodes[i];
      const du = dist[u];
      if (du > maxDs) break;
      const gx = Math.round((nodeLon[u] - minLon) * invDLon);
      const gy = Math.round((nodeLat[u] - minLat) * invDLat);
      if (gx <= 0 || gx >= cols - 1 || gy <= 0 || gy >= rows - 1) continue;
      const idx = gy * cols + gx;
      const tSec = du * invScale;
      if (tSec < commGrid[idx]) {
        commGrid[idx] = tSec;
        offRoad[idx] = 0;
      }
      const st = schoolTime[u];
      if (st < schGrid[idx]) schGrid[idx] = st;
      const ht = hospitalTime[u];
      if (ht < hospGrid[idx]) hospGrid[idx] = ht;
      if (this.green) {
        const gs = this.greenScoreForNode(u).score;
        if (gs > greenGrid[idx]) greenGrid[idx] = gs;
      }
    }

    // Splat live homes matching the selected homeType & minRooms floors onto affordability grid
    for (let i = 0; i < this.houses.length; i++) {
      const h = this.houses[i];
      if (h.p < 500_000 || h.m2 < 50) continue;
      if (!this.matchesHomeType(h.t, query.homeType)) continue;
      if (query.minRooms > 0 && h.r < query.minRooms) continue;
      if (h.lon < minLon || h.lon > maxLon || h.lat < minLat || h.lat > maxLat) continue;
      const gx = Math.round((h.lon - minLon) * invDLon);
      const gy = Math.round((h.lat - minLat) * invDLat);
      if (gx < 0 || gx >= cols || gy < 0 || gy >= rows) continue;
      const idx = gy * cols + gx;
      priceSum[idx] += h.p;
      priceCnt[idx]++;
      if (h.p <= query.maxBudgetDkk) affordCnt[idx]++;
    }

    // Two-pass Chamfer propagation
    const offRoadSpeedMps = (commuteMode === "transit" ? 4.8 : 12) / 3.6;
    const schOffRoadMps = (query.schoolMode === "walk" ? 4.8 : 13.0) / 3.6;
    const schMaxOffM = query.schoolMode === "walk" ? 320 : 650;

    for (let y = 1; y < rows - 1; y++) {
      const rowOff = y * cols;
      for (let x = 1; x < cols - 1; x++) {
        const idx = rowOff + x;
        let bestT = commGrid[idx];
        let bestD = offRoad[idx];
        let bestS = schGrid[idx];
        let bestH = hospGrid[idx];
        let bestG = greenGrid[idx];

        const relax = (nIdx: number, stepM: number) => {
          const nd = offRoad[nIdx] + stepM;
          if (nd <= maxOffRoadM) {
            const nt = commGrid[nIdx] + stepM / offRoadSpeedMps;
            if (nt < bestT) {
              bestT = nt;
              bestD = nd;
            }
            if (hospGrid[nIdx] < INF) {
              const nh = hospGrid[nIdx] + stepM / offRoadSpeedMps;
              if (nh < bestH) bestH = nh;
            }
            if (greenGrid[nIdx] > bestG) {
              bestG = greenGrid[nIdx] * 0.97;
            }
          }
          if (schGrid[nIdx] < INF && nd <= schMaxOffM) {
            const ns = schGrid[nIdx] + stepM / schOffRoadMps;
            if (ns < bestS) bestS = ns;
          }
        };

        relax(idx - 1, stepXM);
        relax(idx - cols, stepYM);
        relax(idx - cols - 1, stepDiagM);
        relax(idx - cols + 1, stepDiagM);
        commGrid[idx] = bestT;
        offRoad[idx] = bestD;
        schGrid[idx] = bestS;
        hospGrid[idx] = bestH;
        greenGrid[idx] = bestG;
      }
    }

    for (let y = rows - 2; y >= 1; y--) {
      const rowOff = y * cols;
      for (let x = cols - 2; x >= 1; x--) {
        const idx = rowOff + x;
        let bestT = commGrid[idx];
        let bestD = offRoad[idx];
        let bestS = schGrid[idx];
        let bestH = hospGrid[idx];
        let bestG = greenGrid[idx];

        const relax = (nIdx: number, stepM: number) => {
          const nd = offRoad[nIdx] + stepM;
          if (nd <= maxOffRoadM) {
            const nt = commGrid[nIdx] + stepM / offRoadSpeedMps;
            if (nt < bestT) {
              bestT = nt;
              bestD = nd;
            }
            if (hospGrid[nIdx] < INF) {
              const nh = hospGrid[nIdx] + stepM / offRoadSpeedMps;
              if (nh < bestH) bestH = nh;
            }
            if (greenGrid[nIdx] > bestG) {
              bestG = greenGrid[nIdx] * 0.97;
            }
          }
          if (schGrid[nIdx] < INF && nd <= schMaxOffM) {
            const ns = schGrid[nIdx] + stepM / schOffRoadMps;
            if (ns < bestS) bestS = ns;
          }
        };

        relax(idx + 1, stepXM);
        relax(idx + cols, stepYM);
        relax(idx + cols + 1, stepDiagM);
        relax(idx + cols - 1, stepDiagM);
        commGrid[idx] = bestT;
        offRoad[idx] = bestD;
        schGrid[idx] = bestS;
        hospGrid[idx] = bestH;
        greenGrid[idx] = bestG;
      }
    }

    // Separable 2D box blur (~2.4 km) for local affordability
    const blurR = Math.max(2, Math.min(8, Math.round(2400 / cellSizeM)));
    const smoothPrice = new Float32Array(totalCells);
    const smoothAffRatio = new Float32Array(totalCells);
    const tmpSum = new Float64Array(totalCells);
    const tmpCnt = new Float32Array(totalCells);
    const tmpAff = new Float32Array(totalCells);

    for (let y = 0; y < rows; y++) {
      const ro = y * cols;
      let sP = 0;
      let sC = 0;
      let sA = 0;
      for (let x = 0; x < Math.min(cols, blurR + 1); x++) {
        sP += priceSum[ro + x];
        sC += priceCnt[ro + x];
        sA += affordCnt[ro + x];
      }
      for (let x = 0; x < cols; x++) {
        tmpSum[ro + x] = sP;
        tmpCnt[ro + x] = sC;
        tmpAff[ro + x] = sA;
        const addX = x + blurR + 1;
        const remX = x - blurR;
        if (addX < cols) {
          sP += priceSum[ro + addX];
          sC += priceCnt[ro + addX];
          sA += affordCnt[ro + addX];
        }
        if (remX >= 0) {
          sP -= priceSum[ro + remX];
          sC -= priceCnt[ro + remX];
          sA -= affordCnt[ro + remX];
        }
      }
    }

    for (let x = 0; x < cols; x++) {
      let sP = 0;
      let sC = 0;
      let sA = 0;
      for (let y = 0; y < Math.min(rows, blurR + 1); y++) {
        const idx = y * cols + x;
        sP += tmpSum[idx];
        sC += tmpCnt[idx];
        sA += tmpAff[idx];
      }
      for (let y = 0; y < rows; y++) {
        const idx = y * cols + x;
        if (sC > 0) {
          smoothPrice[idx] = sP / sC;
          smoothAffRatio[idx] = sA / sC;
        } else {
          smoothPrice[idx] = -1;
          smoothAffRatio[idx] = 0.45;
        }
        const addY = y + blurR + 1;
        const remY = y - blurR;
        if (addY < rows) {
          const aIdx = addY * cols + x;
          sP += tmpSum[aIdx];
          sC += tmpCnt[aIdx];
          sA += tmpAff[aIdx];
        }
        if (remY >= 0) {
          const rIdx = remY * cols + x;
          sP -= tmpSum[rIdx];
          sC -= tmpCnt[rIdx];
          sA -= tmpAff[rIdx];
        }
      }
    }

    // Coarse 36x36 municipality median income lookup
    const incW = 36;
    const incH = 36;
    const incSub = new Float32Array(incW * incH);
    for (let iy = 0; iy < incH; iy++) {
      const la = minLat + ((iy + 0.5) / incH) * (maxLat - minLat);
      for (let ix = 0; ix < incW; ix++) {
        const lo = minLon + ((ix + 0.5) / incW) * (maxLon - minLon);
        incSub[iy * incW + ix] = this.nearestIncomeMedDisp(la, lo);
      }
    }

    const rgba = new Uint8ClampedArray(cols * rows * 4);
    const avoidKm = Math.max(0.5, query.minAvoidKm);
    const avLat = new Float64Array(activeAvoid.length);
    const avLon = new Float64Array(activeAvoid.length);
    for (let k = 0; k < activeAvoid.length; k++) {
      avLat[k] = activeAvoid[k].lat;
      avLon[k] = activeAvoid[k].lon;
    }

    for (let y = 0; y < rows; y++) {
      const lat = minLat + y * dLat;
      const cosRow = Math.cos((lat * Math.PI) / 180) * 111.32;
      const imgRow = rows - 1 - y;
      const iy = Math.min(incH - 1, Math.floor((y / rows) * incH));

      for (let x = 0; x < cols; x++) {
        const idx = y * cols + x;
        const tComm = commGrid[idx];
        if (tComm > maxCommuteSec) continue;

        const lon = minLon + x * dLon;

        // 1. Fast Work Commute (steeper preference for quick <= 20 min return to family!)
        const commFrac = tComm / maxCommuteSec;
        const commuteScore = Math.max(0.15, 1.0 - 0.85 * Math.pow(commFrac, 0.85));

        // 2. Kids' Independent School Access (<= 10m walk/bike)
        const tSch = schGrid[idx];
        const schoolScore =
          tSch <= schoolMaxSec
            ? 1.0 - 0.35 * (tSch / schoolMaxSec)
            : tSch <= schoolMaxSec * 1.35
              ? 0.32
              : 0.08;

        // 3. Budget Affordability
        const locPrice = smoothPrice[idx];
        let affordScore: number;
        if (locPrice > 0) {
          const ratio = locPrice / query.maxBudgetDkk;
          const priceFactor =
            ratio <= 0.78 ? 1.0 : ratio >= 1.65 ? 0.04 : 1.0 - (ratio - 0.78) / 0.87;
          affordScore = 0.55 * priceFactor + 0.45 * Math.min(1, smoothAffRatio[idx] * 1.4);
        } else {
          affordScore = 0.45;
        }

        // 4. Parks & Playgrounds nearby
        const greenScore = greenGrid[idx] >= 0 ? greenGrid[idx] : 0.55;

        // 5. Emergency Medical / Hospital drive access
        const hospScore = this.hospitalScoreForSec(hospGrid[idx]);

        // 6. Watch-list distance & local median income
        let minAvSq = 999_999;
        for (let k = 0; k < avLat.length; k++) {
          const dy = (avLat[k] - lat) * 111.32;
          const dx = (avLon[k] - lon) * cosRow;
          const d2 = dx * dx + dy * dy;
          if (d2 < minAvSq) minAvSq = d2;
        }
        const minAvKm = Math.sqrt(minAvSq);
        const avoidScore =
          minAvKm >= avoidKm * 1.5
            ? 1.0
            : minAvKm <= avoidKm * 0.5
              ? 0.02
              : (minAvKm - avoidKm * 0.5) / avoidKm;

        const ix = Math.min(incW - 1, Math.floor((x / cols) * incW));
        const medInc = incSub[iy * incW + ix];
        const incomeScore = Math.max(0.1, Math.min(1.0, (medInc - 245_000) / 205_000));

        // Family-balanced composite score:
        // Commute 24% + Schools 24% + Affordability 20% + Parks & Play 12% + Emergency Care 10% + Safety/Income 10%
        let score =
          0.24 * commuteScore +
          0.24 * schoolScore +
          0.20 * affordScore +
          0.12 * greenScore +
          0.10 * hospScore +
          0.06 * avoidScore +
          0.04 * incomeScore;

        if (minAvKm < avoidKm) {
          const frac = Math.max(0, minAvKm / avoidKm);
          score = Math.min(score, 0.04 + 0.24 * frac * frac);
        }

        const edgeFade = commFrac > 0.92 ? Math.max(0.2, (1 - commFrac) / 0.08) : 1.0;
        const [r, g, b, a] = scoreToRgba(score, edgeFade);
        const pOff = (imgRow * cols + x) * 4;
        rgba[pOff] = r;
        rgba[pOff + 1] = g;
        rgba[pOff + 2] = b;
        rgba[pOff + 3] = a;
      }
    }
    const rasterMs = performance.now() - tRaster0;

    // 2. Subtle commute rings
    const ringThresholds =
      query.maxCommuteMin >= 45
        ? [900, 1800, query.maxCommuteMin * 60]
        : [Math.round((query.maxCommuteMin * 60) / 2), query.maxCommuteMin * 60];
    const commuteRings = buildIsochroneContours(this.graph, reach, {
      thresholdsSec: ringThresholds,
      maxGridDim: 160,
      targetCellMeters: 600,
    });

    // 3. Score ALL active Boligsiden houses & family apartments inside the Work commute & under budget!
    //    If < 3 viable matches exist, progressively relax SOFT lines (rooms -> commute up to 60m -> home type)
    //    while keeping Budget HARD and School Proximity HIGH priority!
    const qualSchools = schoolField.qualifying;
    const schoolIdxArr = schoolField.schoolIdx;

    const collectCandidates = (
      reachData: ReachResult,
      relTierArr: Uint8Array | null,
      commCapSec: number,
      minRoomsFloor: number,
      homeTypeFilter: HomeTypeFilter,
      relaxedMode: boolean,
    ): { list: ScoredHouse[]; dreamCount: number } => {
      const list: ScoredHouse[] = [];
      let dreamCount = 0;
      const capDs = Math.round(commCapSec * reachData.costUnitScale);
      const rInvScale = 1 / reachData.costUnitScale;

      for (let i = 0; i < this.houses.length; i++) {
        const h = this.houses[i];
        if (h.p < 500_000 || h.m2 < 45) continue; // Exclude parking/garages; allow compact 45m² in fallback
        if (!relaxedMode && h.m2 < 50) continue;
        if (h.p > query.maxBudgetDkk) continue; // Budget is ALWAYS a hard line!
        if (!this.matchesHomeType(h.t, homeTypeFilter)) continue;
        if (minRoomsFloor > 0 && h.r < minRoomsFloor) continue;
        if (reachData.visitedGen[h.u] !== reachData.generation) continue;
        const dDs = reachData.dist[h.u];
        if (dDs > capDs) continue;

        const commSec = dDs * rInvScale;
        const commMin = commSec / 60;
        const relTier = (relTierArr ? relTierArr[h.u] : 0) as TransitReliabilityTier;
        const schSec = schoolTime[h.u];
        const hasTopSchool = schSec <= schoolMaxSec;
        const sIdx = hasTopSchool ? schoolIdxArr[h.u] : -1;
        const matchedSch = sIdx >= 0 ? qualSchools[sIdx] : null;
        const hospSec = hospitalTime[h.u];
        const hospMin = hospSec < INF ? hospSec / 60 : null;
        const hIdx = hospSec < INF ? hospitalIdxArr[h.u] : -1;
        const hospName = hIdx >= 0 ? this.acuteHospitals[hIdx].name : null;
        const greenInfo = this.greenScoreForNode(h.u);

        const av = this.nearestAvoid(h.lat, h.lon, activeAvoid);
        const farFromAvoid = av.km >= query.minAvoidKm;

        const incProps = this.incomeByCode.get(h.kc);
        const medDisp = incProps ? incProps.medDisp : null;
        const avgWage = incProps ? incProps.avgWage : null;

        const commFrac = commSec / commCapSec;
        const commScore = Math.max(0.15, 1.0 - 0.85 * Math.pow(commFrac, 0.85));
        const schScore = hasTopSchool ? 1.0 - 0.35 * (schSec / schoolMaxSec) : 0.06;
        const priceRatio = h.p / query.maxBudgetDkk;
        const affScore = Math.max(0.15, Math.min(1.0, 1.15 - 0.72 * priceRatio));
        const hospScore = this.hospitalScoreForSec(hospSec);
        const avScore = farFromAvoid ? 1.0 : Math.max(0.02, (av.km / query.minAvoidKm) * 0.4);
        const incScore = medDisp ? Math.max(0.1, Math.min(1.0, (medDisp - 245_000) / 205_000)) : 0.5;

        // When relaxed: keep School Proximity HIGH (34%) & Budget (22%), soften Medical (6%) & Commute (18%)
        let total = relaxedMode
          ? 0.18 * commScore +
            0.34 * schScore +
            0.22 * affScore +
            0.10 * greenInfo.score +
            0.06 * hospScore +
            0.06 * avScore +
            0.04 * incScore
          : 0.24 * commScore +
            0.25 * schScore +
            0.19 * affScore +
            0.12 * greenInfo.score +
            0.10 * hospScore +
            0.06 * avScore +
            0.04 * incScore;

        if (!farFromAvoid) {
          total *= 0.38;
        }

        const score100 = Math.round(Math.max(0, Math.min(100, total * 100)));
        const fitLabel: "Great fit" | "Good fit" | "Mixed" =
          score100 >= 75 ? "Great fit" : score100 >= 58 ? "Good fit" : "Mixed";

        if (hasTopSchool && farFromAvoid) {
          dreamCount++;
        }

        list.push({
          house: h,
          score: score100,
          fitLabel,
          commuteMode,
          commuteMin: commMin,
          commuteRelTier: relTier,
          bestSchoolName: matchedSch ? matchedSch.n : null,
          bestSchoolGpa: matchedSch && !matchedSch.st ? matchedSch.g : null,
          bestSchoolRank: matchedSch && !matchedSch.st ? matchedSch.rg : null,
          bestSchoolType: matchedSch ? matchedSch.t : null,
          bestSchoolIsSteiner: Boolean(matchedSch?.st === 1),
          schoolTravelMin: hasTopSchool ? schSec / 60 : null,
          hospitalMin: hospMin,
          hospitalName: hospName,
          playgroundWalkMin: greenInfo.playMin,
          parkWalkMin: greenInfo.parkMin,
          nearestAvoidKm: av.km,
          nearestAvoidName: av.name,
          muniMedDisp: medDisp,
          muniAvgWage: avgWage,
        });
      }
      return { list, dreamCount };
    };

    let { list: candidates, dreamCount: dreamHouseCount } = collectCandidates(
      reach,
      primarySolve.nodeRelTier,
      maxCommuteSec,
      query.minRooms,
      query.homeType,
      false,
    );
    let relaxedNote: string | null = null;

    // Progressive Smart Fallback if < 3 viable homes match strict filters:
    // Priority kept HARD: Price (budget) & School proximity; Soft lines relaxed in order:
    //   1) Fewer rooms / smaller m² & gentler ER weight
    //   2) Extend Work commute up to 60 min (1 hour)
    //   3) Also include other home types (houses + apartments) within 60 min
    const schoolLabel = query.steinerOnly ? "Rudolf Steiner schools" : "top schools";
    const needsFallback = candidates.length < 3 || dreamHouseCount === 0;
    if (needsFallback) {
      // Step 1: Relax rooms & size first (keep commute & homeType & budget)
      if (query.minRooms > 0) {
        const relaxedRooms = Math.max(0, query.minRooms - 1);
        const step1 = collectCandidates(
          reach,
          primarySolve.nodeRelTier,
          maxCommuteSec,
          relaxedRooms,
          query.homeType,
          true,
        );
        if (step1.list.length >= 3 && (step1.dreamCount > 0 || dreamHouseCount === 0)) {
          candidates = step1.list;
          dreamHouseCount = step1.dreamCount;
          relaxedNote = `Few exact ${query.minRooms}+ room matches under budget — showing next-best homes with ${relaxedRooms > 0 ? `${relaxedRooms}+ rooms` : "flexible size"} (budget & ${schoolLabel} kept).`;
        }
      }

      // Step 2: Still < 3 viable matches (or 0 near qualifying schools)? Extend Work commute up to 60 min!
      if ((candidates.length < 3 || dreamHouseCount === 0) && query.maxCommuteMin < 60) {
        const extSolve = solveCommute(3600);
        const extReach = extSolve.reach;
        activeReach = extReach;
        activeRelTier = extSolve.nodeRelTier;
        // Try requested rooms first within 60m, then relaxed rooms within 60m
        let step2 = collectCandidates(
          extReach,
          extSolve.nodeRelTier,
          3600,
          query.minRooms,
          query.homeType,
          true,
        );
        let relaxedParts = ["commute up to 60 min"];
        if (step2.list.length < 3 && query.minRooms > 0) {
          step2 = collectCandidates(extReach, extSolve.nodeRelTier, 3600, 0, query.homeType, true);
          relaxedParts = ["commute up to 60 min", "room/size limits"];
        }
        // Step 3: If still < 3 and user restricted to House or Apartment only, include both within 60m
        if (step2.list.length < 3 && query.homeType !== "all") {
          step2 = collectCandidates(extReach, extSolve.nodeRelTier, 3600, 0, "all", true);
          relaxedParts = ["commute up to 60 min", "rooms", "home type"];
        }
        if (step2.list.length > candidates.length || step2.dreamCount > dreamHouseCount) {
          candidates = step2.list;
          dreamHouseCount = step2.dreamCount;
          relaxedNote = `No exact matches in ${query.maxCommuteMin} min — showing next-best homes under budget by relaxing ${relaxedParts.join(" & ")} (${query.steinerOnly ? "Rudolf Steiner proximity" : "school proximity"} prioritized).`;
        }
      } else if (candidates.length < 3 && query.homeType !== "all") {
        // Already at 60m commute: relax homeType & rooms while keeping budget hard
        const step3 = collectCandidates(
          reach,
          primarySolve.nodeRelTier,
          maxCommuteSec,
          0,
          "all",
          true,
        );
        if (step3.list.length > candidates.length) {
          candidates = step3.list;
          dreamHouseCount = step3.dreamCount;
          relaxedNote = `Few ${query.homeType === "house" ? "houses" : "apartments"} under budget — showing all home types & sizes (budget & ${schoolLabel} kept).`;
        }
      }
    }

    // Store active reach & reliability tier for instant (<0.5ms) click-to-inspect!
    this.lastSpreadReach = activeReach;
    this.lastSpreadRelTier = activeRelTier;
    this.lastSpreadMode = commuteMode;

    if (query.sortBy === "price") {
      candidates.sort((a, b) => a.house.p - b.house.p || b.score - a.score);
    } else if (query.sortBy === "commute") {
      candidates.sort((a, b) => a.commuteMin - b.commuteMin || b.score - a.score);
    } else {
      candidates.sort((a, b) => b.score - a.score || a.commuteMin - b.commuteMin || a.house.p - b.house.p);
    }
    const topHouses = candidates.slice(0, 80);
    // Guarantee any matching saved homes ranked past #80 are still included for the Saved shortlist!
    if (query.savedIds && query.savedIds.length > 0) {
      const savedSet = new Set(query.savedIds);
      const alreadyInTop = new Set(topHouses.map((c) => c.house.id));
      for (let i = 80; i < candidates.length; i++) {
        const c = candidates[i];
        if (savedSet.has(c.house.id) && !alreadyInTop.has(c.house.id)) {
          topHouses.push(c);
        }
      }
    }

    const mapHouses = candidates.slice(0, 260);
    const housesGeojson: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: mapHouses.map((item) => ({
        type: "Feature",
        properties: {
          id: item.house.id,
          p: item.house.p,
          pm: item.house.pm,
          m2: item.house.m2,
          lot: item.house.lot,
          r: item.house.r,
          y: item.house.y,
          e: item.house.e,
          t: item.house.t,
          a: item.house.a,
          k: item.house.k,
          score: item.score,
          fitLabel: item.fitLabel,
          commuteMode: item.commuteMode,
          commuteMin: Number(item.commuteMin.toFixed(1)),
          relTier: item.commuteRelTier,
          schMin: item.schoolTravelMin !== null ? Number(item.schoolTravelMin.toFixed(1)) : -1,
          schName: item.bestSchoolName ?? "",
          schGpa: item.bestSchoolGpa ?? 0,
          schType: item.bestSchoolType ?? -1,
          schSteiner: item.bestSchoolIsSteiner ? 1 : 0,
          hospMin: item.hospitalMin !== null ? Number(item.hospitalMin.toFixed(1)) : -1,
          hospName: item.hospitalName ?? "",
          playMin: item.playgroundWalkMin ?? -1,
          parkMin: item.parkWalkMin ?? -1,
          avKm: Number(item.nearestAvoidKm.toFixed(1)),
          avName: item.nearestAvoidName,
          medDisp: item.muniMedDisp ?? 0,
          avgWage: item.muniAvgWage ?? 0,
        },
        geometry: {
          type: "Point",
          coordinates: [item.house.lon, item.house.lat],
        },
      })),
    };

    return {
      snap,
      raster: {
        width: cols,
        height: rows,
        rgba,
        bounds: [minLon, minLat, maxLon, maxLat],
      },
      commuteRings,
      topHouses,
      housesGeojson,
      matchingHouseCount: candidates.length,
      dreamHouseCount,
      relaxedNote,
      solveMs,
      rasterMs,
      totalMs: performance.now() - tTotal0,
    };
  }

  /**
   * Instant (<0.5 ms) neighborhood inspection for any tapped point on the map,
   * explaining why that area is green, amber, or red using the cached Work, School & Hospital fields.
   */
  inspectLocation(lat: number, lon: number, query: LivabilityQuery): NeighborhoodSnapshot | null {
    const snap = snapToNearestNode(this.graph, lat, lon, 3000);
    if (!snap) return null;
    const u = snap.node;

    const activeReach = this.lastSpreadReach;
    const commuteMode = this.lastSpreadMode;
    let commSec = Infinity;
    let commuteRelTier: TransitReliabilityTier = 0;
    if (activeReach && activeReach.visitedGen[u] === activeReach.generation) {
      commSec = activeReach.dist[u] / activeReach.costUnitScale;
      if (this.lastSpreadRelTier) {
        commuteRelTier = this.lastSpreadRelTier[u] as TransitReliabilityTier;
      }
    } else if (commuteMode === "car") {
      commSec = this.workSolver.getTimeSec(u);
    }
    const maxCommuteSec = query.maxCommuteMin * 60;
    const commuteMin = Number.isFinite(commSec) && commSec <= Math.max(maxCommuteSec, 3600) ? commSec / 60 : null;

    const schField = this.getTopSchoolField(query);
    const schSec = schField.timeSec[u];
    const schMaxSec = query.schoolMaxMin * 60;
    const sIdx = schSec <= schMaxSec ? schField.schoolIdx[u] : -1;
    const sch = sIdx >= 0 ? schField.qualifying[sIdx] : null;

    const hospField = this.getHospitalField(query.edgeCost);
    const hospSec = hospField.timeSec[u];
    const hospitalMin = hospSec < INF ? hospSec / 60 : null;
    const hIdx = hospSec < INF ? hospField.hospIdx[u] : -1;
    const hospitalName = hIdx >= 0 ? this.acuteHospitals[hIdx].name : null;

    const greenInfo = this.greenScoreForNode(u);
    const activeAvoid = this.getActiveAvoidAreas(query.includePrevention);
    const av = this.nearestAvoid(lat, lon, activeAvoid);

    // Local active family-sized homes within 2.2 km (honors homeType & minRooms!)
    const localPrices: number[] = [];
    for (let i = 0; i < this.houses.length; i++) {
      const h = this.houses[i];
      if (h.p < 500_000 || h.m2 < 50) continue;
      if (!this.matchesHomeType(h.t, query.homeType)) continue;
      if (query.minRooms > 0 && h.r < query.minRooms) continue;
      if (distKm(lat, lon, h.lat, h.lon) <= 2.2) {
        localPrices.push(h.p);
      }
    }
    localPrices.sort((a, b) => a - b);
    const localMedianPrice =
      localPrices.length > 0 ? localPrices[Math.floor(localPrices.length / 2)] : null;

    // Nearest municipality income info
    let muni: MunicipalityIncomeProps | null = null;
    let bestMuniD = Infinity;
    for (let i = 0; i < this.incomeList.length; i++) {
      const m = this.incomeList[i];
      const d = distKm(lat, lon, m.lat, m.lon);
      if (d < bestMuniD) {
        bestMuniD = d;
        muni = m;
      }
    }

    const commScore =
      commuteMin !== null ? Math.max(0.15, 1.0 - 0.85 * Math.pow((commuteMin * 60) / maxCommuteSec, 0.85)) : 0.1;
    const schScore = sch ? 1.0 - 0.35 * (schSec / schMaxSec) : 0.08;
    const affScore =
      localMedianPrice !== null
        ? Math.max(0.08, Math.min(1.0, 1.25 - 0.72 * (localMedianPrice / query.maxBudgetDkk)))
        : 0.45;
    const hospScore = this.hospitalScoreForSec(hospSec);
    const avScore = av.km >= query.minAvoidKm ? 1.0 : Math.max(0.02, (av.km / query.minAvoidKm) * 0.4);
    const incScore = muni ? Math.max(0.1, Math.min(1.0, (muni.medDisp - 245_000) / 205_000)) : 0.5;

    let raw =
      0.24 * commScore +
      0.25 * schScore +
      0.19 * affScore +
      0.12 * greenInfo.score +
      0.10 * hospScore +
      0.06 * avScore +
      0.04 * incScore;
    if (av.km < query.minAvoidKm) raw *= 0.38;

    const score = Math.round(Math.max(0, Math.min(100, raw * 100)));
    const fitLabel: "Great fit" | "Good fit" | "Mixed" =
      score >= 75 ? "Great fit" : score >= 58 ? "Good fit" : "Mixed";

    return {
      lat,
      lon,
      commuteMode,
      commuteMin,
      commuteRelTier,
      schoolName: sch ? sch.n : null,
      schoolGpa: sch && !sch.st ? sch.g : null,
      schoolType: sch ? sch.t : null,
      schoolIsSteiner: Boolean(sch?.st === 1),
      schoolTravelMin: sch ? schSec / 60 : null,
      hospitalMin,
      hospitalName,
      playgroundWalkMin: greenInfo.playMin,
      parkWalkMin: greenInfo.parkMin,
      nearestAvoidKm: av.km,
      nearestAvoidName: av.name,
      muniName: muni ? muni.name : null,
      muniMedDisp: muni ? muni.medDisp : null,
      muniAvgWage: muni ? muni.avgWage : null,
      localMedianPrice,
      nearbyHomesCount: localPrices.length,
      score,
      fitLabel,
    };
  }
}
