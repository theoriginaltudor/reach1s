import type { TrafficProfileId } from "@reach1s/core";
import type {
  HomeSortBy,
  HomeTypeFilter,
  LivabilityPriorities,
  SearchProfileId,
} from "./engine/livability.ts";
import type {
  SchoolRankMetric,
  SchoolTierFilter,
  SchoolTravelMode,
  SchoolTypeFilter,
} from "./engine/schools.ts";
import type { CommuteMode } from "./engine/transit.ts";
import type { HomeFinderMode } from "./map-view.ts";
import { getProfilePreset, type SetupPreferences } from "./setup.ts";

export const APP_STATE_STORAGE_KEY = "reach1s_home_finder_state_v1";
export const LEGACY_SETUP_STORAGE_KEY = "reach1s_home_finder_setup_v1";
export const SAVED_HOUSES_STORAGE_KEY = "reach1s_saved";

export interface PersistedMapCamera {
  lon: number;
  lat: number;
  zoom: number;
}

export interface PersistedSpotState extends SetupPreferences {
  schoolMode: SchoolTravelMode;
  schoolTier: SchoolTierFilter;
  schoolType: SchoolTypeFilter;
  showHouses: boolean;
  showIncome: boolean;
  showAvoid: boolean;
  showSavedOnly: boolean;
}

export interface PersistedSchoolsState {
  travelMode: SchoolTravelMode;
  maxMin: number;
  schoolType: SchoolTypeFilter;
  rankBy: SchoolRankMetric;
  tier: SchoolTierFilter;
  homeLat: number;
  homeLon: number;
}

export interface PersistedAppState {
  version: 1;
  setupCompleted: boolean;
  skipped: boolean;
  appMode: HomeFinderMode;
  spot: PersistedSpotState;
  schools: PersistedSchoolsState;
  mapCamera: PersistedMapCamera | null;
}

const DEFAULT_WORK_LAT = 55.6761;
const DEFAULT_WORK_LON = 12.5683;
const DEFAULT_SCHOOL_HOME_LAT = 55.7015;
const DEFAULT_SCHOOL_HOME_LON = 12.5785;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function isValidCommuteMode(v: unknown): v is CommuteMode {
  return v === "car" || v === "transit" || v === "bike_transit";
}

function isValidTrafficProfile(v: unknown): v is TrafficProfileId {
  return (
    v === "morning-peak" ||
    v === "midday" ||
    v === "evening-peak" ||
    v === "evening" ||
    v === "free-flow"
  );
}

function isValidHomeType(v: unknown): v is HomeTypeFilter {
  return v === "all" || v === "house" || v === "apartment";
}

function isValidSortBy(v: unknown): v is HomeSortBy {
  return v === "fit" || v === "price" || v === "commute";
}

function normalizeProfileId(v: unknown): SearchProfileId {
  if (
    v === "single" ||
    v === "partner" ||
    v === "family" ||
    v === "senior_couple" ||
    v === "senior_solo"
  ) {
    return v;
  }
  return "family";
}

function isValidSchoolTravelMode(v: unknown): v is SchoolTravelMode {
  return v === "walk" || v === "bike";
}

function isValidSchoolType(v: unknown): v is SchoolTypeFilter {
  return v === "all" || v === "public" || v === "private";
}

function isValidSchoolRankMetric(v: unknown): v is SchoolRankMetric {
  return v === "gpa" || v === "ue";
}

function isValidSpotSchoolTier(v: unknown): v is SchoolTierFilter {
  return v === "top10" || v === "top25" || v === "gpa85";
}

function isValidSchoolsTier(v: unknown): v is SchoolTierFilter {
  return v === "top10" || v === "top25" || v === "gpa85" || v === "all";
}

function isValidDenmarkLatLon(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= 54.0 &&
    lat <= 58.2 &&
    lon >= 7.5 &&
    lon <= 15.8
  );
}

function pickFromAllowlist(raw: unknown, allowed: readonly number[], fallback: number): number {
  const num = Number(raw);
  return allowed.includes(num) ? num : fallback;
}

