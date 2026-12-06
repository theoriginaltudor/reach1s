import "./style.css";
import { KM_PER_DEG_LAT, approxDistKm, type TrafficProfileId } from "@reach1s/core";
import type {
  ReachableSchool,
  SchoolFilterOptions,
  SchoolRankMetric,
  SchoolRecord,
  SchoolTierFilter,
  SchoolTravelMode,
  SchoolTypeFilter,
} from "./engine/schools.ts";
import type {
  AvoidAreasDataset,
  HomeSortBy,
  HomeTypeFilter,
  LivabilityPriorities,
  LivabilityQuery,
  NeighborhoodSnapshot,
  ScoredHouse,
  SearchProfileId,
} from "./engine/livability.ts";
import type { CommuteMode, TransitReliabilityTier } from "./engine/transit.ts";
import { HomeFinderMapView, isMobileViewport, type HomeFinderMode } from "./map-view.ts";
import {
  DANISH_WORK_HUBS,
  SetupModalController,
  createDefaultsForProfile,
  formatHubDisplayName,
  getProfilePreset,
  isCustomizedProfile,
  isSeniorProfile,
  resolveWorkHubQuery,
  type SetupPreferences,
} from "./setup.ts";
import {
  clearAppStorage,
  loadAppState,
  loadSavedHouseIds,
  saveAppState,
  saveSavedHouseIds,
  type PersistedAppState,
} from "./storage.ts";
import type { WorkerRequest, WorkerResponse } from "./worker.ts";

const DATA_BASE = (import.meta.env.VITE_DATA_BASE_URL ?? "/data").replace(/\/$/, "");
const DATA_URLS = {
  graphUrl: `${DATA_BASE}/denmark-car.bin`,
  facilitiesUrl: `${DATA_BASE}/denmark-facilities.json`,
  schoolsUrl: `${DATA_BASE}/denmark-schools.json`,
  incomeUrl: `${DATA_BASE}/denmark-income.geojson`,
  avoidUrl: `${DATA_BASE}/denmark-avoid-areas.json`,
  housesUrl: `${DATA_BASE}/denmark-houses.json`,
  greenUrl: `${DATA_BASE}/denmark-green.bin`,
  transitUrl: `${DATA_BASE}/denmark-transit.bin`,
} as const;

const SCHOOL_AREAS = [
  { name: "Østerbro", lat: 55.7015, lon: 12.5785, zoom: 12.4 },
  { name: "Frederiksberg", lat: 55.6794, lon: 12.5346, zoom: 12.6 },
  { name: "Hellerup", lat: 55.736, lon: 12.567, zoom: 12.2 },
  { name: "Lyngby", lat: 55.774, lon: 12.502, zoom: 11.8 },
  { name: "Aarhus", lat: 56.153, lon: 10.205, zoom: 12.0 },
  { name: "Odense", lat: 55.398, lon: 10.388, zoom: 12.0 },
];

const MODE_SUBTITLES: Record<HomeFinderMode, string> = {
  spot: "Family Home Finder · Denmark",
  schools: "Schools Explorer · 1,228 Official Schools",
};

const TRAFFIC_SUMMARY_LABELS: Record<TrafficProfileId, string> = {
  "morning-peak": "08:00 rush",
  midday: "midday",
  "evening-peak": "16:30 rush",
  evening: "evening",
  "free-flow": "no traffic",
};

function nearestDanishPlace(lat: number, lon: number): string {
  let best = "Denmark";
  let bestDist = Infinity;
  for (const [name, la, lo] of DANISH_WORK_HUBS) {
    const d = approxDistKm(lat, lon, la, lo);
    if (d < bestDist) {
      bestDist = d;
      best = name;
    }
  }
  return bestDist < 10 ? best : `Near ${best}`;
}

function fmtDkk(dkk: number): string {
  if (dkk >= 1_000_000) return `${(dkk / 1_000_000).toFixed(2).replace(/\.?0+$/, "")}M`;
  return `${Math.round(dkk / 1000)}k`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === '"' ? "&quot;" : "&#39;",
  );
}

function homeTypeLabel(t: 0 | 1 | 2): string {
  return t === 2 ? "Apartment" : t === 1 ? "Townhouse" : "House";
}

function reliabilityInfo(tier: TransitReliabilityTier): {
  short: string;
  detail: string;
  cls: string;
} | null {
  if (tier === 3) return { short: "Reliable", detail: "Reliable (Metro / S-tog)", cls: "rel-high" };
  if (tier === 2) return { short: "Usually on time", detail: "Usually on time (Bus / Letbane)", cls: "rel-mid" };
  if (tier === 1) return { short: "Delays common", detail: "Delays common (DSB Regional / IC)", cls: "rel-low" };
  return null;
}

function commuteModeWord(mode: CommuteMode): string {
  return mode === "transit" ? "transit" : mode === "bike_transit" ? "bike+train" : "drive";
}

function makeCircleRing(lat: number, lon: number, radiusKm: number, steps = 36): number[][] {
  const cosLat = Math.cos((lat * Math.PI) / 180);
  const dLat = radiusKm / KM_PER_DEG_LAT;
  const dLon = radiusKm / (KM_PER_DEG_LAT * cosLat);
  const pts: number[][] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    pts.push([lon + Math.cos(a) * dLon, lat + Math.sin(a) * dLat]);
  }
  return pts;
}

interface PinGate {
  send(lat: number, lon: number, canSend: boolean): void;
  finish(stillActive: boolean): void;
  reset(): void;
}

function createPinGate(dispatch: (lat: number, lon: number) => void): PinGate {
  let busy = false;
  let queued: { lat: number; lon: number } | null = null;
  return {
    send(lat, lon, canSend) {
      if (!canSend || busy) {
        queued = { lat, lon };
        return;
      }
      busy = true;
      queued = null;
      dispatch(lat, lon);
    },
    finish(stillActive) {
      busy = false;
      if (queued && stillActive) {
        const next = queued;
        queued = null;
        busy = true;
        dispatch(next.lat, next.lon);
      }
    },
    reset() {
      busy = false;
      queued = null;
    },
  };
}

function bindSegmentedControl(
  container: HTMLElement,
  attr: string,
  onSelect: (val: string) => void,
): void {
  container.addEventListener("click", (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>(".seg-btn");
    if (!btn) return;
    const val = btn.dataset[attr];
    if (val === undefined) return;
    container.querySelectorAll<HTMLButtonElement>(".seg-btn").forEach((b) => {
      const active = b === btn;
      b.classList.toggle("active", active);
      b.setAttribute("aria-pressed", String(active));
    });
    onSelect(val);
  });
}

function syncSegGroup(container: HTMLElement, attr: string, value: string | number): void {
  const target = String(value);
  container.querySelectorAll<HTMLButtonElement>(".seg-btn").forEach((b) => {
    const active = b.dataset[attr] === target;
    b.classList.toggle("active", active);
    b.setAttribute("aria-pressed", String(active));
  });
}

const loadingToastEl = document.getElementById("loading-toast")!;
const statusText = document.getElementById("status-text")!;
const spinner = document.getElementById("spinner")!;
const hudEl = document.getElementById("hud")!;
const hudSubtitleEl = document.getElementById("hud-subtitle")!;
const sheetToggleBtn = document.getElementById("sheet-toggle")!;
const sheetSummaryEl = document.getElementById("sheet-summary")!;
const sheetChevronEl = document.getElementById("sheet-chevron")!;
const mobileBrandEl = document.getElementById("mobile-brand")!;
const mobileLatencyEl = document.getElementById("mobile-latency")!;
const mobileLegendEl = document.getElementById("mobile-legend")!;
const hudBrandTriggerEl = document.getElementById("hud-brand-trigger")!;
const mapLegendPillEl = document.getElementById("map-legend-pill")!;
const legendLowLabelEl = document.getElementById("legend-low-label")!;
const legendHighLabelEl = document.getElementById("legend-high-label")!;
const probePill = document.getElementById("probe-pill")!;
const probeText = document.getElementById("probe-text")!;

const toolsMenuBtn = document.getElementById("tools-menu-btn")!;
const toolsDropdownEl = document.getElementById("tools-dropdown")!;
const toolsSpotSubEl = document.getElementById("tools-spot-sub")!;

const panelSpotEl = document.getElementById("panel-spot")!;
const panelSchoolsEl = document.getElementById("panel-schools")!;

const spotProfileBadgeEl = document.getElementById("spot-profile-badge")!;
const spotOpenSetupBtn = document.getElementById("spot-open-setup-btn")!;
const workSearchLabelEl = document.getElementById("work-search-label")!;
const workDotIconEl = document.getElementById("work-dot-icon")!;
const workSearchInput = document.getElementById("work-search-input") as HTMLInputElement;
const workSuggestionsEl = document.getElementById("work-suggestions")!;
const spotCommuteModeGroupEl = document.getElementById("spot-commute-mode-group")!;
const spotBudgetSlider = document.getElementById("spot-budget-slider") as HTMLInputElement;
const spotBudgetValEl = document.getElementById("spot-budget-val")!;
const spotHomeTypeGroupEl = document.getElementById("spot-hometype-group")!;
const spotSteinerWrapEl = document.getElementById("spot-steiner-wrap")!;
const spotFiltersToggleBtn = document.getElementById("spot-filters-toggle")!;
const spotFiltersCaretEl = document.getElementById("spot-filters-caret")!;
const spotActiveSummaryEl = document.getElementById("spot-active-summary")!;
const spotFiltersDrawerEl = document.getElementById("spot-filters-drawer")!;
const spotPrioSchools = document.getElementById("spot-prio-schools") as HTMLInputElement;
const spotPrioParks = document.getElementById("spot-prio-parks") as HTMLInputElement;
const spotPrioHospital = document.getElementById("spot-prio-hospital") as HTMLInputElement;
const spotPrioSafety = document.getElementById("spot-prio-safety") as HTMLInputElement;
const spotCommuteLabelEl = document.getElementById("spot-commute-label")!;
const spotCommuteGroupEl = document.getElementById("spot-commute-group")!;
const spotTrafficFieldEl = document.getElementById("spot-traffic-field")!;
const spotTrafficLabelEl = document.getElementById("spot-traffic-label")!;
const spotTrafficGroupEl = document.getElementById("spot-traffic-group")!;
const spotRoomsGroupEl = document.getElementById("spot-rooms-group")!;
const spotSchModeFieldEl = document.getElementById("spot-schmode-field")!;
const spotSchModeGroupEl = document.getElementById("spot-schmode-group")!;
const spotTierFieldEl = document.getElementById("spot-tier-field")!;
const spotTierGroupEl = document.getElementById("spot-tier-group")!;
const spotSchTypeFieldEl = document.getElementById("spot-schtype-field")!;
const spotSchTypeGroupEl = document.getElementById("spot-schtype-group")!;
const spotSteinerToggle = document.getElementById("spot-steiner-toggle") as HTMLInputElement;
const spotAvoidFieldEl = document.getElementById("spot-avoid-field")!;
const spotAvoidGroupEl = document.getElementById("spot-avoid-group")!;
const spotTogglePrev = document.getElementById("spot-toggle-prev") as HTMLInputElement;
const spotToggleHouses = document.getElementById("spot-toggle-houses") as HTMLInputElement;
const spotToggleIncome = document.getElementById("spot-toggle-income") as HTMLInputElement;
const spotToggleAvoid = document.getElementById("spot-toggle-avoid") as HTMLInputElement;
const spotHousesTitleEl = document.getElementById("spot-houses-title")!;
const spotSavedBtn = document.getElementById("spot-saved-btn")!;
const spotSortSelect = document.getElementById("spot-sort-select") as HTMLSelectElement;
const spotSortFitOption = document.getElementById("spot-sort-fit-option") as HTMLOptionElement;
const spotSortCommuteOption = document.getElementById("spot-sort-commute-option") as HTMLOptionElement;
const spotHousesListEl = document.getElementById("spot-houses-list")!;
const spotTapTipEl = document.getElementById("spot-tap-tip")!;

