// livability.ts - Multi-Profile Home & Spot Finder Engine:
// Supports life-stage profiles (Single, With partner, With kids, Older couple, Older living alone, Custom)
// across a real-time Green <-> Amber <-> Red spread from the chosen Work or Area Pin:
//  1) Commute / Travel Access (car with historical traffic, GTFS RAPTOR transit, or bike+train)
//  2) Independent Kids' School Access (<=10 min walk/bike to strong official 2026 Danish schools, optional)
//  3) Budget Fit (live Boligsiden houses, townhouses & apartments including compact studios)
//  4) Nearby Parks & Playgrounds (41,241 OSM playgrounds & 804,673 green/park/forest/beach points, optional)
//  5) Emergency Medical Access (multi-source drive time to nearest of 97 Danish hospitals, optional)
//  6) Watch-List Avoidance (Dec 2025 official lists) & 2025 Danmarks Statistik Median Income (optional)

import {
  KM_PER_DEG_LAT,
  METERS_PER_DEG_LAT,
  ReachSolver,
  approxDistKm,
  buildIsochroneContours,
  snapToNearestNode,
  type IsochroneCollection,
  type ReachResult,
  type RoadGraph,
  type SnapResult,
} from "@reach1s/core";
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

export interface HospitalPoint {
  n: string;
  lat: number;
  lon: number;
  u: number;
  e?: number;
}

const RGRN_MAGIC = 0x4e524752;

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
  /** 0 = House (villa), 1 = Townhouse (rækkehus), 2 = Apartment (ejerlejlighed) */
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
  /** Set by `npm run data:listings:off`: listings are switched off and `houses` is empty. */
  disabled?: boolean;
}

export type FitLabel = "Great fit" | "Good fit" | "Mixed";

export type SearchProfileId =
  | "single"
  | "partner"
  | "family"
  | "senior_couple"
  | "senior_solo";

export interface LivabilityPriorities {
  schools: boolean;
  parks: boolean;
  hospital: boolean;
  safetyBuffer: boolean;
}

export interface LivabilityQuery {
  workLat: number;
  workLon: number;
  profile?: SearchProfileId;
  priorities?: LivabilityPriorities;
  commuteMode?: CommuteMode;
  maxCommuteMin: number;
  maxBudgetDkk: number;
  homeType: HomeTypeFilter;
  minRooms: number;
  sortBy: HomeSortBy;
  schoolMode: SchoolTravelMode;
  schoolMaxMin: number;
  schoolType: SchoolTypeFilter;
  schoolTier: SchoolTierFilter;
  steinerOnly?: boolean;
  minAvoidKm: number;
  includePrevention: boolean;
  savedIds?: readonly string[];
}

export interface NeighborhoodSnapshot {
  lat: number;
  lon: number;
  /** RCH1 node the tap snapped to; the school and ER times are read there. */
  node: number;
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
  fitLabel: FitLabel;
}

export interface ScoredHouse {
  house: HouseRecord;
  score: number;
  fitLabel: FitLabel;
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
  matchingHouseCount: number;
  dreamHouseCount: number;
  /** Non-null when strict filters had < 3 viable homes and soft constraints were relaxed (never budget!). */
  relaxedNote: string | null;
  solveMs: number;
  rasterMs: number;
  totalMs: number;
}

const INF = 1e9;
const WALK_M_PER_MIN = 80;
const TOP_HOUSES_CAP = 260;

const DEFAULT_PRIORITIES: LivabilityPriorities = {
  schools: true,
  parks: true,
  hospital: true,
  safetyBuffer: true,
};

type WeightKind = "raster" | "house" | "relaxed" | "inspect";

interface ScoringWeights {
  commute: number;
  school: number;
  afford: number;
  green: number;
  hosp: number;
  avoid: number;
  income: number;
}

interface ResolvedScoringConfig {
  profile: SearchProfileId;
  priorities: LivabilityPriorities;
  safetyActive: boolean;
  isSenior: boolean;
  isPureFamily: boolean;
  includePlaygrounds: boolean;
  minAreaStrict: number;
  minAreaRelaxed: number;
  minPriceDkk: number;
  weightsFor(kind: WeightKind): ScoringWeights;
}

