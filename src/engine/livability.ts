// livability.ts - Perfect Spot Finder Engine:
// Combines Work Commute Spread + Top School Walk/Bike Access + Live House Offers (Boligsiden)
// + Official 2025 Median Income (Danmarks Statistik) + Official Dec 2025 Avoidance Lists
// into a real-time continuous Green <-> Amber <-> Red raster field spreading outward from the Work Pin.

import { snapToNearestNode, type RoadGraph, type SnapResult } from "./format.ts";
import { ReachSolver } from "./solver.ts";
import { buildIsochroneContours, type IsochroneCollection } from "./contour.ts";
import {
  SchoolReachEngine,
  filterSchools,
  type SchoolRecord,
  type SchoolTravelMode,
  type SchoolTypeFilter,
  type SchoolTierFilter,
} from "./schools.ts";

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
  /** 0 = Villa (detached), 1 = Terraced house (rækkehus) */
  t: 0 | 1;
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
  maxCommuteMin: number; // e.g. 20, 30, 45, 60
  maxBudgetDkk: number; // e.g. 3_000_000 .. 15_000_000
  schoolMode: SchoolTravelMode; // walk | bike
  schoolMaxMin: number; // e.g. 10
  schoolType: SchoolTypeFilter; // all | public | private
  schoolTier: SchoolTierFilter; // top10 | top25 | gpa85 | all
  minAvoidKm: number; // e.g. 1.5, 2.5, 4.0
  includePrevention: boolean; // include official Forebyggelsesområder in addition to 7 Udsatte/Parallelsamfund
  edgeCost: Uint16Array; // car edge costs (respecting Historical Traffic!)
}

export interface ScoredHouse {
  house: HouseRecord;
  score: number; // 0..100
  commuteMin: number;
  bestSchoolName: string | null;
  bestSchoolGpa: number | null;
  bestSchoolRank: number | null;
  bestSchoolType: 0 | 1 | null;
  schoolTravelMin: number | null;
  nearestAvoidKm: number;
  nearestAvoidName: string;
  muniMedDisp: number | null;
  muniAvgWage: number | null;
}

export interface LivabilityResult {
  snap: SnapResult | null;
  /** Continuous Green-Amber-Red RGBA heatmap spread outward from the Work Pin */
  raster: {
    width: number;
    height: number;
    rgba: Uint8ClampedArray;
    bounds: [number, number, number, number]; // [minLon, minLat, maxLon, maxLat]
  } | null;
  /** Subtle commute ring contours (e.g. 15m, 30m, 45m) */
  commuteRings: IsochroneCollection | null;
  /** Active house offers inside the Work commute spread & under budget, sorted by Spot Score */
  topHouses: ScoredHouse[];
  /** GeoJSON of top matching houses for crisp map markers */
  housesGeojson: GeoJSON.FeatureCollection;
  /** Total affordable matching houses inside the work commute spread */
  matchingHouseCount: number;
  /** Count of houses that hit BOTH budget AND top-school ≤10m AND far from list areas */
  dreamHouseCount: number;
  /** Summary timings */
  solveMs: number;
  rasterMs: number;
  totalMs: number;
}

const INF = 1e9;
const METERS_PER_DEG_LAT = 111_320;

function distKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const cosLat = Math.cos(((lat1 + lat2) * 0.5 * Math.PI) / 180);
  return Math.hypot((lat2 - lat1) * 111.32, (lon2 - lon1) * 111.32 * cosLat);
}

/**
 * Map a composite score s in [0, 1] to a rich, readable Red -> Orange -> Amber -> Lime -> Emerald RGBA.
 */