const schoolModeGroupEl = document.getElementById("school-mode-group")!;
const schoolTimeGroupEl = document.getElementById("school-time-group")!;
const schoolTypeGroupEl = document.getElementById("school-type-group")!;
const schoolRankGroupEl = document.getElementById("school-rank-group")!;
const schoolTierGroupEl = document.getElementById("school-tier-group")!;
const schoolZoneSummaryEl = document.getElementById("school-zone-summary")!;
const schoolHomeTitleEl = document.getElementById("school-home-title")!;
const schoolHomeBadgeEl = document.getElementById("school-home-badge")!;
const schoolListEl = document.getElementById("school-list")!;
const schoolCityButtonsEl = document.getElementById("school-city-buttons")!;

const resetOverlayEl = document.getElementById("reset-overlay")!;
const resetSavedWrapEl = document.getElementById("reset-saved-wrap")!;
const resetIncludeSaved = document.getElementById("reset-include-saved") as HTMLInputElement;
const resetSavedLabelEl = document.getElementById("reset-saved-label")!;
const resetCancelBtn = document.getElementById("reset-cancel-btn") as HTMLButtonElement;
const resetConfirmBtn = document.getElementById("reset-confirm-btn") as HTMLButtonElement;

function setMobileSheetExpanded(expanded: boolean): void {
  hudEl.classList.toggle("expanded", expanded);
  sheetToggleBtn.setAttribute("aria-expanded", String(expanded));
  sheetChevronEl.textContent = expanded ? "Map ▾" : "Browse ▴";
}

sheetToggleBtn.addEventListener("click", () => {
  setMobileSheetExpanded(!hudEl.classList.contains("expanded"));
});

const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
function postWorker(msg: WorkerRequest): void {
  worker.postMessage(msg);
}

let appMode: HomeFinderMode = "spot";
let workerReady = false;
let schoolsReady = false;
let livabilityReady = false;
let requestSeq = 0;

let schoolTravelMode: SchoolTravelMode = "bike";
let schoolMaxMin = 10;
const schoolFilter: SchoolFilterOptions = {
  schoolType: "all",
  rankBy: "gpa",
  tier: "top10",
};
let currentSchoolHome = { lat: SCHOOL_AREAS[0].lat, lon: SCHOOL_AREAS[0].lon };

const initialDefaults = createDefaultsForProfile("family");
let activeProfile: SearchProfileId = initialDefaults.profile;
let workPlaceName = initialDefaults.workName;
let trafficProfile: TrafficProfileId = initialDefaults.trafficProfile;

const spotQuery: LivabilityQuery = {
  workLat: initialDefaults.workLat,
  workLon: initialDefaults.workLon,
  profile: initialDefaults.profile,
  priorities: { ...initialDefaults.priorities },
  commuteMode: initialDefaults.commuteMode,
  maxCommuteMin: initialDefaults.maxCommuteMin,
  maxBudgetDkk: initialDefaults.maxBudgetDkk,
  homeType: initialDefaults.homeType,
  minRooms: initialDefaults.minRooms,
  sortBy: initialDefaults.sortBy,
  schoolMode: "bike",
  schoolMaxMin: 10,
  schoolType: "all",
  schoolTier: "top25",
  steinerOnly: initialDefaults.steinerOnly,
  minAvoidKm: initialDefaults.minAvoidKm,
  includePrevention: initialDefaults.includePrevention,
};

function activePriorities(): LivabilityPriorities {
  return spotQuery.priorities ?? { schools: true, parks: true, hospital: true, safetyBuffer: true };
}

function currentPreferences(): SetupPreferences {
  return {
    profile: activeProfile,
    workName: workPlaceName,
    workLat: spotQuery.workLat,
    workLon: spotQuery.workLon,
    commuteMode: spotQuery.commuteMode ?? "car",
    maxCommuteMin: spotQuery.maxCommuteMin,
    trafficProfile,
    maxBudgetDkk: spotQuery.maxBudgetDkk,
    homeType: spotQuery.homeType,
    minRooms: spotQuery.minRooms,
    sortBy: spotQuery.sortBy,
    priorities: { ...activePriorities() },
    minAvoidKm: spotQuery.minAvoidKm,
    includePrevention: spotQuery.includePrevention,
    steinerOnly: Boolean(spotQuery.steinerOnly),
  };
}

function applyPreferences(prefs: SetupPreferences): void {
  activeProfile = prefs.profile;
  workPlaceName = prefs.workName;
  trafficProfile = prefs.trafficProfile;
  spotQuery.profile = prefs.profile;
  spotQuery.workLat = prefs.workLat;
  spotQuery.workLon = prefs.workLon;
  spotQuery.priorities = { ...prefs.priorities };
  spotQuery.commuteMode = prefs.commuteMode;
  spotQuery.maxCommuteMin = prefs.maxCommuteMin;
  spotQuery.maxBudgetDkk = prefs.maxBudgetDkk;
  spotQuery.homeType = prefs.homeType;
  spotQuery.minRooms = prefs.minRooms;
  spotQuery.sortBy = prefs.sortBy;
  spotQuery.steinerOnly = prefs.priorities.schools ? prefs.steinerOnly : false;
  spotQuery.minAvoidKm = prefs.minAvoidKm;
  spotQuery.includePrevention = prefs.includePrevention;
}

const urlParams = new URLSearchParams(window.location.search);
if (urlParams.get("reset") === "1") {
  clearAppStorage(true);
  urlParams.delete("reset");
  urlParams.delete("setup");
  const cleanSearch = urlParams.toString();
  const nextUrl = `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ""}${window.location.hash}`;
  window.history.replaceState(null, "", nextUrl);
}

function stripSetupQueryParam(): void {
  const params = new URLSearchParams(window.location.search);
  if (!params.has("setup") && !params.has("reset")) return;
  params.delete("setup");
  params.delete("reset");
  const cleanSearch = params.toString();
  const nextUrl = `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ""}${window.location.hash}`;
  window.history.replaceState(null, "", nextUrl);
}

const savedHouseIds = new Set<string>(loadSavedHouseIds());
const savedState = loadAppState();
if (savedState) {
  appMode = savedState.appMode;
  applyPreferences(savedState.spot);
  spotQuery.schoolMode = savedState.spot.schoolMode;
  spotQuery.schoolTier = savedState.spot.schoolTier;
  spotQuery.schoolType = savedState.spot.schoolType;
  schoolTravelMode = savedState.schools.travelMode;
  schoolMaxMin = savedState.schools.maxMin;
  schoolFilter.schoolType = savedState.schools.schoolType;
  schoolFilter.rankBy = savedState.schools.rankBy;
  schoolFilter.tier = savedState.schools.tier;
  currentSchoolHome = { lat: savedState.schools.homeLat, lon: savedState.schools.homeLon };
}

let setupCompleted = Boolean(savedState?.setupCompleted);
let setupSkipped = Boolean(savedState?.skipped);
let isResettingStorage = false;
const forceSetup = urlParams.get("setup") === "1";
const isFirstRunVisitor = !setupCompleted;
const shouldOpenFirstRunSetup = !setupCompleted || forceSetup;
let initialSpotDispatched = false;
let latestSchoolZonesReqId = 0;
let latestSchoolHomeReqId = 0;

let spotShowHouses = savedState ? savedState.spot.showHouses : true;
let spotShowIncome = savedState ? savedState.spot.showIncome : false;
let spotShowAvoid = savedState ? savedState.spot.showAvoid : false;
let lastSpotHouses: ScoredHouse[] = [];
const spotHousesById = new Map<string, ScoredHouse>();
let lastSpotTotal = 0;
let lastSpotDream = 0;
let lastSpotRelaxedNote: string | null = null;
let showSavedOnly = Boolean(savedState?.spot.showSavedOnly && savedHouseIds.size > 0);
let spotVisibleLimit = 35;
let cachedAvoidDataset: AvoidAreasDataset | null = null;

function persistSaved(): void {
  if (isResettingStorage) return;
  saveSavedHouseIds(savedHouseIds);
}

let persistDebounceTimer: number | null = null;
let hasPendingDebouncedPersist = false;

function buildPersistedState(): PersistedAppState {
  return {
    version: 1,
    setupCompleted,
    skipped: setupSkipped,
    appMode,
    spot: {
      ...currentPreferences(),
      schoolMode: spotQuery.schoolMode,
      schoolTier: spotQuery.schoolTier,
      schoolType: spotQuery.schoolType,
      showHouses: spotShowHouses,
      showIncome: spotShowIncome,
      showAvoid: spotShowAvoid,
      showSavedOnly,
    },
    schools: {
      travelMode: schoolTravelMode,
      maxMin: schoolMaxMin,
      schoolType: schoolFilter.schoolType,
      rankBy: schoolFilter.rankBy,
      tier: schoolFilter.tier,
      homeLat: currentSchoolHome.lat,
      homeLon: currentSchoolHome.lon,
    },
    mapCamera: mapView.isLoaded() ? mapView.getCamera() : (savedState?.mapCamera ?? null),
  };
}