function normalizeWeights(raw: ScoringWeights): ScoringWeights {
  const sum =
    raw.commute + raw.school + raw.afford + raw.green + raw.hosp + raw.avoid + raw.income;
  if (sum <= 0) {
    return { commute: 0.65, school: 0, afford: 0.35, green: 0, hosp: 0, avoid: 0, income: 0 };
  }
  return {
    commute: raw.commute / sum,
    school: raw.school / sum,
    afford: raw.afford / sum,
    green: raw.green / sum,
    hosp: raw.hosp / sum,
    avoid: raw.avoid / sum,
    income: raw.income / sum,
  };
}

function resolveScoringConfig(query: LivabilityQuery): ResolvedScoringConfig {
  const profile: SearchProfileId = query.profile ?? "family";
  const priorities: LivabilityPriorities = query.priorities ?? DEFAULT_PRIORITIES;
  const safetyActive = priorities.safetyBuffer && query.minAvoidKm > 0;
  const isSenior = profile === "senior_couple" || profile === "senior_solo";
  const isPureFamily =
    profile === "family" &&
    priorities.schools &&
    priorities.parks &&
    priorities.hospital &&
    safetyActive;
  const includePlaygrounds = priorities.schools;
  const minAreaStrict = query.minRooms >= 3 ? 50 : 24;
  const minAreaRelaxed = query.minRooms >= 3 ? 45 : 24;
  const minPriceDkk = query.minRooms >= 3 ? 500_000 : 350_000;

  const weightsFor = (kind: WeightKind): ScoringWeights => {
    if (isPureFamily) {
      if (kind === "raster") {
        return { commute: 0.24, school: 0.24, afford: 0.20, green: 0.12, hosp: 0.10, avoid: 0.06, income: 0.04 };
      }
      if (kind === "relaxed") {
        return { commute: 0.18, school: 0.34, afford: 0.22, green: 0.10, hosp: 0.06, avoid: 0.06, income: 0.04 };
      }
      return { commute: 0.24, school: 0.25, afford: 0.19, green: 0.12, hosp: 0.10, avoid: 0.06, income: 0.04 };
    }

    if (!priorities.schools && !priorities.parks && !priorities.hospital && !safetyActive) {
      if (kind === "raster") {
        return { commute: 0.62, school: 0, afford: 0.38, green: 0, hosp: 0, avoid: 0, income: 0 };
      }
      return { commute: 0.68, school: 0, afford: 0.32, green: 0, hosp: 0, avoid: 0, income: 0 };
    }

    if (isSenior) {
      return normalizeWeights({
        commute: 0.16,
        afford: 0.24,
        school: priorities.schools ? 0.16 : 0,
        green: priorities.parks ? 0.22 : 0,
        hosp: priorities.hospital ? 0.26 : 0,
        avoid: safetyActive ? 0.10 : 0,
        income: safetyActive ? 0.04 : 0,
      });
    }

    return normalizeWeights({
      commute: kind === "relaxed" && priorities.schools ? 0.28 : 0.40,
      afford: 0.26,
      school: priorities.schools ? (kind === "relaxed" ? 0.34 : 0.24) : 0,
      green: priorities.parks ? 0.16 : 0,
      hosp: priorities.hospital ? 0.10 : 0,
      avoid: safetyActive ? 0.08 : 0,
      income: safetyActive ? 0.04 : 0,
    });
  };

  return {
    profile,
    priorities,
    safetyActive,
    isSenior,
    isPureFamily,
    includePlaygrounds,
    minAreaStrict,
    minAreaRelaxed,
    minPriceDkk,
    weightsFor,
  };
}

function fitLabelForScore(score: number): FitLabel {
  return score >= 75 ? "Great fit" : score >= 58 ? "Good fit" : "Mixed";
}

function scoreCommuteCurve(commSec: number, maxCommuteSec: number, isPureFamily: boolean): number {
  if (isPureFamily) {
    return Math.max(0.15, 1.0 - 0.85 * Math.pow(commSec / maxCommuteSec, 0.85));
  }
  if (commSec > maxCommuteSec) {
    const overFrac = (commSec - maxCommuteSec) / Math.max(60, maxCommuteSec);
    return Math.max(0.02, 0.22 * Math.exp(-2.2 * overFrac));
  }
  const ratio = Math.min(1, Math.max(0, commSec / maxCommuteSec));
  return Math.max(0.22, 1.0 - 0.78 * Math.pow(ratio, 1.8));
}

function scoreHouseAffordability(priceRatio: number, isPureFamily: boolean): number {
  if (isPureFamily) {
    return Math.max(0.15, Math.min(1.0, 1.15 - 0.72 * priceRatio));
  }
  return Math.max(0.65, Math.min(1.0, 1.15 - 0.45 * priceRatio));
}