function scoreToRgba(s: number, edgeFade: number): [number, number, number, number] {
  const c = Math.max(0, Math.min(1, s));
  let r: number;
  let g: number;
  let b: number;

  if (c < 0.25) {
    // Deep Crimson (#dc2626) -> Coral Red (#ef4444)
    const t = c / 0.25;
    r = 220 + (239 - 220) * t;
    g = 38 + (68 - 38) * t;
    b = 38 + (68 - 38) * t;
  } else if (c < 0.50) {
    // Red (#ef4444) -> Amber (#f59e0b)
    const t = (c - 0.25) / 0.25;
    r = 239 + (245 - 239) * t;
    g = 68 + (158 - 68) * t;
    b = 68 + (11 - 68) * t;
  } else if (c < 0.72) {
    // Amber (#f59e0b) -> Lime (#84cc16)
    const t = (c - 0.50) / 0.22;
    r = 245 + (132 - 245) * t;
    g = 158 + (204 - 158) * t;
    b = 11 + (22 - 11) * t;
  } else {
    // Lime (#84cc16) -> Vibrant Emerald (#10b981)
    const t = (c - 0.72) / 0.28;
    r = 132 + (16 - 132) * t;
    g = 204 + (185 - 204) * t;
    b = 22 + (129 - 22) * t;
  }

  // Slightly higher opacity in strong green sweet spots and red warning zones, gentler in middle
  const baseAlpha = c >= 0.72 ? 156 : c <= 0.25 ? 152 : 124;
  const a = Math.round(baseAlpha * edgeFade);
  return [Math.round(r), Math.round(g), Math.round(b), a];
}

interface CachedSchoolField {
  key: string;
  /** Minimum walk/bike travel time in seconds to a qualifying top school per carGraph node (INF if > schoolMaxSec) */
  timeSec: Float32Array;
  qualifying: SchoolRecord[];
}

export class LivabilityEngine {
  private readonly graph: RoadGraph;
  private readonly workSolver: ReachSolver;
  private readonly schoolEngine: SchoolReachEngine;
  private readonly schools: readonly SchoolRecord[];
  private readonly houses: readonly HouseRecord[];
  private readonly avoidAreas: readonly AvoidArea[];
  private readonly incomeByCode = new Map<string, MunicipalityIncomeProps>();
  private readonly incomeList: MunicipalityIncomeProps[] = [];

  private cachedSchoolField: CachedSchoolField | null = null;

  constructor(
    graph: RoadGraph,
    schoolEngine: SchoolReachEngine,
    schools: readonly SchoolRecord[],
    houses: readonly HouseRecord[],
    avoidAreas: readonly AvoidArea[],
    income: IncomeDataset | null,
  ) {
    this.graph = graph;
    this.workSolver = new ReachSolver(graph);
    this.schoolEngine = schoolEngine;
    this.schools = schools;
    this.houses = houses;
    this.avoidAreas = avoidAreas;

    if (income) {
      for (const f of income.features) {
        this.incomeByCode.set(f.properties.code, f.properties);
        this.incomeList.push(f.properties);
      }
    }
  }