function cancelPendingPersist(): void {
  if (persistDebounceTimer !== null) {
    window.clearTimeout(persistDebounceTimer);
    persistDebounceTimer = null;
  }
  hasPendingDebouncedPersist = false;
}

function persistAppState(options?: { markSetupDone?: boolean; skipped?: boolean }): void {
  if (isResettingStorage) return;
  cancelPendingPersist();
  if (options?.markSetupDone !== false) {
    setupCompleted = true;
    setupSkipped = options?.skipped !== undefined ? options.skipped : false;
  }
  saveAppState(buildPersistedState());
}

function schedulePersistAppState(delayMs = 200, markSetupDone = true): void {
  if (isResettingStorage) return;
  if (markSetupDone) {
    setupCompleted = true;
    setupSkipped = false;
  }
  hasPendingDebouncedPersist = true;
  if (persistDebounceTimer !== null) {
    window.clearTimeout(persistDebounceTimer);
  }
  persistDebounceTimer = window.setTimeout(() => {
    persistDebounceTimer = null;
    hasPendingDebouncedPersist = false;
    if (isResettingStorage) return;
    saveAppState(buildPersistedState());
  }, delayMs);
}

function flushPendingPersist(): void {
  if (isResettingStorage) return;
  if (hasPendingDebouncedPersist) {
    cancelPendingPersist();
    saveAppState(buildPersistedState());
  } else if (setupCompleted && mapView.isLoaded()) {
    saveAppState(buildPersistedState());
  }
}

window.addEventListener("pagehide", flushPendingPersist);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    flushPendingPersist();
  }
});

function syncCustomizeSummary(): void {
  const mode = spotQuery.commuteMode ?? "car";
  const isTransit = mode !== "car";
  const prios = activePriorities();
  const senior = isSeniorProfile(activeProfile);
  const isSteiner = Boolean(spotQuery.steinerOnly);

  spotTrafficFieldEl.hidden = isTransit;
  spotSteinerWrapEl.hidden = !prios.schools;
  spotSchModeFieldEl.hidden = !prios.schools;
  spotTierFieldEl.hidden = !prios.schools || isSteiner;
  spotSchTypeFieldEl.hidden = !prios.schools || isSteiner;
  spotAvoidFieldEl.hidden = !prios.safetyBuffer;

  const targetNoun = senior ? "area" : "work";
  spotCommuteLabelEl.textContent =
    mode === "transit"
      ? `Max transit to ${targetNoun}`
      : mode === "bike_transit"
        ? `Max bike + train to ${targetNoun}`
        : `Max drive to ${targetNoun}`;

  const roomLbl = spotQuery.minRooms > 0 ? `${spotQuery.minRooms}+ rooms` : "any size";
  const modeOrTraffic = isTransit
    ? commuteModeWord(mode)
    : TRAFFIC_SUMMARY_LABELS[trafficProfile];

  const extraParts: string[] = [];
  if (prios.schools) {
    extraParts.push(
      isSteiner
        ? `Rudolf Steiner (${spotQuery.schoolMode === "walk" ? "10m walk" : "10m bike"})`
        : spotQuery.schoolMode === "walk"
          ? "Walk 10m school"
          : "Bike 10m school",
    );
  } else {
    if (prios.hospital) extraParts.push("ER");
    if (prios.parks) extraParts.push("Parks");
    if (prios.safetyBuffer && !prios.hospital && !prios.parks) extraParts.push("Safe area");
    if (!prios.hospital && !prios.parks && !prios.safetyBuffer) extraParts.push("Budget");
  }
  spotActiveSummaryEl.textContent = [`${spotQuery.maxCommuteMin}m ${modeOrTraffic}`, ...extraParts, roomLbl]
    .filter(Boolean)
    .join(" · ");
}

function syncUiFromState(): void {
  const prios = activePriorities();
  const senior = isSeniorProfile(activeProfile);
  const customized = isCustomizedProfile(activeProfile, prios);
  const isEffectiveFamily = activeProfile === "family" && prios.schools;
  const preset = getProfilePreset(activeProfile);
  const subtitle =
    activeProfile === "family" && !prios.schools
      ? "Home Finder · Denmark"
      : preset.hudSubtitle;
  MODE_SUBTITLES.spot = subtitle;
  hudSubtitleEl.textContent = MODE_SUBTITLES[appMode];
  panelSpotEl.hidden = appMode !== "spot";
  panelSchoolsEl.hidden = appMode !== "schools";
  toolsDropdownEl.querySelectorAll<HTMLButtonElement>(".tools-item[data-mode]").forEach((el) => {
    el.classList.toggle("active", el.dataset.mode === appMode);
  });

  toolsSpotSubEl.textContent = isEffectiveFamily
    ? "Commute, schools, parks, ER & homes"
    : senior
      ? "Area travel, budget, ER & parks"
      : "Commute, budget & priorities";

  spotProfileBadgeEl.textContent = customized
    ? `${activeProfile === "single" ? "Single" : preset.shortBadge} · custom`
    : preset.shortBadge;

  workSearchLabelEl.textContent = senior ? "Preferred area or near family" : "Where do you work?";
  workSearchInput.placeholder = senior
    ? "Search town or drag purple A pin…"
    : "Search city or drag purple W pin…";
  workDotIconEl.textContent = senior ? "A" : "W";
  workDotIconEl.classList.toggle("area-pin", senior);
  mapView.setSpotPinMode(senior ? "area" : "work");
  workSearchInput.value = formatHubDisplayName(workPlaceName, senior);

  spotCommuteModeGroupEl.setAttribute("aria-label", senior ? "Travel mode" : "Commute mode");
  spotTrafficLabelEl.textContent = senior ? "Road traffic" : "Commute traffic";

  spotSortFitOption.textContent = isEffectiveFamily ? "Best family fit" : "Best fit";
  spotSortCommuteOption.textContent = senior ? "Closest to area" : "Fastest to work";
  spotSortSelect.value = spotQuery.sortBy;

  spotTapTipEl.innerHTML = senior
    ? "Tap anywhere on the map to inspect a neighborhood, or drag the purple <strong>A</strong> pin to move your preferred area."
    : "Tap anywhere on the map to inspect a neighborhood, or drag the purple <strong>W</strong> pin to move work.";

  legendLowLabelEl.textContent = prios.safetyBuffer ? "Avoid / Over budget" : "Slow / Over budget";
  legendHighLabelEl.textContent = isEffectiveFamily
    ? "Great for families"
    : activeProfile === "single" && !customized
      ? "Fast & in budget"
      : "Great fit";

  syncSegGroup(spotCommuteModeGroupEl, "cmode", spotQuery.commuteMode ?? "car");
  syncSegGroup(spotHomeTypeGroupEl, "htype", spotQuery.homeType);
  syncSegGroup(spotCommuteGroupEl, "cmin", spotQuery.maxCommuteMin);
  syncSegGroup(spotTrafficGroupEl, "tprof", trafficProfile);
  syncSegGroup(spotRoomsGroupEl, "rooms", spotQuery.minRooms);
  syncSegGroup(spotSchModeGroupEl, "smode", spotQuery.schoolMode);
  syncSegGroup(spotTierGroupEl, "stier", spotQuery.schoolTier);
  syncSegGroup(spotSchTypeGroupEl, "stype", spotQuery.schoolType);
  syncSegGroup(spotAvoidGroupEl, "akm", spotQuery.minAvoidKm);

  syncSegGroup(schoolModeGroupEl, "mode", schoolTravelMode);
  syncSegGroup(schoolTimeGroupEl, "min", schoolMaxMin);
  syncSegGroup(schoolTypeGroupEl, "stype", schoolFilter.schoolType);
  syncSegGroup(schoolRankGroupEl, "rank", schoolFilter.rankBy);
  syncSegGroup(schoolTierGroupEl, "tier", schoolFilter.tier);

  const budgetM = spotQuery.maxBudgetDkk / 1_000_000;
  spotBudgetSlider.value = budgetM.toFixed(1);
  spotBudgetValEl.textContent = `${budgetM.toFixed(1)}M DKK`;

  spotSteinerToggle.checked = Boolean(spotQuery.steinerOnly);
  spotTogglePrev.checked = spotQuery.includePrevention;
  spotToggleHouses.checked = spotShowHouses;
  spotToggleIncome.checked = spotShowIncome;
  spotToggleAvoid.checked = spotShowAvoid;
  spotPrioSchools.checked = prios.schools;
  spotPrioParks.checked = prios.parks;
  spotPrioHospital.checked = prios.hospital;
  spotPrioSafety.checked = prios.safetyBuffer;

  syncSavedButton();
  syncSchoolCityHighlight();
  syncCustomizeSummary();
  refreshAvoidLayers();
  syncMapModeVisibility();
}

function syncSchoolCityHighlight(): void {
  const buttons = [...schoolCityButtonsEl.querySelectorAll<HTMLButtonElement>(".preset-btn")];
  buttons.forEach((btn, idx) => {
    const area = SCHOOL_AREAS[idx];
    const active = Boolean(
      area && approxDistKm(currentSchoolHome.lat, currentSchoolHome.lon, area.lat, area.lon) < 0.25,
    );
    btn.classList.toggle("active", active);
  });
}

const schoolHomeGate = createPinGate((lat, lon) => {
  const reqId = ++requestSeq;
  latestSchoolHomeReqId = reqId;
  postWorker({
    type: "schools-home",
    requestId: reqId,
    lat,
    lon,
    travelMode: schoolTravelMode,
    maxTimeSec: schoolMaxMin * 60,
    filter: { ...schoolFilter },
  });
});

const spotGate = createPinGate((lat, lon) => {
  initialSpotDispatched = true;
  postWorker({
    type: "livability-spread",
    requestId: ++requestSeq,
    query: { ...spotQuery, workLat: lat, workLon: lon, savedIds: [...savedHouseIds] },
    trafficProfileId: trafficProfile,
  });
});

let schoolMoveDebounce: number | null = null;