function normalizeSpotState(raw: Record<string, unknown>): PersistedSpotState {
  const profile = normalizeProfileId(raw.profile);
  const base = getProfilePreset(profile);

  const rawLat = Number(raw.workLat);
  const rawLon = Number(raw.workLon);
  const hasValidCoords = isValidDenmarkLatLon(rawLat, rawLon);

  const rawBudget = Number(raw.maxBudgetDkk);
  const maxBudgetDkk = Number.isFinite(rawBudget)
    ? Math.max(1_000_000, Math.min(15_000_000, Math.round(rawBudget / 500_000) * 500_000))
    : base.defaults.maxBudgetDkk;

  const rawPrio = isPlainObject(raw.priorities) ? raw.priorities : {};
  const priorities: LivabilityPriorities = {
    schools: typeof rawPrio.schools === "boolean" ? rawPrio.schools : base.defaults.priorities.schools,
    parks: typeof rawPrio.parks === "boolean" ? rawPrio.parks : base.defaults.priorities.parks,
    hospital:
      typeof rawPrio.hospital === "boolean" ? rawPrio.hospital : base.defaults.priorities.hospital,
    safetyBuffer:
      typeof rawPrio.safetyBuffer === "boolean"
        ? rawPrio.safetyBuffer
        : base.defaults.priorities.safetyBuffer,
  };

  const steinerOnly =
    priorities.schools && typeof raw.steinerOnly === "boolean" ? raw.steinerOnly : false;

  return {
    profile,
    workName:
      typeof raw.workName === "string" && raw.workName.trim()
        ? raw.workName.trim()
        : "Copenhagen Center",
    workLat: hasValidCoords ? rawLat : DEFAULT_WORK_LAT,
    workLon: hasValidCoords ? rawLon : DEFAULT_WORK_LON,
    commuteMode: isValidCommuteMode(raw.commuteMode) ? raw.commuteMode : base.defaults.commuteMode,
    maxCommuteMin: pickFromAllowlist(
      raw.maxCommuteMin,
      [15, 20, 30, 45, 60],
      base.defaults.maxCommuteMin,
    ),
    trafficProfile: isValidTrafficProfile(raw.trafficProfile)
      ? raw.trafficProfile
      : base.defaults.trafficProfile,
    maxBudgetDkk,
    homeType: isValidHomeType(raw.homeType) ? raw.homeType : base.defaults.homeType,
    minRooms: pickFromAllowlist(raw.minRooms, [0, 2, 3, 4], base.defaults.minRooms),
    sortBy: isValidSortBy(raw.sortBy) ? raw.sortBy : base.defaults.sortBy,
    priorities,
    minAvoidKm: pickFromAllowlist(raw.minAvoidKm, [1.5, 2.5, 4], base.defaults.minAvoidKm),
    includePrevention:
      typeof raw.includePrevention === "boolean"
        ? raw.includePrevention
        : base.defaults.includePrevention,
    steinerOnly,
    schoolMode: isValidSchoolTravelMode(raw.schoolMode) ? raw.schoolMode : "bike",
    schoolTier: isValidSpotSchoolTier(raw.schoolTier) ? raw.schoolTier : "top25",
    schoolType: isValidSchoolType(raw.schoolType) ? raw.schoolType : "all",
    showHouses: typeof raw.showHouses === "boolean" ? raw.showHouses : true,
    showIncome: typeof raw.showIncome === "boolean" ? raw.showIncome : false,
    showAvoid: typeof raw.showAvoid === "boolean" ? raw.showAvoid : false,
    showSavedOnly: typeof raw.showSavedOnly === "boolean" ? raw.showSavedOnly : false,
  };
}

function normalizeSchoolsState(raw: Record<string, unknown>): PersistedSchoolsState {
  const rawLat = Number(raw.homeLat);
  const rawLon = Number(raw.homeLon);
  const hasValidCoords = isValidDenmarkLatLon(rawLat, rawLon);

  return {
    travelMode: isValidSchoolTravelMode(raw.travelMode) ? raw.travelMode : "bike",
    maxMin: pickFromAllowlist(raw.maxMin, [5, 10, 15], 10),
    schoolType: isValidSchoolType(raw.schoolType) ? raw.schoolType : "all",
    rankBy: isValidSchoolRankMetric(raw.rankBy) ? raw.rankBy : "gpa",
    tier: isValidSchoolsTier(raw.tier) ? raw.tier : "top10",
    homeLat: hasValidCoords ? rawLat : DEFAULT_SCHOOL_HOME_LAT,
    homeLon: hasValidCoords ? rawLon : DEFAULT_SCHOOL_HOME_LON,
  };
}

function normalizeMapCamera(raw: unknown): PersistedMapCamera | null {
  if (!isPlainObject(raw)) return null;
  const lon = Number(raw.lon);
  const lat = Number(raw.lat);
  const zoom = Number(raw.zoom);
  if (
    !Number.isFinite(lon) ||
    !Number.isFinite(lat) ||
    !Number.isFinite(zoom) ||
    lon < 6.5 ||
    lon > 16.5 ||
    lat < 53.5 ||
    lat > 59.0 ||
    zoom < 4 ||
    zoom > 18
  ) {
    return null;
  }
  return { lon, lat, zoom };
}

function parseJsonObject(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function loadAppState(): PersistedAppState | null {
  try {
    const data = parseJsonObject(localStorage.getItem(APP_STATE_STORAGE_KEY));
    if (data && data.version === 1) {
      const rawSpot = isPlainObject(data.spot) ? data.spot : {};
      const rawSchools = isPlainObject(data.schools) ? data.schools : {};
      const appMode: HomeFinderMode = data.appMode === "schools" ? "schools" : "spot";
      return {
        version: 1,
        setupCompleted: typeof data.setupCompleted === "boolean" ? data.setupCompleted : true,
        skipped: Boolean(data.skipped),
        appMode,
        spot: normalizeSpotState(rawSpot),
        schools: normalizeSchoolsState(rawSchools),
        mapCamera: normalizeMapCamera(data.mapCamera),
      };
    }

    const legacy = parseJsonObject(localStorage.getItem(LEGACY_SETUP_STORAGE_KEY));
    if (legacy && legacy.version === 1) {
      return {
        version: 1,
        setupCompleted: true,
        skipped: Boolean(legacy.skipped),
        appMode: "spot",
        spot: normalizeSpotState(legacy),
        schools: normalizeSchoolsState({}),
        mapCamera: null,
      };
    }

    return null;
  } catch {
    return null;
  }
}

export function saveAppState(state: PersistedAppState): void {
  try {
    localStorage.setItem(APP_STATE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota
  }
}

export function loadSavedHouseIds(): string[] {
  try {
    const raw = localStorage.getItem(SAVED_HOUSES_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === "string" && id.length > 0);
  } catch {
    return [];
  }
}

export function saveSavedHouseIds(ids: Iterable<string>): void {
  try {
    localStorage.setItem(SAVED_HOUSES_STORAGE_KEY, JSON.stringify([...ids]));
  } catch {
    // ignore storage quota
  }
}

export function clearAppStorage(includeSavedHomes = true): void {
  try {
    localStorage.removeItem(APP_STATE_STORAGE_KEY);
    localStorage.removeItem(LEGACY_SETUP_STORAGE_KEY);
    if (includeSavedHomes) {
      localStorage.removeItem(SAVED_HOUSES_STORAGE_KEY);
    }
  } catch {
    // ignore storage restrictions
  }
}