  /**
   * Build & cache per-node minimum walk/bike time to ANY qualifying top school.
   * Reused instantaneously across Work Pin drags and Budget/Avoid slider adjustments.
   */
  private getTopSchoolField(query: LivabilityQuery): CachedSchoolField {
    const key = `${query.schoolMode}:${query.schoolMaxMin}:${query.schoolType}:${query.schoolTier}`;
    if (this.cachedSchoolField && this.cachedSchoolField.key === key) {
      return this.cachedSchoolField;
    }

    const filter = {
      schoolType: query.schoolType,
      rankBy: "gpa" as const,
      tier: query.schoolTier,
    };
    const { qualifying } = filterSchools(this.schools, filter);
    const maxSec = query.schoolMaxMin * 60;

    // Trigger SchoolReachEngine's cached multi-source Dijkstra on the symmetric walk/bike graph
    const field = this.schoolEngine.computeNodeSchoolTimeField(
      this.schools,
      filter,
      query.schoolMode,
      maxSec,
    );

    this.cachedSchoolField = { key, timeSec: field, qualifying };
    return this.cachedSchoolField;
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
        solveMs: 0,
        rasterMs: 0,
        totalMs: performance.now() - tTotal0,
      };
    }

    const maxCommuteSec = query.maxCommuteMin * 60;
    const reach = this.workSolver.solve([{ node: snap.node }], {
      maxTimeSec: maxCommuteSec,
      edgeCost: query.edgeCost,
    });
    const solveMs = reach.elapsedMs;

    const schoolField = this.getTopSchoolField(query);
    const schoolTime = schoolField.timeSec;
    const schoolMaxSec = query.schoolMaxMin * 60;
    const activeAvoid = this.getActiveAvoidAreas(query.includePrevention);

    // 1. Build crisp Green-Amber-Red raster spreading outward from the Work Pin
    const tRaster0 = performance.now();
    const { settledCount, settledNodes, dist, visitedGen, generation, costUnitScale } = reach;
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

    const midLat = 0.5 * (minLat + maxLat);
    const metersPerDegLon = METERS_PER_DEG_LAT * Math.cos((midLat * Math.PI) / 180);
    const maxOffRoadM = 1100;
    const padLat = (maxOffRoadM + 600) / METERS_PER_DEG_LAT;
    const padLon = (maxOffRoadM + 600) / metersPerDegLon;
    minLat -= padLat;
    maxLat += padLat;
    minLon -= padLon;
    maxLon += padLon;

    const widthM = Math.max(2000, (maxLon - minLon) * metersPerDegLon);
    const heightM = Math.max(2000, (maxLat - minLat) * METERS_PER_DEG_LAT);
    const maxDim = 220;
    const cellSizeM = Math.max(260, widthM / (maxDim - 2), heightM / (maxDim - 2));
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
    const priceSum = new Float64Array(totalCells);
    const priceCnt = new Uint32Array(totalCells);
    const affordCnt = new Uint32Array(totalCells);

    commGrid.fill(INF);
    offRoad.fill(INF);
    schGrid.fill(INF);

    const invScale = 1 / costUnitScale;

    // Splat reached road nodes (commute time + top school walk/bike time)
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
      if (st < schGrid[idx]) {
        schGrid[idx] = st;
      }
    }

    // Splat active house prices onto grid so affordability reflects real local market prices
    for (let i = 0; i < this.houses.length; i++) {
      const h = this.houses[i];
      if (h.lon < minLon || h.lon > maxLon || h.lat < minLat || h.lat > maxLat) continue;
      const gx = Math.round((h.lon - minLon) * invDLon);
      const gy = Math.round((h.lat - minLat) * invDLat);
      if (gx < 0 || gx >= cols || gy < 0 || gy >= rows) continue;
      const idx = gy * cols + gx;
      priceSum[idx] += h.p;
      priceCnt[idx]++;
      if (h.p <= query.maxBudgetDkk) affordCnt[idx]++;
    }

    // Two-pass Chamfer propagation for commute & school time (fills off-road land cleanly without leaking into sea)
    const offRoadSpeedMps = 12 / 3.6;
    const schOffRoadMps = (query.schoolMode === "walk" ? 4.8 : 13.0) / 3.6;
    const schMaxOffM = query.schoolMode === "walk" ? 320 : 650;

    for (let y = 1; y < rows - 1; y++) {
      const rowOff = y * cols;
      for (let x = 1; x < cols - 1; x++) {
        const idx = rowOff + x;
        let bestT = commGrid[idx];
        let bestD = offRoad[idx];
        let bestS = schGrid[idx];

        const relax = (nIdx: number, stepM: number) => {
          const nd = offRoad[nIdx] + stepM;
          if (nd <= maxOffRoadM) {
            const nt = commGrid[nIdx] + stepM / offRoadSpeedMps;
            if (nt < bestT) {
              bestT = nt;
              bestD = nd;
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
      }
    }

    for (let y = rows - 2; y >= 1; y--) {
      const rowOff = y * cols;
      for (let x = cols - 2; x >= 1; x--) {
        const idx = rowOff + x;
        let bestT = commGrid[idx];
        let bestD = offRoad[idx];
        let bestS = schGrid[idx];

        const relax = (nIdx: number, stepM: number) => {
          const nd = offRoad[nIdx] + stepM;
          if (nd <= maxOffRoadM) {
            const nt = commGrid[nIdx] + stepM / offRoadSpeedMps;
            if (nt < bestT) {
              bestT = nt;
              bestD = nd;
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
      }
    }

    // 2D separable box blur (~2.5 km neighborhood) for local house affordability & average price
    const blurR = Math.max(2, Math.min(8, Math.round(2500 / cellSizeM)));
    const smoothPrice = new Float32Array(totalCells);
    const smoothAffRatio = new Float32Array(totalCells);
    const tmpSum = new Float64Array(totalCells);
    const tmpCnt = new Float32Array(totalCells);
    const tmpAff = new Float32Array(totalCells);

    // Horizontal pass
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

    // Vertical pass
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

    // Precompute coarse municipality median income lookup on a tiny 36x36 sub-grid (fast O(1) per cell!)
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

    // Paint RGBA raster (row 0 = north = maxLat for MapLibre canvas/image coordinates!)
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
      const imgRow = rows - 1 - y; // Flip Y so North is top
      const iy = Math.min(incH - 1, Math.floor((y / rows) * incH));

      for (let x = 0; x < cols; x++) {
        const idx = y * cols + x;
        const tComm = commGrid[idx];
        if (tComm > maxCommuteSec) continue;

        const lon = minLon + x * dLon;

        // 1. Commute score (1.0 near work -> 0.25 at outer edge of maxCommuteSec)
        const commFrac = tComm / maxCommuteSec;
        const commuteScore = 1.0 - 0.72 * commFrac;

        // 2. Top-school walk/bike score (<= 10m = strong green boost)
        const tSch = schGrid[idx];
        let schoolScore: number;
        if (tSch <= schoolMaxSec) {
          schoolScore = 1.0 - 0.35 * (tSch / schoolMaxSec);
        } else if (tSch <= schoolMaxSec * 1.4) {
          schoolScore = 0.32;
        } else {
          schoolScore = 0.08;
        }

        // 3. House affordability score relative to user's Max Budget
        const locPrice = smoothPrice[idx];
        let affordScore: number;
        if (locPrice > 0) {
          const ratio = locPrice / query.maxBudgetDkk;
          const priceFactor =
            ratio <= 0.75 ? 1.0 : ratio >= 1.65 ? 0.04 : 1.0 - (ratio - 0.75) / 0.90;
          affordScore = 0.55 * priceFactor + 0.45 * Math.min(1, smoothAffRatio[idx] * 1.35);
        } else {
          affordScore = 0.45;
        }

        // 4. Distance from official list areas (strong crimson penalty inside avoidKm)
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

        // 5. Local municipality median income signal (250k -> 0.15, 450k -> 1.0)
        const ix = Math.min(incW - 1, Math.floor((x / cols) * incW));
        const medInc = incSub[iy * incW + ix];
        const incomeScore = Math.max(0.1, Math.min(1.0, (medInc - 245_000) / 205_000));

        let score =
          0.25 * commuteScore +
          0.32 * schoolScore +
          0.25 * affordScore +
          0.10 * avoidScore +
          0.08 * incomeScore;

        // Hard red push inside avoidance radius so listed areas unmistakably glow red
        if (minAvKm < avoidKm) {
          const frac = Math.max(0, minAvKm / avoidKm);
          score = Math.min(score, 0.04 + 0.24 * frac * frac);
        }

        // Gentle fade at outer 8% edge of commute spread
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

    // 2. Subtle commute reference rings (e.g. half-way & max commute)
    const ringThresholds =
      query.maxCommuteMin >= 45
        ? [900, 1800, query.maxCommuteMin * 60]
        : [Math.round((query.maxCommuteMin * 60) / 2), query.maxCommuteMin * 60];
    const commuteRings = buildIsochroneContours(this.graph, reach, {
      thresholdsSec: ringThresholds,
      maxGridDim: 160,
      targetCellMeters: 600,
    });

    // 3. Score ALL active Boligsiden houses inside the Work Pin's commute spread & under Max Budget!
    const candidates: ScoredHouse[] = [];
    let dreamHouseCount = 0;

    // Quick spatial lookup of qualifying schools (for finding best school name & GPA near top houses)
    const qualSchools = schoolField.qualifying;
    const maxSchStraightKm = query.schoolMode === "walk" ? 1.05 * (query.schoolMaxMin / 10) : 3.4 * (query.schoolMaxMin / 10);

    for (let i = 0; i < this.houses.length; i++) {
      const h = this.houses[i];
      if (h.p > query.maxBudgetDkk) continue;
      if (visitedGen[h.u] !== generation) continue;
      const dDs = dist[h.u];
      if (dDs > maxDs) continue;

      const commSec = dDs * invScale;
      const commMin = commSec / 60;
      const schSec = schoolTime[h.u];
      const hasTopSchool = schSec <= schoolMaxSec;

      const av = this.nearestAvoid(h.lat, h.lon, activeAvoid);
      const farFromAvoid = av.km >= query.minAvoidKm;

      const incProps = this.incomeByCode.get(h.kc);
      const medDisp = incProps ? incProps.medDisp : null;
      const avgWage = incProps ? incProps.avgWage : null;

      const commScore = 1.0 - 0.72 * (commSec / maxCommuteSec);
      const schScore = hasTopSchool ? 1.0 - 0.35 * (schSec / schoolMaxSec) : 0.08;
      const priceRatio = h.p / query.maxBudgetDkk;
      const affScore = Math.max(0.15, Math.min(1.0, 1.15 - 0.75 * priceRatio));
      const avScore = farFromAvoid ? 1.0 : Math.max(0.02, (av.km / query.minAvoidKm) * 0.4);
      const incScore = medDisp ? Math.max(0.1, Math.min(1.0, (medDisp - 245_000) / 205_000)) : 0.5;

      let total =
        0.25 * commScore +
        0.34 * schScore +
        0.23 * affScore +
        0.10 * avScore +
        0.08 * incScore;

      if (!farFromAvoid) {
        total *= 0.38;
      }

      if (hasTopSchool && farFromAvoid) {
        dreamHouseCount++;
      }

      candidates.push({
        house: h,
        score: Math.round(Math.max(0, Math.min(100, total * 100))),
        commuteMin: commMin,
        bestSchoolName: null,
        bestSchoolGpa: null,
        bestSchoolRank: null,
        bestSchoolType: null,
        schoolTravelMin: hasTopSchool ? schSec / 60 : null,
        nearestAvoidKm: av.km,
        nearestAvoidName: av.name,
        muniMedDisp: medDisp,
        muniAvgWage: avgWage,
      });
    }

    candidates.sort((a, b) => b.score - a.score || a.house.p - b.house.p);
    const topHouses = candidates.slice(0, 80);

    // Enrich top 80 houses with exact best qualifying school nearby (highest GPA within range)
    for (const item of topHouses) {
      if (item.schoolTravelMin === null) continue;
      let bestSch: SchoolRecord | null = null;
      let bestGpa = -1;
      for (let j = 0; j < qualSchools.length; j++) {
        const s = qualSchools[j];
        const d = distKm(item.house.lat, item.house.lon, s.lat, s.lon);
        if (d <= maxSchStraightKm && s.g > bestGpa) {
          bestGpa = s.g;
          bestSch = s;
        }
      }
      if (bestSch) {
        item.bestSchoolName = bestSch.n;
        item.bestSchoolGpa = bestSch.g;
        item.bestSchoolRank = bestSch.rg;
        item.bestSchoolType = bestSch.t;
      }
    }

    // Build GeoJSON of top 250 affordable matching houses for interactive map pins
    const mapHouses = candidates.slice(0, 250);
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
          commuteMin: Number(item.commuteMin.toFixed(1)),
          schMin: item.schoolTravelMin !== null ? Number(item.schoolTravelMin.toFixed(1)) : -1,
          schName: item.bestSchoolName ?? "",
          schGpa: item.bestSchoolGpa ?? 0,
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
      solveMs,
      rasterMs,
      totalMs: performance.now() - tTotal0,
    };
  }
}