const mapView = new HomeFinderMapView(
  "map",
  {
    spot: { lat: spotQuery.workLat, lon: spotQuery.workLon },
    schools: currentSchoolHome,
  },
  {
    onMapClick(lat, lon, hitInteractiveDot) {
      toolsDropdownEl.hidden = true;
      toolsMenuBtn.setAttribute("aria-expanded", "false");
      workSuggestionsEl.hidden = true;

      if (appMode === "spot") {
        if (hitInteractiveDot || !workerReady || !livabilityReady) return;
        postWorker({
          type: "livability-inspect",
          lat,
          lon,
          query: { ...spotQuery, savedIds: [...savedHouseIds] },
          trafficProfileId: trafficProfile,
        });
      } else {
        if (hitInteractiveDot) return;
        requestSchoolHome(lat, lon, true);
        syncSchoolCityHighlight();
        persistAppState();
      }
    },
    onMapMoveEnd() {
      if (setupCompleted && mapView.isLoaded()) {
        schedulePersistAppState(250, false);
      }
      if (appMode !== "schools" || !workerReady || !schoolsReady) return;
      if (schoolMoveDebounce !== null) window.clearTimeout(schoolMoveDebounce);
      schoolMoveDebounce = window.setTimeout(() => {
        schoolMoveDebounce = null;
        requestSchoolZones();
      }, 120);
    },
    onMarkerDrag(mode, lat, lon, ended) {
      if (appMode !== mode) return;
      if (mode === "spot") {
        if (ended) {
          workPlaceName = nearestDanishPlace(lat, lon);
          workSearchInput.value = formatHubDisplayName(workPlaceName, isSeniorProfile(activeProfile));
        }
        requestSpotSpread(lat, lon, false);
        if (ended) persistAppState();
      } else {
        requestSchoolHome(lat, lon, false);
        if (ended) {
          syncSchoolCityHighlight();
          persistAppState();
        }
      }
    },
    onSchoolDotClick(school) {
      if (appMode === "schools") showSchoolPopup(school);
    },
    onHouseDotClick(houseId) {
      if (appMode !== "spot") return;
      const item = spotHousesById.get(houseId);
      if (item) showHousePopup(item);
    },
    onAvoidDotClick(area) {
      if (appMode !== "spot") return;
      const catLbl =
        area.cat === "parallelsamfund"
          ? "Official parallel society area (Dec 2025)"
          : area.cat === "udsat"
            ? "Official vulnerable residential area (Dec 2025)"
            : "Official prevention area (Dec 2025)";
      const bufRow = activePriorities().safetyBuffer
        ? `Your buffer: ${spotQuery.minAvoidKm.toFixed(1)} km`
        : "Watch-list buffer is off (enable in Filters & Map)";
      mapView.showPopup(
        area.lon,
        area.lat,
        `<div class="sp-title">${escapeHtml(area.n)}</div>
         <div class="sp-sub">${escapeHtml(area.k)} · ${catLbl}</div>
         <div class="sp-rows"><span>${bufRow}</span></div>`,
        10,
      );
    },
    onIncomeHover(props) {
      if (appMode !== "spot") return;
      if (!props || !spotShowIncome) {
        probePill.hidden = true;
        return;
      }
      probePill.hidden = false;
      const medK = Math.round(props.medDisp / 1000);
      const wageK = Math.round(props.avgWage / 1000);
      probeText.textContent = `${props.name}: Typical household income ${medK}k DKK/yr · Avg salary ${wageK}k`;
    },
  },
  {
    mode: appMode,
    camera: savedState?.mapCamera ?? null,
  },
);

function syncMapModeVisibility(): void {
  mapLegendPillEl.hidden = appMode !== "spot";
  mapView.syncMode(appMode, {
    showHouses: spotShowHouses,
    showIncome: spotShowIncome,
    showAvoid: spotShowAvoid,
  });

  if (appMode === "spot") {
    const lowWord = activePriorities().safetyBuffer ? "Avoid" : "Slow";
    mobileLegendEl.innerHTML =
      `<span><i class="swatch" style="background:#ef4444"></i>${lowWord}</span><span><i class="swatch" style="background:#10b981"></i>Ideal</span>`;
  } else {
    mobileLegendEl.innerHTML =
      '<span><i class="swatch" style="background:#facc15"></i>Top</span><span><i class="swatch" style="background:#06b6d4"></i>Home</span>';
  }
}

function refreshAvoidLayers(): void {
  if (!cachedAvoidDataset) return;
  const filtered = spotQuery.includePrevention
    ? cachedAvoidDataset.areas
    : cachedAvoidDataset.areas.filter((a) => a.cat === "parallelsamfund" || a.cat === "udsat");

  mapView.setGeoJson("spot-avoid-rings", {
    type: "FeatureCollection",
    features: filtered.map((a) => ({
      type: "Feature",
      properties: { n: a.n, k: a.k, cat: a.cat },
      geometry: { type: "Polygon", coordinates: [makeCircleRing(a.lat, a.lon, spotQuery.minAvoidKm)] },
    })),
  });
  mapView.setGeoJson("spot-avoid-pts", {
    type: "FeatureCollection",
    features: filtered.map((a) => ({
      type: "Feature",
      properties: { n: a.n, k: a.k, cat: a.cat },
      geometry: { type: "Point", coordinates: [a.lon, a.lat] },
    })),
  });
}

function formatDetailRows(info: {
  schoolName: string | null;
  schoolType: 0 | 1 | null;
  schoolGpa: number | null;
  schoolIsSteiner?: boolean;
  schoolTravelMin: number | null;
  hospitalName: string | null;
  hospitalMin: number | null;
  playgroundWalkMin: number | null;
  parkWalkMin: number | null;
  nearestAvoidKm: number;
  nearestAvoidName: string;
}): { school: string; er: string; green: string; watch: string } {
  const prios = activePriorities();
  const schModeLbl = spotQuery.schoolMode === "walk" ? "walk" : "bike";
  const schKindTag = info.schoolIsSteiner
    ? "Rudolf Steiner"
    : info.schoolType === 0
      ? "Public"
      : info.schoolType === 1
        ? "Private"
        : "";
  const school = !prios.schools
    ? ""
    : info.schoolName
      ? info.schoolIsSteiner
        ? `<strong>School:</strong> ${escapeHtml(info.schoolName)} (Rudolf Steiner) · ${Math.round(info.schoolTravelMin ?? 0)} min ${schModeLbl}`
        : `<strong>School:</strong> ${escapeHtml(info.schoolName)}${schKindTag ? ` (${schKindTag})` : ""} · GPA ${info.schoolGpa?.toFixed(1)}, ${Math.round(info.schoolTravelMin ?? 0)} min ${schModeLbl}`
      : spotQuery.steinerOnly
        ? `<strong>School:</strong> No Rudolf Steiner school within 10 min ${schModeLbl}`
        : `<strong>School:</strong> No top-ranked school within 10 min ${schModeLbl}`;
  const er = !prios.hospital
    ? ""
    : info.hospitalName
      ? `<strong>Nearest ER:</strong> ${escapeHtml(info.hospitalName)} (${Math.round(info.hospitalMin ?? 0)} min drive)`
      : `<strong>Nearest ER:</strong> 30+ min drive`;
  const greenParts: string[] = [];
  if (prios.schools && info.playgroundWalkMin !== null) greenParts.push(`Playground ${info.playgroundWalkMin} min walk`);
  if (prios.parks && info.parkWalkMin !== null) greenParts.push(`Park/green ${info.parkWalkMin} min walk`);
  const greenLabel = prios.schools ? "Parks &amp; Play" : "Parks &amp; Green";
  const green = greenParts.length > 0 ? `<strong>${greenLabel}:</strong> ${greenParts.join(" · ")}` : "";
  const watch = !prios.safetyBuffer
    ? ""
    : info.nearestAvoidKm < spotQuery.minAvoidKm
      ? `<strong class="warn-txt">Watch-list buffer:</strong> Inside buffer (${info.nearestAvoidKm.toFixed(1)} km from ${escapeHtml(info.nearestAvoidName)})`
      : `<strong>Watch-list distance:</strong> ${info.nearestAvoidKm.toFixed(1)} km clear`;
  return { school, er, green, watch };
}