function scoreIncome(medDisp: number): number {
  return Math.max(0.1, Math.min(1.0, (medDisp - 245_000) / 205_000));
}

/**
 * Single-hue sequential scale (colour-blind safe): a faint slate wash for weak
 * scores, deepening to meadow green for strong ones. Alpha rises with score, so
 * weak areas recede into the basemap instead of shouting.
 */
const SCORE_LOW_RGB = [154, 168, 173] as const; // #9AA8AD slate
const SCORE_HIGH_RGB = [31, 122, 77] as const; // #1F7A4D meadow

function scoreToRgba(s: number, edgeFade: number): [number, number, number, number] {
  const c = Math.max(0, Math.min(1, s));
  // Ease the hue in so the middle stays a light sage and only good areas go deep.
  const t = c * c * (3 - 2 * c);
  const r = SCORE_LOW_RGB[0] + (SCORE_HIGH_RGB[0] - SCORE_LOW_RGB[0]) * t;
  const g = SCORE_LOW_RGB[1] + (SCORE_HIGH_RGB[1] - SCORE_LOW_RGB[1]) * t;
  const b = SCORE_LOW_RGB[2] + (SCORE_HIGH_RGB[2] - SCORE_LOW_RGB[2]) * t;
  const baseAlpha = 46 + 190 * Math.pow(c, 1.3);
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
    hospIdx: Int32Array;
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
    hospitals: readonly HospitalPoint[] = [],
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
      const nearExisting = erCoords.some(([la, lo]) => approxDistKm(lat, lon, la, lo) < 2.0);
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

  private getHospitalField(edgeCost: Uint16Array): { timeSec: Float32Array; hospIdx: Int32Array } {
    if (this.cachedHospitalField && this.cachedHospitalField.edgeCostRef === edgeCost) {
      return {
        timeSec: this.cachedHospitalField.timeSec,
        hospIdx: this.cachedHospitalField.hospIdx,
      };
    }
    const { timeSec, sourceIdx } = this.workSolver.solveNearestSource(
      this.acuteHospitals.map((h) => h.u),
      { maxTimeSec: 2100, edgeCost },
    );
    this.cachedHospitalField = { edgeCostRef: edgeCost, timeSec, hospIdx: sourceIdx };
    return { timeSec, hospIdx: sourceIdx };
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
      const d = approxDistKm(lat, lon, a.lat, a.lon);
      if (d < bestKm) {
        bestKm = d;
        bestName = `${a.n} (${a.k})`;
      }
    }
    return { km: bestKm, name: bestName };
  }

  private nearestMunicipality(lat: number, lon: number): MunicipalityIncomeProps | null {
    let best: MunicipalityIncomeProps | null = null;
    let bestD = Infinity;
    for (let i = 0; i < this.incomeList.length; i++) {
      const m = this.incomeList[i];
      const d = approxDistKm(lat, lon, m.lat, m.lon);
      if (d < bestD) {
        bestD = d;
        best = m;
      }
    }
    return best;
  }

  private matchesHomeType(t: 0 | 1 | 2, filter: HomeTypeFilter): boolean {
    if (filter === "all") return true;
    if (filter === "house") return t === 0 || t === 1;
    return t === 2;
  }

  private greenScoreForNode(
    u: number,
    includePlaygrounds = true,
  ): { score: number; playMin: number | null; parkMin: number | null } {
    if (!this.green) return { score: 0.65, playMin: null, parkMin: null };
    const playM = this.green.playDist10m[u] * 10;
    const parkM = this.green.parkDist10m[u] * 10;
    // Playgrounds: <= 300m (~3.5m walk) = 1.0, >= 1400m = 0.1
    const playS = playM <= 300 ? 1.0 : playM >= 1400 ? 0.1 : 1.0 - ((playM - 300) / 1100) * 0.9;
    // Parks/forests/beaches: <= 400m (~5m walk) = 1.0, >= 1800m = 0.15
    const parkS = parkM <= 400 ? 1.0 : parkM >= 1800 ? 0.15 : 1.0 - ((parkM - 400) / 1400) * 0.85;
    return {
      score: includePlaygrounds ? 0.55 * playS + 0.45 * parkS : parkS,
      playMin: includePlaygrounds && playM < 2500 ? Math.max(1, Math.round(playM / WALK_M_PER_MIN)) : null,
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

  computePerfectSpotSpread(query: LivabilityQuery, edgeCost: Uint16Array): LivabilityResult {
    const tTotal0 = performance.now();
    const cfg = resolveScoringConfig(query);
    const snap = snapToNearestNode(this.graph, query.workLat, query.workLon, 15_000);
    if (!snap) {
      return {
        snap: null,
        raster: null,
        commuteRings: null,
        topHouses: [],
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
      if (commuteMode !== "car" && this.transitEngine) {
        const tr = this.transitEngine.solveCommuteSpread(
          query.workLat,
          query.workLon,
          capSec,
          commuteMode,
        );
        if (tr) return { reach: tr.reach, nodeRelTier: tr.nodeRelTier };
      }
      const r = this.workSolver.solve([{ node: snap.node }], {
        maxTimeSec: capSec,
        edgeCost,
      });
      return { reach: r, nodeRelTier: null };
    };

    const primarySolve = solveCommute(maxCommuteSec);
    const reach = primarySolve.reach;
    let activeReach: ReachResult = reach;
    let activeRelTier: Uint8Array | null = primarySolve.nodeRelTier;
    const solveMs = reach.elapsedMs;

    const schoolField = cfg.priorities.schools ? this.getTopSchoolField(query) : null;
    const schoolTime = schoolField ? schoolField.timeSec : null;
    const hospField = cfg.priorities.hospital ? this.getHospitalField(edgeCost) : null;
    const hospitalTime = hospField ? hospField.timeSec : null;
    const hospitalIdxArr = hospField ? hospField.hospIdx : null;
    const schoolMaxSec = query.schoolMaxMin * 60;
    const activeAvoid = cfg.safetyActive ? this.getActiveAvoidAreas(query.includePrevention) : [];

    // 1. Build crisp Green-Amber-Red raster spreading outward from the Work / Area Pin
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
      if (schoolTime) {
        const st = schoolTime[u];
        if (st < schGrid[idx]) schGrid[idx] = st;
      }
      if (hospitalTime) {
        const ht = hospitalTime[u];
        if (ht < hospGrid[idx]) hospGrid[idx] = ht;
      }
      if (this.green && cfg.priorities.parks) {
        const gs = this.greenScoreForNode(u, cfg.includePlaygrounds).score;
        if (gs > greenGrid[idx]) greenGrid[idx] = gs;
      }
    }

    // Splat live homes matching the selected homeType & minRooms floors onto affordability grid
    for (let i = 0; i < this.houses.length; i++) {
      const h = this.houses[i];
      if (h.p < cfg.minPriceDkk || h.m2 < cfg.minAreaStrict || h.r < 1) continue;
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

    const offRoadSpeedMps = (commuteMode === "transit" ? 4.8 : 12) / 3.6;
    const schOffRoadMps = (query.schoolMode === "walk" ? 4.8 : 13.0) / 3.6;
    const schMaxOffM = query.schoolMode === "walk" ? 320 : 650;

    const runChamferPass = (dir: 1 | -1) => {
      const yStart = dir === 1 ? 1 : rows - 2;
      const yEnd = dir === 1 ? rows - 1 : 0;
      const xStart = dir === 1 ? 1 : cols - 2;
      const xEnd = dir === 1 ? cols - 1 : 0;
      const dX = -dir;
      const dY = -dir * cols;
      const nOffsets = [dX, dY, dY - dir, dY + dir];
      const nSteps = [stepXM, stepYM, stepDiagM, stepDiagM];

      for (let y = yStart; y !== yEnd; y += dir) {
        const rowOff = y * cols;
        for (let x = xStart; x !== xEnd; x += dir) {
          const idx = rowOff + x;
          let bestT = commGrid[idx];
          let bestD = offRoad[idx];
          let bestS = schGrid[idx];
          let bestH = hospGrid[idx];
          let bestG = greenGrid[idx];

          for (let k = 0; k < 4; k++) {
            const nIdx = idx + nOffsets[k];
            const stepM = nSteps[k];
            const nd = offRoad[nIdx] + stepM;
            if (nd <= maxOffRoadM) {
              const nt = commGrid[nIdx] + stepM / offRoadSpeedMps;
              if (nt < bestT) {
                bestT = nt;
                bestD = nd;
              }
              if (hospitalTime && hospGrid[nIdx] < INF) {
                const nh = hospGrid[nIdx] + stepM / offRoadSpeedMps;
                if (nh < bestH) bestH = nh;
              }
              if (cfg.priorities.parks && greenGrid[nIdx] > bestG) {
                bestG = greenGrid[nIdx] * 0.97;
              }
            }
            if (schoolTime && schGrid[nIdx] < INF && nd <= schMaxOffM) {
              const ns = schGrid[nIdx] + stepM / schOffRoadMps;
              if (ns < bestS) bestS = ns;
            }
          }

          commGrid[idx] = bestT;
          offRoad[idx] = bestD;
          schGrid[idx] = bestS;
          hospGrid[idx] = bestH;
          greenGrid[idx] = bestG;
        }
      }
    };

    runChamferPass(1);
    runChamferPass(-1);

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

    const rasterWeights = cfg.weightsFor("raster");

    // Coarse 36x36 municipality median income lookup (when safety/income weight active)
    const incW = 36;
    const incH = 36;
    const incSub = rasterWeights.income > 0 ? new Float32Array(incW * incH) : null;
    if (incSub) {
      for (let iy = 0; iy < incH; iy++) {
        const la = minLat + ((iy + 0.5) / incH) * (maxLat - minLat);
        for (let ix = 0; ix < incW; ix++) {
          const lo = minLon + ((ix + 0.5) / incW) * (maxLon - minLon);
          incSub[iy * incW + ix] = this.nearestMunicipality(la, lo)?.medDisp ?? 320_000;
        }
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
      const cosRow = Math.cos((lat * Math.PI) / 180) * KM_PER_DEG_LAT;
      const imgRow = rows - 1 - y;
      const iy = Math.min(incH - 1, Math.floor((y / rows) * incH));

      for (let x = 0; x < cols; x++) {
        const idx = y * cols + x;
        const tComm = commGrid[idx];
        if (tComm > maxCommuteSec) continue;

        const lon = minLon + x * dLon;

        const commFrac = tComm / maxCommuteSec;
        const commuteScore = scoreCommuteCurve(tComm, maxCommuteSec, cfg.isPureFamily);

        // 2. Kids' Independent School Access (<= 10m walk/bike, optional)
        let schoolScore = 0;
        if (schoolTime) {
          const tSch = schGrid[idx];
          schoolScore =
            tSch <= schoolMaxSec
              ? 1.0 - 0.35 * (tSch / schoolMaxSec)
              : tSch <= schoolMaxSec * 1.35
                ? 0.32
                : 0.08;
        }

        // 3. Budget Affordability
        const locPrice = smoothPrice[idx];
        let affordScore: number;
        if (locPrice > 0) {
          const ratio = locPrice / query.maxBudgetDkk;
          const priceFactor = cfg.isPureFamily
            ? ratio <= 0.78
              ? 1.0
              : ratio >= 1.65
                ? 0.04
                : 1.0 - (ratio - 0.78) / 0.87
            : ratio <= 0.78
              ? 1.0
              : ratio >= 1.55
                ? 0.14
                : 1.0 - ((ratio - 0.78) / 0.77) * 0.86;
          affordScore = 0.55 * priceFactor + 0.45 * Math.min(1, smoothAffRatio[idx] * 1.4);
        } else {
          affordScore = 0.45;
        }

        // 4. Parks & Playgrounds nearby (optional)
        const greenScore = cfg.priorities.parks
          ? greenGrid[idx] >= 0
            ? greenGrid[idx]
            : 0.55
          : 0;

        // 5. Emergency Medical / Hospital drive access (optional)
        const hospScore = hospitalTime ? this.hospitalScoreForSec(hospGrid[idx]) : 0;

        // 6. Watch-list distance & local median income (optional)
        let minAvKm = 999;
        let avoidScore = 0;
        if (cfg.safetyActive) {
          let minAvSq = 999_999;
          for (let k = 0; k < avLat.length; k++) {
            const dy = (avLat[k] - lat) * KM_PER_DEG_LAT;
            const dx = (avLon[k] - lon) * cosRow;
            const d2 = dx * dx + dy * dy;
            if (d2 < minAvSq) minAvSq = d2;
          }
          minAvKm = Math.sqrt(minAvSq);
          avoidScore =
            minAvKm >= avoidKm * 1.5
              ? 1.0
              : minAvKm <= avoidKm * 0.5
                ? 0.02
                : (minAvKm - avoidKm * 0.5) / avoidKm;
        }

        const ix = Math.min(incW - 1, Math.floor((x / cols) * incW));
        const incomeScore = incSub ? scoreIncome(incSub[iy * incW + ix]) : 0;

        let score =
          rasterWeights.commute * commuteScore +
          rasterWeights.school * schoolScore +
          rasterWeights.afford * affordScore +
          rasterWeights.green * greenScore +
          rasterWeights.hosp * hospScore +
          rasterWeights.avoid * avoidScore +
          rasterWeights.income * incomeScore;

        if (cfg.safetyActive && minAvKm < avoidKm) {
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

    // 3. Score ALL active Boligsiden homes inside the Work/Area commute & under budget!
    //    If < 3 viable matches exist (or 0 near qualifying schools when schools matter),
    //    progressively relax SOFT lines (rooms -> commute up to 60m -> home type) while keeping Budget HARD!
    const qualSchools = schoolField ? schoolField.qualifying : [];
    const schoolIdxArr = schoolField ? schoolField.schoolIdx : null;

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
      const minArea = relaxedMode ? cfg.minAreaRelaxed : cfg.minAreaStrict;
      const w = cfg.weightsFor(relaxedMode ? "relaxed" : "house");

      for (let i = 0; i < this.houses.length; i++) {
        const h = this.houses[i];
        if (h.p < cfg.minPriceDkk || h.m2 < minArea || h.r < 1) continue; // Exclude parking/garages
        if (h.p > query.maxBudgetDkk) continue; // Budget is ALWAYS a hard line!
        if (!this.matchesHomeType(h.t, homeTypeFilter)) continue;
        if (minRoomsFloor > 0 && h.r < minRoomsFloor) continue;
        if (reachData.visitedGen[h.u] !== reachData.generation) continue;
        const dDs = reachData.dist[h.u];
        if (dDs > capDs) continue;

        const commSec = dDs * rInvScale;
        const commMin = commSec / 60;
        const relTier = (relTierArr ? relTierArr[h.u] : 0) as TransitReliabilityTier;

        const schSec = schoolTime ? schoolTime[h.u] : INF;
        const hasTopSchool = Boolean(schoolTime && schoolIdxArr && schSec <= schoolMaxSec);
        const sIdx = hasTopSchool && schoolIdxArr ? schoolIdxArr[h.u] : -1;
        const matchedSch = sIdx >= 0 ? qualSchools[sIdx] : null;

        const hospSec = hospitalTime ? hospitalTime[h.u] : INF;
        const hospMin = hospSec < INF ? hospSec / 60 : null;
        const hIdx = hospSec < INF && hospitalIdxArr ? hospitalIdxArr[h.u] : -1;
        const hospName = hIdx >= 0 ? this.acuteHospitals[hIdx].name : null;

        const greenInfo = cfg.priorities.parks
          ? this.greenScoreForNode(h.u, cfg.includePlaygrounds)
          : { score: 0, playMin: null, parkMin: null };

        const av = cfg.safetyActive
          ? this.nearestAvoid(h.lat, h.lon, activeAvoid)
          : { km: 999, name: "" };
        const farFromAvoid = !cfg.safetyActive || av.km >= query.minAvoidKm;

        const incProps = this.incomeByCode.get(h.kc);
        const medDisp = incProps ? incProps.medDisp : null;
        const avgWage = incProps ? incProps.avgWage : null;

        const commScore = scoreCommuteCurve(
          commSec,
          cfg.isPureFamily ? commCapSec : maxCommuteSec,
          cfg.isPureFamily,
        );
        const schScore = cfg.priorities.schools
          ? hasTopSchool
            ? 1.0 - 0.35 * (schSec / schoolMaxSec)
            : 0.06
          : 0;
        const affScore = scoreHouseAffordability(h.p / query.maxBudgetDkk, cfg.isPureFamily);
        const hospScore = cfg.priorities.hospital ? this.hospitalScoreForSec(hospSec) : 0;
        const avScore = cfg.safetyActive
          ? farFromAvoid
            ? 1.0
            : Math.max(0.02, (av.km / query.minAvoidKm) * 0.4)
          : 0;
        const incScore = w.income > 0 && medDisp ? scoreIncome(medDisp) : 0.5;

        let total =
          w.commute * commScore +
          w.school * schScore +
          w.afford * affScore +
          w.green * greenInfo.score +
          w.hosp * hospScore +
          w.avoid * avScore +
          w.income * incScore;

        if (cfg.safetyActive && !farFromAvoid) {
          total *= 0.38;
        }

        if (commSec > maxCommuteSec) {
          if (!cfg.isPureFamily) {
            const overRatio = commSec / Math.max(60, maxCommuteSec);
            total = Math.min(total, Math.max(0.28, 0.72 - 0.35 * (overRatio - 1)));
          } else {
            total = Math.min(total, 0.74);
          }
        }

        const score100 = Math.round(Math.max(0, Math.min(100, total * 100)));
        const fitLabel = fitLabelForScore(score100);

        if (cfg.priorities.schools ? hasTopSchool && farFromAvoid : score100 >= 75 && farFromAvoid) {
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
    // Priority kept HARD: Price (budget) & School proximity (when schools are enabled)
    const schoolLabel = query.steinerOnly ? "Rudolf Steiner schools" : "top schools";
    const needsFallback = cfg.priorities.schools
      ? candidates.length < 3 || dreamHouseCount === 0
      : candidates.length < 3;
    // With listings switched off there is nothing to relax towards; skip the extra solves.
    if (needsFallback && this.houses.length > 0) {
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
        const meetsDream = !cfg.priorities.schools || step1.dreamCount > 0 || dreamHouseCount === 0;
        if (step1.list.length >= 3 && meetsDream) {
          candidates = step1.list;
          dreamHouseCount = step1.dreamCount;
          relaxedNote = cfg.priorities.schools
            ? `Few exact ${query.minRooms}+ room matches under budget — showing next-best homes with ${relaxedRooms > 0 ? `${relaxedRooms}+ rooms` : "flexible size"} (budget & ${schoolLabel} kept).`
            : `Few exact ${query.minRooms}+ room matches under budget — showing next-best homes with ${relaxedRooms > 0 ? `${relaxedRooms}+ rooms` : "flexible size"} (budget kept).`;
        }
      }

      // Step 2: Still < 3 viable matches (or 0 near qualifying schools)? Extend commute up to 60 min!
      if ((candidates.length < 3 || (cfg.priorities.schools && dreamHouseCount === 0)) && query.maxCommuteMin < 60) {
        const extSolve = solveCommute(3600);
        const extReach = extSolve.reach;
        activeReach = extReach;
        activeRelTier = extSolve.nodeRelTier;
        let step2 = collectCandidates(
          extReach,
          extSolve.nodeRelTier,
          3600,
          query.minRooms,
          query.homeType,
          true,
        );
        let relaxedParts = ["travel time up to 60 min"];
        if (step2.list.length < 3 && query.minRooms > 0) {
          step2 = collectCandidates(extReach, extSolve.nodeRelTier, 3600, 0, query.homeType, true);
          relaxedParts = ["travel time up to 60 min", "room/size limits"];
        }
        if (step2.list.length < 3 && query.homeType !== "all") {
          step2 = collectCandidates(extReach, extSolve.nodeRelTier, 3600, 0, "all", true);
          relaxedParts = ["travel time up to 60 min", "rooms", "home type"];
        }
        if (step2.list.length > candidates.length || (cfg.priorities.schools && step2.dreamCount > dreamHouseCount)) {
          candidates = step2.list;
          dreamHouseCount = step2.dreamCount;
          relaxedNote = cfg.priorities.schools
            ? `No exact matches in ${query.maxCommuteMin} min — showing next-best homes under budget by relaxing ${relaxedParts.join(" & ")} (${query.steinerOnly ? "Rudolf Steiner proximity" : "school proximity"} prioritized).`
            : `Few exact matches in ${query.maxCommuteMin} min — showing next-best homes under budget by relaxing ${relaxedParts.join(" & ")} (budget kept).`;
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
          relaxedNote = cfg.priorities.schools
            ? `Few ${query.homeType === "house" ? "houses" : "apartments"} under budget — showing all home types & sizes (budget & ${schoolLabel} kept).`
            : `Few ${query.homeType === "house" ? "houses" : "apartments"} under budget — showing all home types & sizes (budget kept).`;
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
    const topHouses = candidates.slice(0, TOP_HOUSES_CAP);
    if (query.savedIds && query.savedIds.length > 0) {
      const savedSet = new Set(query.savedIds);
      const alreadyInTop = new Set(topHouses.map((c) => c.house.id));
      for (let i = TOP_HOUSES_CAP; i < candidates.length; i++) {
        const c = candidates[i];
        if (savedSet.has(c.house.id) && !alreadyInTop.has(c.house.id)) {
          topHouses.push(c);
        }
      }
    }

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
   * explaining why that area is green, amber, or red using the cached fields and active profile priorities.
   */
  inspectLocation(
    lat: number,
    lon: number,
    query: LivabilityQuery,
    edgeCost: Uint16Array,
  ): NeighborhoodSnapshot | null {
    const cfg = resolveScoringConfig(query);
    const w = cfg.weightsFor("inspect");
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

    const schField = cfg.priorities.schools ? this.getTopSchoolField(query) : null;
    const schSec = schField ? schField.timeSec[u] : INF;
    const schMaxSec = query.schoolMaxMin * 60;
    const sIdx = schField && schSec <= schMaxSec ? schField.schoolIdx[u] : -1;
    const sch = schField && sIdx >= 0 ? schField.qualifying[sIdx] : null;

    const hospField = cfg.priorities.hospital ? this.getHospitalField(edgeCost) : null;
    const hospSec = hospField ? hospField.timeSec[u] : INF;
    const hospitalMin = hospSec < INF ? hospSec / 60 : null;
    const hIdx = hospField && hospSec < INF ? hospField.hospIdx[u] : -1;
    const hospitalName = hIdx >= 0 ? this.acuteHospitals[hIdx].name : null;

    const greenInfo = cfg.priorities.parks
      ? this.greenScoreForNode(u, cfg.includePlaygrounds)
      : { score: 0, playMin: null, parkMin: null };
    const activeAvoid = cfg.safetyActive ? this.getActiveAvoidAreas(query.includePrevention) : [];
    const av = cfg.safetyActive ? this.nearestAvoid(lat, lon, activeAvoid) : { km: 999, name: "" };

    const localPrices: number[] = [];
    for (let i = 0; i < this.houses.length; i++) {
      const h = this.houses[i];
      if (h.p < cfg.minPriceDkk || h.m2 < cfg.minAreaStrict || h.r < 1) continue;
      if (!this.matchesHomeType(h.t, query.homeType)) continue;
      if (query.minRooms > 0 && h.r < query.minRooms) continue;
      if (approxDistKm(lat, lon, h.lat, h.lon) <= 2.2) {
        localPrices.push(h.p);
      }
    }
    localPrices.sort((a, b) => a - b);
    const localMedianPrice =
      localPrices.length > 0 ? localPrices[Math.floor(localPrices.length / 2)] : null;

    const muni = this.nearestMunicipality(lat, lon);

    const commScore =
      commuteMin !== null
        ? scoreCommuteCurve(commuteMin * 60, maxCommuteSec, cfg.isPureFamily)
        : 0.1;
    const schScore = cfg.priorities.schools
      ? sch
        ? 1.0 - 0.35 * (schSec / schMaxSec)
        : 0.08
      : 0;
    const affScore =
      localMedianPrice !== null
        ? cfg.isPureFamily
          ? Math.max(0.08, Math.min(1.0, 1.25 - 0.72 * (localMedianPrice / query.maxBudgetDkk)))
          : Math.max(0.25, Math.min(1.0, 1.28 - 0.64 * (localMedianPrice / query.maxBudgetDkk)))
        : 0.45;
    const hospScore = cfg.priorities.hospital ? this.hospitalScoreForSec(hospSec) : 0;
    const avScore = cfg.safetyActive
      ? av.km >= query.minAvoidKm
        ? 1.0
        : Math.max(0.02, (av.km / query.minAvoidKm) * 0.4)
      : 0;
    const incScore = w.income > 0 && muni ? scoreIncome(muni.medDisp) : 0.5;

    let raw =
      w.commute * commScore +
      w.school * schScore +
      w.afford * affScore +
      w.green * greenInfo.score +
      w.hosp * hospScore +
      w.avoid * avScore +
      w.income * incScore;
    if (cfg.safetyActive && av.km < query.minAvoidKm) raw *= 0.38;
    if (commuteMin === null) {
      raw = Math.min(raw, 0.42);
    } else if (commuteMin > query.maxCommuteMin) {
      const overRatio = commuteMin / Math.max(1, query.maxCommuteMin);
      raw = Math.min(raw, Math.max(0.28, 0.72 - 0.35 * (overRatio - 1)));
    }

    const score = Math.round(Math.max(0, Math.min(100, raw * 100)));
    const fitLabel = fitLabelForScore(score);

    return {
      lat,
      lon,
      node: u,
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