function showHousePopup(item: ScoredHouse): void {
  const h = item.house;
  const prios = activePriorities();
  const senior = isSeniorProfile(activeProfile);
  const rows = formatDetailRows({
    schoolName: item.bestSchoolName,
    schoolType: item.bestSchoolType,
    schoolGpa: item.bestSchoolGpa,
    schoolIsSteiner: item.bestSchoolIsSteiner,
    schoolTravelMin: item.schoolTravelMin,
    hospitalName: item.hospitalName,
    hospitalMin: item.hospitalMin,
    playgroundWalkMin: item.playgroundWalkMin,
    parkWalkMin: item.parkWalkMin,
    nearestAvoidKm: item.nearestAvoidKm,
    nearestAvoidName: item.nearestAvoidName,
  });
  const incRow =
    prios.safetyBuffer && item.muniMedDisp
      ? `<strong>Area Income:</strong> ${Math.round(item.muniMedDisp / 1000)}k DKK/yr typical${item.muniAvgWage ? ` (avg salary ${Math.round(item.muniAvgWage / 1000)}k)` : ""}`
      : "";
  const boligUrl = `https://www.boligsiden.dk/adresse/${encodeURIComponent(h.id)}`;
  const fitCls = item.score >= 75 ? "pos" : item.score >= 58 ? "gold" : "";
  const isSaved = savedHouseIds.has(h.id);
  const rel = item.commuteMode !== "car" ? reliabilityInfo(item.commuteRelTier) : null;
  const transitPrefix = senior ? "Area travel:" : "Commute:";
  const transitRow = rel
    ? `<strong>${transitPrefix}</strong> Weekday AM + PM avg (${commuteModeWord(item.commuteMode)}) <span class="rel-tag ${rel.cls}">${rel.detail}</span>`
    : "";
  const isEffectiveFamily = activeProfile === "family" && prios.schools;
  const fitLbl = isEffectiveFamily ? "Family Fit" : "Match";
  const commLbl = senior ? "To Area" : "To Work";
  const pmK = Math.round((h.pm || h.p / Math.max(1, h.m2)) / 1000);
  const stat3Lbl = prios.hospital ? "To ER" : "Price / m²";
  const stat3Val = prios.hospital
    ? item.hospitalMin !== null
      ? `${Math.round(item.hospitalMin)} min`
      : "30+m"
    : `${pmK}k`;

  const container = document.createElement("div");
  container.innerHTML = `
    <div class="sp-title">${fmtDkk(h.p)} DKK · ${homeTypeLabel(h.t)}</div>
    <div class="sp-sub">${escapeHtml(h.a)}${h.k ? ` (${escapeHtml(h.k)})` : ""}<br>${h.m2} m² · ${h.r} ${h.r === 1 ? "room" : "rooms"}${h.lot ? ` · ${h.lot} m² garden/lot` : ""}${h.y ? ` · Built ${h.y}` : ""}${h.e ? ` · Energy ${escapeHtml(h.e)}` : ""}</div>
    <div class="sp-grid">
      <div class="sp-stat"><span class="sp-stat-lbl">${fitLbl}</span><span class="sp-stat-val ${fitCls}">${item.fitLabel}</span></div>
      <div class="sp-stat"><span class="sp-stat-lbl">${commLbl}</span><span class="sp-stat-val">${Math.round(item.commuteMin)} min</span></div>
      <div class="sp-stat"><span class="sp-stat-lbl">${stat3Lbl}</span><span class="sp-stat-val">${stat3Val}</span></div>
    </div>
    <div class="sp-rows">
      ${transitRow ? `<span>${transitRow}</span>` : ""}
      ${rows.school ? `<span>${rows.school}</span>` : ""}
      ${rows.er ? `<span>${rows.er}</span>` : ""}
      ${rows.green ? `<span>${rows.green}</span>` : ""}
      ${rows.watch ? `<span>${rows.watch}</span>` : ""}
      ${incRow ? `<span>${incRow}</span>` : ""}
    </div>
    <div class="sp-actions">
      <a class="sp-link" href="${boligUrl}" target="_blank" rel="noopener noreferrer">View on Boligsiden ↗</a>
      <button type="button" class="sp-action-btn ${isSaved ? "saved" : ""}" id="popup-save-btn" data-house-id="${escapeHtml(h.id)}" aria-pressed="${isSaved}" aria-label="${isSaved ? "Remove saved home" : "Save home"}">${isSaved ? "♥ Saved" : "♡ Save"}</button>
    </div>
  `;

  const saveBtn = container.querySelector<HTMLButtonElement>("#popup-save-btn");
  saveBtn?.addEventListener("click", () => {
    if (savedHouseIds.has(h.id)) {
      savedHouseIds.delete(h.id);
    } else {
      savedHouseIds.add(h.id);
      if (!lastSpotHouses.some((x) => x.house.id === h.id)) {
        lastSpotHouses = [...lastSpotHouses, item];
      }
    }
    persistSaved();
    const nowSaved = savedHouseIds.has(h.id);
    saveBtn.textContent = nowSaved ? "♥ Saved" : "♡ Save";
    saveBtn.classList.toggle("saved", nowSaved);
    saveBtn.setAttribute("aria-pressed", String(nowSaved));
    saveBtn.setAttribute("aria-label", nowSaved ? "Remove saved home" : "Save home");
    renderSpotHouses(lastSpotHouses, lastSpotTotal, lastSpotDream);
  });

  mapView.showPopup(h.lon, h.lat, container, 12);
}

function showNeighborhoodSnapshot(snap: NeighborhoodSnapshot): void {
  const prios = activePriorities();
  const senior = isSeniorProfile(activeProfile);
  const place = snap.muniName ? `${snap.muniName} area` : nearestDanishPlace(snap.lat, snap.lon);
  const rows = formatDetailRows(snap);
  const fitCls = snap.score >= 75 ? "pos" : snap.score >= 58 ? "gold" : "neg";
  const cWord = commuteModeWord(snap.commuteMode);
  const commStr =
    snap.commuteMin !== null
      ? `${Math.round(snap.commuteMin)} min ${cWord}`
      : `Over ${spotQuery.maxCommuteMin} min`;
  const rel =
    snap.commuteMode !== "car" && snap.commuteMin !== null
      ? reliabilityInfo(snap.commuteRelTier)
      : null;
  const transitRow = rel
    ? `<strong>Transit:</strong> Weekday AM + PM avg <span class="rel-tag ${rel.cls}">${rel.detail}</span>`
    : "";
  const priceStr = snap.localMedianPrice
    ? `${fmtDkk(snap.localMedianPrice)} DKK typical (${snap.nearbyHomesCount} active listings nearby)`
    : "Few matching listings right here";
  const isEffectiveFamily = activeProfile === "family" && prios.schools;
  const fitLbl = isEffectiveFamily ? "Family Fit" : "Match";
  const commLbl = senior ? "To Area" : "To Work";
  const stat3Lbl = prios.hospital ? "To ER" : "Typical";
  const stat3Val = prios.hospital
    ? snap.hospitalMin !== null
      ? `${Math.round(snap.hospitalMin)} min`
      : "30+m"
    : snap.localMedianPrice
      ? `${fmtDkk(snap.localMedianPrice)}`
      : "—";
  const movePinText = senior ? "Move Area Pin Here" : "Move Work Pin Here";

  const container = document.createElement("div");
  container.innerHTML = `
    <div class="sp-title">${escapeHtml(place)}</div>
    <div class="sp-sub">Neighborhood Snapshot</div>
    <div class="sp-grid">
      <div class="sp-stat"><span class="sp-stat-lbl">${fitLbl}</span><span class="sp-stat-val ${fitCls}">${snap.fitLabel}</span></div>
      <div class="sp-stat"><span class="sp-stat-lbl">${commLbl}</span><span class="sp-stat-val">${commStr}</span></div>
      <div class="sp-stat"><span class="sp-stat-lbl">${stat3Lbl}</span><span class="sp-stat-val">${stat3Val}</span></div>
    </div>
    <div class="sp-rows">
      ${transitRow ? `<span>${transitRow}</span>` : ""}
      ${rows.school ? `<span>${rows.school}</span>` : ""}
      ${rows.er ? `<span>${rows.er}</span>` : ""}
      ${rows.green ? `<span>${rows.green}</span>` : ""}
      <span><strong>Homes nearby:</strong> ${priceStr}</span>
      ${rows.watch ? `<span>${rows.watch}</span>` : ""}
      ${prios.safetyBuffer && snap.muniMedDisp ? `<span><strong>Area income:</strong> ${Math.round(snap.muniMedDisp / 1000)}k DKK/yr typical</span>` : ""}
    </div>
    <div class="sp-actions">
      <button type="button" class="sp-action-btn purple" id="popup-set-work-btn">${movePinText}</button>
    </div>
  `;

  container.querySelector("#popup-set-work-btn")?.addEventListener("click", () => {
    workPlaceName = place;
    workSearchInput.value = formatHubDisplayName(place, senior);
    mapView.closePopup();
    requestSpotSpread(snap.lat, snap.lon, true);
    persistAppState();
  });

  mapView.showPopup(snap.lon, snap.lat, container, 8);
}

function requestSpotSpread(lat: number, lon: number, moveMarker = true): void {
  spotQuery.workLat = lat;
  spotQuery.workLon = lon;
  if (moveMarker) mapView.setMarkerPosition("spot", lat, lon, appMode === "spot");
  syncCustomizeSummary();
  if (!workerReady || !livabilityReady) return;
  spotGate.send(lat, lon, true);
}

function syncSavedButton(): void {
  const n = savedHouseIds.size;
  let savedFilterCleared = false;
  if (n === 0 && showSavedOnly) {
    showSavedOnly = false;
    savedFilterCleared = true;
  }
  spotSavedBtn.hidden = n === 0;
  spotSavedBtn.textContent = `Saved (${n})`;
  spotSavedBtn.classList.toggle("active", showSavedOnly);
  spotSavedBtn.setAttribute("aria-pressed", String(showSavedOnly));
  if (savedFilterCleared && setupCompleted) {
    persistAppState();
  }
}

function renderSpotHouses(
  houses: ScoredHouse[],
  matchingTotal: number,
  dreamCount: number,
  relaxedNote: string | null = lastSpotRelaxedNote,
): void {
  lastSpotHouses = houses;
  lastSpotTotal = matchingTotal;
  lastSpotDream = dreamCount;
  lastSpotRelaxedNote = relaxedNote;
  syncSavedButton();

  const prios = activePriorities();
  const senior = isSeniorProfile(activeProfile);
  const isEffectiveFamily = activeProfile === "family" && prios.schools;
  const pool = showSavedOnly ? houses.filter((x) => savedHouseIds.has(x.house.id)) : houses;
  const displayed = pool.slice(0, spotVisibleLimit);
  const budgetLbl = `${fmtDkk(spotQuery.maxBudgetDkk)} DKK`;
  const greatPhrase = isEffectiveFamily ? "great family" : "great match";

  spotHousesTitleEl.textContent = showSavedOnly
    ? `${pool.length.toLocaleString()} saved ${pool.length === 1 ? "home" : "homes"}`
    : relaxedNote
      ? `${matchingTotal.toLocaleString()} next-best homes`
      : dreamCount > 0
        ? isEffectiveFamily
          ? `${dreamCount.toLocaleString()} great family homes`
          : `${dreamCount.toLocaleString()} great matches`
        : `${matchingTotal.toLocaleString()} homes under ${fmtDkk(spotQuery.maxBudgetDkk)}`;

  if (appMode === "spot") {
    if (showSavedOnly) {
      mobileLatencyEl.textContent = `${pool.length.toLocaleString()} saved`;
      sheetSummaryEl.textContent = `${budgetLbl} · ${pool.length.toLocaleString()} saved ${pool.length === 1 ? "home" : "homes"}`;
    } else {
      const mobileCount = relaxedNote ? matchingTotal : dreamCount > 0 ? dreamCount : matchingTotal;
      mobileLatencyEl.textContent = `${mobileCount.toLocaleString()} ${mobileCount === 1 ? "home" : "homes"}`;
      sheetSummaryEl.textContent = relaxedNote
        ? `${budgetLbl} · ${matchingTotal.toLocaleString()} next-best ${matchingTotal === 1 ? "home" : "homes"}`
        : `${budgetLbl} · ${
            dreamCount > 0
              ? isEffectiveFamily
                ? `${dreamCount.toLocaleString()} ${greatPhrase} ${dreamCount === 1 ? "home" : "homes"}`
                : `${dreamCount.toLocaleString()} great ${dreamCount === 1 ? "match" : "matches"}`
              : `${matchingTotal.toLocaleString()} matching ${matchingTotal === 1 ? "home" : "homes"}`
          }`;
    }
  }

  spotHousesListEl.innerHTML = "";
  if (relaxedNote && !showSavedOnly) {
    const banner = document.createElement("div");
    banner.className = "relaxed-banner";
    banner.textContent = relaxedNote;
    spotHousesListEl.appendChild(banner);
  }
  if (displayed.length === 0) {
    const empty = document.createElement("div");
    empty.className = "school-empty";
    empty.textContent = showSavedOnly
      ? "No saved homes match your current area & budget. Tap the heart on any listing to save it."
      : `No matching homes under ${budgetLbl} within ${spotQuery.maxCommuteMin} min${senior ? " of your area" : " of work"}. Try raising your budget, travel time, or opening Filters & Map.`;
    spotHousesListEl.appendChild(empty);
    return;
  }

  const schModeLbl = spotQuery.schoolMode === "walk" ? "walk" : "bike";
  for (const item of displayed) {
    const h = item.house;
    const isSaved = savedHouseIds.has(h.id);
    const fitCls = item.score >= 75 ? "great" : item.score >= 58 ? "good" : "mixed";

    const card = document.createElement("div");
    card.className = item.score >= 75 ? "home-card great" : "home-card";
    card.tabIndex = 0;
    card.setAttribute("role", "button");

    const chips: string[] = [];
    if (item.commuteMode === "car") {
      chips.push(
        `<span class="info-chip good">${Math.round(item.commuteMin)}m ${senior ? "to area" : "to work"}</span>`,
      );
    } else {
      chips.push(
        `<span class="info-chip good">${Math.round(item.commuteMin)}m ${commuteModeWord(item.commuteMode)}</span>`,
      );
      const rel = reliabilityInfo(item.commuteRelTier);
      if (rel) chips.push(`<span class="info-chip ${rel.cls}">${rel.short}</span>`);
    }
    if (prios.schools && item.bestSchoolName) {
      const schTag = item.bestSchoolIsSteiner
        ? `${escapeHtml(item.bestSchoolName)} (Steiner)`
        : `${escapeHtml(item.bestSchoolName)} (${item.bestSchoolGpa?.toFixed(1)})`;
      chips.push(
        `<span class="info-chip good">${Math.round(item.schoolTravelMin ?? 0)}m ${schModeLbl} · ${schTag}</span>`,
      );
    }
    if (prios.hospital && item.hospitalMin !== null && item.hospitalMin <= 20) {
      chips.push(`<span class="info-chip">${Math.round(item.hospitalMin)}m to ER</span>`);
    }
    if (prios.schools && item.playgroundWalkMin !== null && item.playgroundWalkMin <= 8) {
      chips.push(`<span class="info-chip">${item.playgroundWalkMin}m playground</span>`);
    } else if (prios.parks && item.parkWalkMin !== null && item.parkWalkMin <= 10) {
      chips.push(`<span class="info-chip">${item.parkWalkMin}m park</span>`);
    }
    if (!prios.schools) {
      const pmK = Math.round((h.pm || h.p / Math.max(1, h.m2)) / 1000);
      chips.push(`<span class="info-chip">${pmK}k/m²</span>`);
    }

    card.innerHTML = `
      <div class="home-card-top">
        <div class="home-price-row">
          <span class="home-price">${fmtDkk(h.p)} DKK</span>
          <span class="home-type-tag">${homeTypeLabel(h.t)}</span>
        </div>
        <div class="home-card-actions">
          <span class="fit-pill ${fitCls}">${item.fitLabel}</span>
          <button type="button" class="heart-btn ${isSaved ? "saved" : ""}" aria-pressed="${isSaved}" aria-label="${isSaved ? "Remove saved home" : "Save home"}">${isSaved ? "♥" : "♡"}</button>
        </div>
      </div>
      <div class="home-addr">${escapeHtml(h.a)}</div>
      <div class="home-specs">${h.m2} m² · ${h.r} ${h.r === 1 ? "room" : "rooms"}${h.k ? ` · ${escapeHtml(h.k)}` : ""}</div>
      <div class="home-chips">${chips.join("")}</div>
    `;

    card.querySelector(".heart-btn")?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (savedHouseIds.has(h.id)) savedHouseIds.delete(h.id);
      else savedHouseIds.add(h.id);
      persistSaved();
      const nowSaved = savedHouseIds.has(h.id);
      const popupSaveBtn = document.getElementById("popup-save-btn") as HTMLButtonElement | null;
      if (popupSaveBtn && popupSaveBtn.dataset.houseId === h.id) {
        popupSaveBtn.textContent = nowSaved ? "♥ Saved" : "♡ Save";
        popupSaveBtn.classList.toggle("saved", nowSaved);
        popupSaveBtn.setAttribute("aria-pressed", String(nowSaved));
        popupSaveBtn.setAttribute("aria-label", nowSaved ? "Remove saved home" : "Save home");
      }
      renderSpotHouses(lastSpotHouses, lastSpotTotal, lastSpotDream);
    });

    const openHome = () => {
      mapView.easeTo(h.lon, h.lat, 12.8, 450, true);
      showHousePopup(item);
      if (isMobileViewport()) setMobileSheetExpanded(false);
    };
    card.addEventListener("click", openHome);
    card.addEventListener("keydown", (ev) => {
      if ((ev.target as HTMLElement).closest("button")) return;
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        openHome();
      }
    });

    spotHousesListEl.appendChild(card);
  }

  if (displayed.length < pool.length) {
    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "load-more-btn";
    moreBtn.textContent = `Showing top ${displayed.length} of ${showSavedOnly ? pool.length : matchingTotal.toLocaleString()} · Show more`;
    moreBtn.addEventListener("click", () => {
      spotVisibleLimit += 35;
      renderSpotHouses(lastSpotHouses, lastSpotTotal, lastSpotDream);
    });
    spotHousesListEl.appendChild(moreBtn);
  }
}

function showSchoolPopup(school: SchoolRecord, travelMin?: number): void {
  const kind = school.t === 0 ? "Public school (Folkeskole)" : "Private / Friskole";
  const ueStr = `${school.ue >= 0 ? "+" : ""}${school.ue.toFixed(1)}`;
  const ueCls = school.ue > 0 ? "pos" : school.ue < 0 ? "neg" : "";
  const modeLabel = schoolTravelMode === "walk" ? "walk" : "bike";
  const travelLine =
    travelMin !== undefined
      ? `<span><strong>From Home pin:</strong> ${travelMin.toFixed(1)} min ${modeLabel}</span>`
      : "";
  mapView.showPopup(
    school.lon,
    school.lat,
    `<div class="sp-title">${escapeHtml(school.n)}</div>
     <div class="sp-sub">${kind} · ${escapeHtml(school.k)}${school.a ? `<br>${escapeHtml(school.a)}` : ""}</div>
     <div class="sp-grid">
       <div class="sp-stat"><span class="sp-stat-lbl">Exam GPA</span><span class="sp-stat-val gold">${school.g.toFixed(1)}</span></div>
       <div class="sp-stat"><span class="sp-stat-lbl">Expected</span><span class="sp-stat-val">${school.e.toFixed(1)}</span></div>
       <div class="sp-stat"><span class="sp-stat-lbl">Value-add</span><span class="sp-stat-val ${ueCls}">${ueStr}</span></div>
     </div>
     <div class="sp-rows">
       <span>National rank #${school.rg} by exam GPA</span>
       ${travelLine}
     </div>`,
    12,
  );
}

function requestSchoolZones(): void {
  if (!workerReady || !schoolsReady) return;
  const reqId = ++requestSeq;
  latestSchoolZonesReqId = reqId;
  postWorker({
    type: "schools-zones",
    requestId: reqId,
    travelMode: schoolTravelMode,
    maxTimeSec: schoolMaxMin * 60,
    filter: { ...schoolFilter },
    clipBbox: mapView.getViewportClipBbox(),
  });
}

function requestSchoolHome(lat: number, lon: number, moveMarker = true): void {
  currentSchoolHome = { lat, lon };
  if (moveMarker) mapView.setMarkerPosition("schools", lat, lon, appMode === "schools");
  if (!workerReady || !schoolsReady) return;
  schoolHomeGate.send(lat, lon, true);
}

function renderReachableSchools(reachable: ReachableSchool[], qualifyingCount: number): void {
  const modeWord = schoolTravelMode === "walk" ? "walk" : "bike";
  schoolHomeTitleEl.textContent = `Reachable in ≤ ${schoolMaxMin} min ${modeWord}`;
  schoolHomeBadgeEl.textContent = `${reachable.length} found (${qualifyingCount} top)`;
  if (appMode === "schools") {
    mobileLatencyEl.textContent = `${qualifyingCount} top`;
    sheetSummaryEl.textContent = `Schools · ${qualifyingCount} top within ${schoolMaxMin}m ${modeWord}`;
  }

  schoolListEl.innerHTML = "";
  if (reachable.length === 0) {
    const empty = document.createElement("div");
    empty.className = "school-empty";
    empty.textContent = `No matching schools within ${schoolMaxMin} min ${modeWord} of the cyan Home pin.`;
    schoolListEl.appendChild(empty);
    return;
  }

  for (const item of reachable.slice(0, 25)) {
    const s = item.school;
    const rankNum = schoolFilter.rankBy === "gpa" ? s.rg : s.ru;
    const ueStr = `${s.ue >= 0 ? "+" : ""}${s.ue.toFixed(1)}`;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = item.qualifying ? "school-item qualifying" : "school-item";
    btn.innerHTML = `
      <span class="school-rank-pill">#${rankNum}</span>
      <span class="school-info">
        <span class="school-name-line">
          <span class="school-name">${escapeHtml(s.n)}</span>
          <span class="school-kind ${s.t === 0 ? "pub" : "priv"}">${s.t === 0 ? "Public" : "Private"}</span>
        </span>
        <span class="school-meta">Value-add ${ueStr} · ${escapeHtml(s.k)}</span>
      </span>
      <span class="school-scores">
        <span class="school-gpa">${s.g.toFixed(1)}</span>
        <span class="school-time">${item.travelMin.toFixed(0)}m ${modeWord}</span>
      </span>
    `;
    btn.addEventListener("click", () => {
      mapView.easeTo(s.lon, s.lat, 13.0, 400, true);
      showSchoolPopup(s, item.travelMin);
      if (isMobileViewport()) setMobileSheetExpanded(false);
    });
    schoolListEl.appendChild(btn);
  }
}

const setupModal = new SetupModalController({
  onComplete(prefs) {
    showSavedOnly = false;
    mapView.closePopup();
    applyPreferences(prefs);
    stripSetupQueryParam();
    syncUiFromState();
    mapView.setMarkerPosition("spot", spotQuery.workLat, spotQuery.workLon, appMode === "spot");
    if (appMode !== "spot") {
      setAppMode("spot");
    } else {
      mapView.easeTo(
        spotQuery.workLon,
        spotQuery.workLat,
        isMobileViewport() ? 9.1 : 9.7,
        500,
      );
      if (workerReady && livabilityReady) {
        requestSpotSpread(spotQuery.workLat, spotQuery.workLon, true);
      }
    }
    persistAppState({ markSetupDone: true, skipped: false });
  },
  onSkip(isFirstVisit) {
    if (isFirstVisit) {
      persistAppState({ markSetupDone: true, skipped: true });
      syncUiFromState();
    }
    stripSetupQueryParam();
    if (workerReady && livabilityReady && !initialSpotDispatched && appMode === "spot") {
      requestSpotSpread(spotQuery.workLat, spotQuery.workLon, true);
    }
  },
});

worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
  const msg = event.data;

  if (msg.type === "progress") {
    const pct = Math.min(100, Math.round((msg.loadedBytes / msg.totalBytes) * 100));
    statusText.textContent = `Loading Denmark map… ${pct}%`;
    mobileLatencyEl.textContent = `${pct}%`;
    setupModal.setLoadProgress(pct, false);
    return;
  }

  if (msg.type === "ready") {
    workerReady = true;
    schoolsReady = msg.schoolsReady;
    livabilityReady = msg.livabilityReady;
    spinner.hidden = true;
    loadingToastEl.hidden = true;
    setupModal.setLoadProgress(100, true);

    cachedAvoidDataset = msg.avoidAreas;
    if (msg.incomeGeojson) {
      mapView.setGeoJson("spot-income", msg.incomeGeojson as unknown as GeoJSON.FeatureCollection);
    }
    refreshAvoidLayers();
    syncMapModeVisibility();

    if (appMode === "spot") {
      if (!setupModal.isOpen()) {
        requestSpotSpread(spotQuery.workLat, spotQuery.workLon, true);
      }
    } else {
      requestSchoolZones();
      requestSchoolHome(currentSchoolHome.lat, currentSchoolHome.lon, true);
    }
    return;
  }

  if (msg.type === "error") {
    spotGate.reset();
    schoolHomeGate.reset();
    spinner.hidden = true;
    loadingToastEl.hidden = false;
    loadingToastEl.classList.add("error");
    statusText.textContent = `Something went wrong: ${msg.message}`;
    setupModal.setLoadProgress(null, false, msg.message);
    return;
  }

  if (msg.type === "schools-zones") {
    if (msg.requestId !== latestSchoolZonesReqId) return;
    const res = msg.result;
    mapView.setGeoJson("schools-zones", res.zonesGeojson as unknown as GeoJSON.FeatureCollection);
    mapView.setGeoJson("schools-points", res.schoolsGeojson);
    syncMapModeVisibility();
    const modeWord = msg.travelMode === "walk" ? "walk" : "bike";
    schoolZoneSummaryEl.textContent = `${res.qualifyingCount.toLocaleString()} highlighted schools · ≤ ${Math.round(msg.maxTimeSec / 60)} min ${modeWord} zones`;
    return;
  }

  if (msg.type === "schools-home") {
    if (msg.requestId !== latestSchoolHomeReqId) {
      schoolHomeGate.finish(appMode === "schools");
      return;
    }
    const res = msg.result;
    mapView.setGeoJson(
      "schools-home",
      res.homeGeojson ? (res.homeGeojson as unknown as GeoJSON.FeatureCollection) : null,
    );
    renderReachableSchools(res.reachable, res.qualifyingReachableCount);
    schoolHomeGate.finish(appMode === "schools");
    return;
  }

  if (msg.type === "livability-spread") {
    const res = msg.result;
    if (res.raster) mapView.setSpotRaster(res.raster);
    mapView.setGeoJson(
      "spot-rings",
      res.commuteRings ? (res.commuteRings as unknown as GeoJSON.FeatureCollection) : null,
    );
    spotHousesById.clear();
    for (const item of res.topHouses) {
      spotHousesById.set(item.house.id, item);
    }
    mapView.setGeoJson("spot-houses", {
      type: "FeatureCollection",
      features: res.topHouses.map((item) => ({
        type: "Feature",
        properties: { id: item.house.id, score: item.score },
        geometry: { type: "Point", coordinates: [item.house.lon, item.house.lat] },
      })),
    });
    spotVisibleLimit = 35;
    renderSpotHouses(res.topHouses, res.matchingHouseCount, res.dreamHouseCount, res.relaxedNote);
    spotGate.finish(appMode === "spot");
    return;
  }

  if (msg.type === "livability-inspect") {
    if (appMode === "spot" && msg.snapshot) {
      showNeighborhoodSnapshot(msg.snapshot);
    }
  }
};

function setAppMode(mode: HomeFinderMode): void {
  toolsDropdownEl.hidden = true;
  toolsMenuBtn.setAttribute("aria-expanded", "false");
  if (appMode === mode) return;
  appMode = mode;

  hudSubtitleEl.textContent = MODE_SUBTITLES[mode];
  toolsDropdownEl.querySelectorAll<HTMLButtonElement>(".tools-item[data-mode]").forEach((el) => {
    el.classList.toggle("active", el.dataset.mode === mode);
  });

  panelSpotEl.hidden = mode !== "spot";
  panelSchoolsEl.hidden = mode !== "schools";
  probePill.hidden = true;
  mapView.closePopup();

  syncMapModeVisibility();
  persistAppState();

  if (mode === "spot") {
    mapView.easeTo(spotQuery.workLon, spotQuery.workLat, isMobileViewport() ? 9.0 : 9.7, 500);
    requestSpotSpread(spotQuery.workLat, spotQuery.workLon, true);
  } else {
    mapView.easeTo(
      currentSchoolHome.lon,
      currentSchoolHome.lat,
      isMobileViewport() ? 11.4 : 12.2,
      550,
      true,
    );
    requestSchoolZones();
    requestSchoolHome(currentSchoolHome.lat, currentSchoolHome.lon, true);
  }
}

toolsMenuBtn.addEventListener("click", (ev) => {
  ev.stopPropagation();
  const nextOpen = toolsDropdownEl.hidden;
  toolsDropdownEl.hidden = !nextOpen;
  toolsMenuBtn.setAttribute("aria-expanded", String(nextOpen));
});

toolsDropdownEl.addEventListener("click", (ev) => {
  const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>(".tools-item");
  if (!btn) return;
  if (btn.id === "tools-open-setup") {
    toolsDropdownEl.hidden = true;
    toolsMenuBtn.setAttribute("aria-expanded", "false");
    setupModal.open(currentPreferences(), false, toolsMenuBtn);
    return;
  }
  if (!btn.dataset.mode) return;
  setAppMode(btn.dataset.mode as HomeFinderMode);
});

spotOpenSetupBtn.addEventListener("click", () => {
  setupModal.open(currentPreferences(), false);
});

document.addEventListener("click", (ev) => {
  if (!toolsDropdownEl.hidden && !(ev.target as HTMLElement).closest(".tools-menu-wrap")) {
    toolsDropdownEl.hidden = true;
    toolsMenuBtn.setAttribute("aria-expanded", "false");
  }
  if (!workSuggestionsEl.hidden && !(ev.target as HTMLElement).closest(".work-search-wrap")) {
    workSuggestionsEl.hidden = true;
  }
});

document.addEventListener("keydown", (ev) => {
  if (!toolsDropdownEl.hidden && ev.key === "Escape") {
    ev.preventDefault();
    toolsDropdownEl.hidden = true;
    toolsMenuBtn.setAttribute("aria-expanded", "false");
    toolsMenuBtn.focus();
  }
});

function commitHudWorkInput(): void {
  const senior = isSeniorProfile(activeProfile);
  const expected = formatHubDisplayName(workPlaceName, senior);
  const typed = workSearchInput.value.trim();
  if (!typed || typed === expected || typed === workPlaceName) {
    workSearchInput.value = expected;
    return;
  }
  const match = resolveWorkHubQuery(typed);
  if (match) {
    const [name, lat, lon] = match;
    workPlaceName = name;
    workSearchInput.value = formatHubDisplayName(name, senior);
    mapView.easeTo(lon, lat, isMobileViewport() ? 9.1 : 9.7, 500);
    requestSpotSpread(lat, lon, true);
    persistAppState();
  } else {
    workSearchInput.value = expected;
  }
}

function renderWorkSuggestions(query: string): void {
  const q = query.trim().toLowerCase();
  const senior = isSeniorProfile(activeProfile);
  const matches = q
    ? DANISH_WORK_HUBS.filter(
        ([name]) =>
          name.toLowerCase().includes(q) ||
          formatHubDisplayName(name, senior).toLowerCase().includes(q),
      ).slice(0, 8)
    : DANISH_WORK_HUBS.slice(0, 8);

  workSuggestionsEl.innerHTML = "";
  if (matches.length === 0) {
    const note = document.createElement("div");
    note.className = "work-sug-empty";
    note.textContent = senior
      ? "Not in quick list — drag the purple A pin or tap any spot on the map to set your area there."
      : "Not in quick list — drag the purple W pin or tap any spot on the map to set work there.";
    workSuggestionsEl.appendChild(note);
    workSuggestionsEl.hidden = false;
    return;
  }
  for (const [name, lat, lon] of matches) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "work-sug-item";
    btn.textContent = formatHubDisplayName(name, senior);
    btn.addEventListener("mousedown", (ev) => ev.preventDefault());
    btn.addEventListener("click", () => {
      workPlaceName = name;
      workSearchInput.value = formatHubDisplayName(name, senior);
      workSuggestionsEl.hidden = true;
      mapView.easeTo(lon, lat, isMobileViewport() ? 9.1 : 9.7, 500);
      requestSpotSpread(lat, lon, true);
      persistAppState();
    });
    workSuggestionsEl.appendChild(btn);
  }
  workSuggestionsEl.hidden = false;
}

let hudWorkInputDirty = false;
workSearchInput.addEventListener("focus", () => {
  hudWorkInputDirty = false;
  workSearchInput.select();
  renderWorkSuggestions("");
});
workSearchInput.addEventListener("input", () => {
  hudWorkInputDirty = true;
  renderWorkSuggestions(workSearchInput.value);
});
workSearchInput.addEventListener("blur", () => {
  workSuggestionsEl.hidden = true;
  if (hudWorkInputDirty) {
    commitHudWorkInput();
    hudWorkInputDirty = false;
  }
});
workSearchInput.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") {
    ev.preventDefault();
    const firstSug = workSuggestionsEl.querySelector<HTMLButtonElement>(".work-sug-item");
    if (hudWorkInputDirty && firstSug && !workSuggestionsEl.hidden) {
      firstSug.click();
    } else {
      if (hudWorkInputDirty) {
        commitHudWorkInput();
        hudWorkInputDirty = false;
      }
      workSuggestionsEl.hidden = true;
    }
  } else if (ev.key === "Escape") {
    hudWorkInputDirty = false;
    workSuggestionsEl.hidden = true;
    workSearchInput.value = formatHubDisplayName(workPlaceName, isSeniorProfile(activeProfile));
  }
});

spotFiltersToggleBtn.addEventListener("click", () => {
  const open = spotFiltersDrawerEl.hidden;
  spotFiltersDrawerEl.hidden = !open;
  spotFiltersToggleBtn.setAttribute("aria-expanded", String(open));
  spotFiltersCaretEl.textContent = open ? "Hide ▴" : "Filters & Map ▾";
});

const refreshSpot = () => {
  requestSpotSpread(spotQuery.workLat, spotQuery.workLon, false);
  persistAppState();
};

function handlePriorityToggle(): void {
  const nextPrios: LivabilityPriorities = {
    schools: spotPrioSchools.checked,
    parks: spotPrioParks.checked,
    hospital: spotPrioHospital.checked,
    safetyBuffer: spotPrioSafety.checked,
  };
  spotQuery.priorities = nextPrios;
  if (!nextPrios.schools) {
    spotQuery.steinerOnly = false;
  }
  if (activeProfile === "single" && spotQuery.sortBy !== "price") {
    const anyPrio =
      nextPrios.schools || nextPrios.parks || nextPrios.hospital || nextPrios.safetyBuffer;
    spotQuery.sortBy = anyPrio ? "fit" : "commute";
  }
  spotQuery.profile = activeProfile;
  syncUiFromState();
  refreshSpot();
}

spotPrioSchools.addEventListener("change", handlePriorityToggle);
spotPrioParks.addEventListener("change", handlePriorityToggle);
spotPrioHospital.addEventListener("change", handlePriorityToggle);
spotPrioSafety.addEventListener("change", handlePriorityToggle);

bindSegmentedControl(spotCommuteModeGroupEl, "cmode", (v) => {
  spotQuery.commuteMode = v as CommuteMode;
  refreshSpot();
});
bindSegmentedControl(spotHomeTypeGroupEl, "htype", (v) => {
  spotQuery.homeType = v as HomeTypeFilter;
  refreshSpot();
});
bindSegmentedControl(spotCommuteGroupEl, "cmin", (v) => {
  spotQuery.maxCommuteMin = Number(v);
  refreshSpot();
});
bindSegmentedControl(spotTrafficGroupEl, "tprof", (v) => {
  trafficProfile = v as TrafficProfileId;
  refreshSpot();
});
bindSegmentedControl(spotRoomsGroupEl, "rooms", (v) => {
  spotQuery.minRooms = Number(v);
  refreshSpot();
});
bindSegmentedControl(spotSchModeGroupEl, "smode", (v) => {
  spotQuery.schoolMode = v as SchoolTravelMode;
  refreshSpot();
});
bindSegmentedControl(spotTierGroupEl, "stier", (v) => {
  spotQuery.schoolTier = v as SchoolTierFilter;
  refreshSpot();
});
bindSegmentedControl(spotSchTypeGroupEl, "stype", (v) => {
  spotQuery.schoolType = v as SchoolTypeFilter;
  refreshSpot();
});
bindSegmentedControl(spotAvoidGroupEl, "akm", (v) => {
  spotQuery.minAvoidKm = Number(v);
  refreshAvoidLayers();
  refreshSpot();
});

spotBudgetSlider.addEventListener("input", () => {
  const m = Number(spotBudgetSlider.value);
  spotQuery.maxBudgetDkk = Math.round(m * 1_000_000);
  spotBudgetValEl.textContent = `${m.toFixed(1)}M DKK`;
  requestSpotSpread(spotQuery.workLat, spotQuery.workLon, false);
  schedulePersistAppState(150, true);
});
spotBudgetSlider.addEventListener("change", () => {
  persistAppState();
});

spotSortSelect.addEventListener("change", () => {
  spotQuery.sortBy = spotSortSelect.value as HomeSortBy;
  if (lastSpotHouses.length > 0 && lastSpotHouses.length === lastSpotTotal) {
    const sorted = [...lastSpotHouses];
    if (spotQuery.sortBy === "price") {
      sorted.sort((a, b) => a.house.p - b.house.p || b.score - a.score);
    } else if (spotQuery.sortBy === "commute") {
      sorted.sort((a, b) => a.commuteMin - b.commuteMin || b.score - a.score);
    } else {
      sorted.sort((a, b) => b.score - a.score || a.commuteMin - b.commuteMin || a.house.p - b.house.p);
    }
    spotVisibleLimit = 35;
    renderSpotHouses(sorted, lastSpotTotal, lastSpotDream);
    persistAppState();
  } else {
    refreshSpot();
  }
});

spotSavedBtn.addEventListener("click", () => {
  showSavedOnly = !showSavedOnly;
  renderSpotHouses(lastSpotHouses, lastSpotTotal, lastSpotDream);
  persistAppState();
});

spotSteinerToggle.addEventListener("change", () => {
  spotQuery.steinerOnly = spotSteinerToggle.checked;
  refreshSpot();
});

spotTogglePrev.addEventListener("change", () => {
  spotQuery.includePrevention = spotTogglePrev.checked;
  refreshAvoidLayers();
  refreshSpot();
});

spotToggleHouses.addEventListener("change", () => {
  spotShowHouses = spotToggleHouses.checked;
  syncMapModeVisibility();
  persistAppState();
});

spotToggleIncome.addEventListener("change", () => {
  spotShowIncome = spotToggleIncome.checked;
  if (!spotShowIncome) probePill.hidden = true;
  syncMapModeVisibility();
  persistAppState();
});

spotToggleAvoid.addEventListener("change", () => {
  spotShowAvoid = spotToggleAvoid.checked;
  syncMapModeVisibility();
  persistAppState();
});

const refreshSchools = () => {
  requestSchoolZones();
  requestSchoolHome(currentSchoolHome.lat, currentSchoolHome.lon, false);
  persistAppState();
};

bindSegmentedControl(schoolModeGroupEl, "mode", (v) => {
  schoolTravelMode = v as SchoolTravelMode;
  refreshSchools();
});
bindSegmentedControl(schoolTimeGroupEl, "min", (v) => {
  schoolMaxMin = Number(v);
  refreshSchools();
});
bindSegmentedControl(schoolTypeGroupEl, "stype", (v) => {
  schoolFilter.schoolType = v as SchoolTypeFilter;
  refreshSchools();
});
bindSegmentedControl(schoolRankGroupEl, "rank", (v) => {
  schoolFilter.rankBy = v as SchoolRankMetric;
  refreshSchools();
});
bindSegmentedControl(schoolTierGroupEl, "tier", (v) => {
  schoolFilter.tier = v as SchoolTierFilter;
  refreshSchools();
});

SCHOOL_AREAS.forEach((area, idx) => {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = idx === 0 ? "preset-btn active" : "preset-btn";
  btn.textContent = area.name;
  btn.addEventListener("click", () => {
    mapView.easeTo(area.lon, area.lat, isMobileViewport() ? area.zoom - 0.5 : area.zoom, 500);
    requestSchoolHome(area.lat, area.lon, true);
    syncSchoolCityHighlight();
    persistAppState();
    if (isMobileViewport()) setMobileSheetExpanded(false);
  });
  schoolCityButtonsEl.appendChild(btn);
});

let resetPreviouslyFocused: HTMLElement | null = null;

function openResetDialog(): void {
  if (!resetOverlayEl.hidden) return;
  resetPreviouslyFocused = document.activeElement as HTMLElement | null;
  const savedCount = savedHouseIds.size;
  resetSavedWrapEl.hidden = savedCount === 0;
  resetIncludeSaved.checked = true;
  resetSavedLabelEl.textContent = `Also clear saved homes (${savedCount})`;
  resetOverlayEl.hidden = false;
  resetCancelBtn.focus();
}

function closeResetDialog(): void {
  if (resetOverlayEl.hidden) return;
  resetOverlayEl.hidden = true;
  if (resetPreviouslyFocused && resetPreviouslyFocused.isConnected) {
    resetPreviouslyFocused.focus();
  }
  resetPreviouslyFocused = null;
}

function bindHiddenResetGesture(el: HTMLElement, onTrigger: () => void): void {
  let tapCount = 0;
  let lastTapMs = 0;
  el.addEventListener("click", () => {
    const now = Date.now();
    if (now - lastTapMs > 1800) {
      tapCount = 0;
    }
    lastTapMs = now;
    tapCount += 1;
    if (tapCount >= 5) {
      tapCount = 0;
      lastTapMs = 0;
      onTrigger();
    }
  });
}

bindHiddenResetGesture(mobileBrandEl, openResetDialog);
bindHiddenResetGesture(hudBrandTriggerEl, openResetDialog);

resetCancelBtn.addEventListener("click", closeResetDialog);
resetOverlayEl.addEventListener("click", (ev) => {
  if (ev.target === resetOverlayEl) {
    closeResetDialog();
  }
});
document.addEventListener("keydown", (ev) => {
  if (!resetOverlayEl.hidden && ev.key === "Escape") {
    ev.preventDefault();
    closeResetDialog();
  }
});
resetConfirmBtn.addEventListener("click", () => {
  isResettingStorage = true;
  cancelPendingPersist();
  const includeSaved = savedHouseIds.size > 0 ? resetIncludeSaved.checked : true;
  clearAppStorage(includeSaved);
  stripSetupQueryParam();
  window.location.reload();
});

syncUiFromState();
if (shouldOpenFirstRunSetup) {
  setupModal.open(currentPreferences(), isFirstRunVisitor);
}
postWorker({ type: "init", ...DATA_URLS });
