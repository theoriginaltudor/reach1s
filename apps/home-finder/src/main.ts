import "./style.css";
import type { TrafficProfileId } from "@reach1s/core";
import type { SchoolTierFilter, SchoolTravelMode, SchoolTypeFilter } from "./engine/schools.ts";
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
import type { CommuteMode } from "./engine/transit.ts";
import {
  commuteModeWord,
  fmtCount,
  fmtKrShort,
  makeCircleRing,
  nearestDanishPlace,
} from "./format.ts";
import { HomeFinderMapView, isMobileViewport } from "./map-view.ts";
import { createPinGate } from "./pin-gate.ts";
import {
  SetupModalController,
  createDefaultsForProfile,
  formatHubDisplayName,
  getProfilePreset,
  isCustomizedProfile,
  isSeniorProfile,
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
import { describeResults, renderHomeList } from "./ui/home-list.ts";
import { renderLegend } from "./ui/legend.ts";
import {
  POPUP_SAVE_BTN_ID,
  buildAvoidPopupHtml,
  buildHousePopup,
  buildNeighborhoodPopup,
  fillNearbySchools,
  syncSaveButton,
  type PopupContext,
} from "./ui/popups.ts";
import { MobileSheet } from "./ui/mobile-sheet.ts";
import { renderQueryChips } from "./ui/query-chips.ts";
import { initResetDialog } from "./ui/reset-dialog.ts";
import { bindSegmentedControl, syncSegGroup } from "./ui/segmented.ts";
import { initWorkSearch } from "./ui/work-search.ts";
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

const PAGE_SIZE = 35;

const TRAFFIC_SUMMARY_LABELS: Record<TrafficProfileId, string> = {
  "morning-peak": "8:00 rush",
  midday: "midday",
  "evening-peak": "16:30 rush",
  evening: "evening",
  "free-flow": "no traffic",
};

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

const loadingToastEl = $("loading-toast");
const statusText = $("status-text");
const spinner = $("spinner");
const hudEl = $("hud");
const hudBrandRowEl = $("hud-brand-row");
const hudSubtitleEl = $("hud-subtitle");
const sheetToggleBtn = $("sheet-toggle");
const sheetSummaryEl = $("sheet-summary");
const sheetChevronEl = $("sheet-chevron");
const queryChipsEl = $("spot-query-chips");
const mobileBarEl = $("mobile-bar");
const mobileBrandEl = $("mobile-brand");
const mobileLatencyEl = $("mobile-latency");
const hudBrandTriggerEl = $("hud-brand-trigger");
const mapLegendEl = $("map-legend-pill");
const probePill = $("probe-pill");
const probeText = $("probe-text");

const toolsMenuWrapEl = $("tools-menu-wrap");
const toolsMenuBtn = $("tools-menu-btn");

const panelSpotEl = $("panel-spot");

const spotControlsEl = $("spot-controls");
const spotEditDoneBtn = $<HTMLButtonElement>("spot-edit-done");
const spotProfileBadgeEl = $("spot-profile-badge");
const spotOpenSetupBtn = $("spot-open-setup-btn");
const workSearchWrapEl = $("work-search-wrap");
const workSearchLabelEl = $("work-search-label");
const workDotIconEl = $("work-dot-icon");
const workSearchInput = $<HTMLInputElement>("work-search-input");
const workSuggestionsEl = $("work-suggestions");
const spotCommuteModeGroupEl = $("spot-commute-mode-group");
const spotBudgetBlockEl = $("spot-budget-block");
const spotBudgetSlider = $<HTMLInputElement>("spot-budget-slider");
const spotBudgetValEl = $("spot-budget-val");
const spotHomeTypeGroupEl = $("spot-hometype-group");
const spotSteinerWrapEl = $("spot-steiner-wrap");
const spotFiltersToggleBtn = $("spot-filters-toggle");
const spotFiltersCaretEl = $("spot-filters-caret");
const spotActiveSummaryEl = $("spot-active-summary");
const spotFiltersDrawerEl = $("spot-filters-drawer");
const spotPrioSchools = $<HTMLInputElement>("spot-prio-schools");
const spotPrioParks = $<HTMLInputElement>("spot-prio-parks");
const spotPrioHospital = $<HTMLInputElement>("spot-prio-hospital");
const spotPrioSafety = $<HTMLInputElement>("spot-prio-safety");
const spotCommuteLabelEl = $("spot-commute-label");
const spotCommuteGroupEl = $("spot-commute-group");
const spotTrafficFieldEl = $("spot-traffic-field");
const spotTrafficLabelEl = $("spot-traffic-label");
const spotTrafficGroupEl = $("spot-traffic-group");
const spotRoomsGroupEl = $("spot-rooms-group");
const spotSchModeFieldEl = $("spot-schmode-field");
const spotSchModeGroupEl = $("spot-schmode-group");
const spotTierFieldEl = $("spot-tier-field");
const spotTierGroupEl = $("spot-tier-group");
const spotSchTypeFieldEl = $("spot-schtype-field");
const spotSchTypeGroupEl = $("spot-schtype-group");
const spotSteinerToggle = $<HTMLInputElement>("spot-steiner-toggle");
const spotAvoidFieldEl = $("spot-avoid-field");
const spotAvoidGroupEl = $("spot-avoid-group");
const spotTogglePrev = $<HTMLInputElement>("spot-toggle-prev");
const spotToggleHouses = $<HTMLInputElement>("spot-toggle-houses");
const spotToggleIncome = $<HTMLInputElement>("spot-toggle-income");
const spotToggleAvoid = $<HTMLInputElement>("spot-toggle-avoid");
const spotHousesTitleEl = $("spot-houses-title");
const spotSavedBtn = $("spot-saved-btn");
const spotSortSelect = $<HTMLSelectElement>("spot-sort-select");
const spotSortLabelEl = $("spot-sort-label");
const spotSortFitOption = $<HTMLOptionElement>("spot-sort-fit-option");
const spotSortCommuteOption = $<HTMLOptionElement>("spot-sort-commute-option");
const spotHousesListEl = $("spot-houses-list");
const spotListingsCreditEl = $("spot-listings-credit");
const spotSortWrapEl = $("spot-sort-wrap");
const spotToggleHousesWrapEl = $("spot-toggle-houses-wrap");
const spotTapTipEl = $("spot-tap-tip");

const spotPrioSchoolsLabelEl = $("spot-prio-schools-label");

// ---------------------------------------------------------------------------
// Mobile shell: bottom sheet, search editing, Setup button placement
// ---------------------------------------------------------------------------

const mobileSheet = new MobileSheet(
  {
    hud: hudEl,
    toggleBtn: sheetToggleBtn,
    chevron: sheetChevronEl,
    chips: queryChipsEl,
    scroller: panelSpotEl,
    doneBtn: spotEditDoneBtn,
    chipTargets: {
      work: workSearchWrapEl,
      mode: spotCommuteModeGroupEl,
      budget: spotBudgetBlockEl,
      type: spotHomeTypeGroupEl,
      edit: spotControlsEl,
    },
    toolsMenu: toolsMenuWrapEl,
    toolsMobileHost: mobileBarEl,
    toolsDesktopHost: hudBrandRowEl,
  },
  () => syncQueryChips(),
);

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
function postWorker(msg: WorkerRequest): void {
  worker.postMessage(msg);
}

let workerReady = false;
let schoolsReady = false;
let livabilityReady = false;
/** Boligsiden listings loaded. Off when the file is missing or switched off (`npm run data:listings:off`). */
let listingsAvailable = true;
let requestSeq = 0;

const initialDefaults = createDefaultsForProfile("family");
let activeProfile: SearchProfileId = initialDefaults.profile;
let workPlaceName = initialDefaults.workName;
let trafficProfile: TrafficProfileId = initialDefaults.trafficProfile;
let spotSubtitle = getProfilePreset(activeProfile).hudSubtitle;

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

function isEffectiveFamily(): boolean {
  return activeProfile === "family" && activePriorities().schools;
}

function popupContext(): PopupContext {
  const prios = activePriorities();
  return {
    prios,
    senior: isSeniorProfile(activeProfile),
    isEffectiveFamily: isEffectiveFamily(),
    schoolMode: spotQuery.schoolMode,
    schoolMaxMin: spotQuery.schoolMaxMin,
    schoolTier: spotQuery.schoolTier,
    steinerOnly: Boolean(spotQuery.steinerOnly),
    minAvoidKm: spotQuery.minAvoidKm,
    maxCommuteMin: spotQuery.maxCommuteMin,
    listings: listingsAvailable,
  };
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

/** Removes `?setup` / `?reset` from the address bar without reloading. */
function stripSetupQueryParams(): void {
  const params = new URLSearchParams(window.location.search);
  if (!params.has("setup") && !params.has("reset")) return;
  params.delete("setup");
  params.delete("reset");
  const cleanSearch = params.toString();
  const nextUrl = `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ""}${window.location.hash}`;
  window.history.replaceState(null, "", nextUrl);
}

const initialParams = new URLSearchParams(window.location.search);
const resetRequested = initialParams.get("reset") === "1";
if (resetRequested) {
  clearAppStorage(true);
  stripSetupQueryParams();
}

const savedHouseIds = new Set<string>(loadSavedHouseIds());
const savedState = loadAppState();
if (savedState) {
  applyPreferences(savedState.spot);
  spotQuery.schoolMode = savedState.spot.schoolMode;
  spotQuery.schoolTier = savedState.spot.schoolTier;
  spotQuery.schoolType = savedState.spot.schoolType;
}

let setupCompleted = Boolean(savedState?.setupCompleted);
let setupSkipped = Boolean(savedState?.skipped);
let isResettingStorage = false;
const forceSetup = !resetRequested && initialParams.get("setup") === "1";
const isFirstRunVisitor = !setupCompleted;
const shouldOpenFirstRunSetup = !setupCompleted || forceSetup;
let initialSpotDispatched = false;
let latestInspectReqId = 0;
let latestNearbySchoolsReqId = 0;
/** The open popup waiting for its school list, and the settings it was asked with. */
let nearbySchoolsTarget: { el: HTMLElement; ctx: PopupContext } | null = null;

let spotShowHouses = savedState ? savedState.spot.showHouses : true;
let spotShowIncome = savedState ? savedState.spot.showIncome : false;
let spotShowAvoid = savedState ? savedState.spot.showAvoid : false;
let lastSpotHouses: ScoredHouse[] = [];
const spotHousesById = new Map<string, ScoredHouse>();
let lastSpotTotal = 0;
let lastSpotDream = 0;
let lastSpotRelaxedNote: string | null = null;
let showSavedOnly = Boolean(savedState?.spot.showSavedOnly && savedHouseIds.size > 0);
let spotVisibleLimit = PAGE_SIZE;
let cachedAvoidDataset: AvoidAreasDataset | null = null;

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// UI sync
// ---------------------------------------------------------------------------

function syncQueryChips(): void {
  const senior = isSeniorProfile(activeProfile);
  renderQueryChips(
    queryChipsEl,
    {
      placeLabel: formatHubDisplayName(workPlaceName, senior),
      pinLetter: senior ? "A" : "W",
      commuteMode: spotQuery.commuteMode ?? "car",
      maxCommuteMin: spotQuery.maxCommuteMin,
      maxBudgetDkk: spotQuery.maxBudgetDkk,
      homeType: spotQuery.homeType,
      minRooms: spotQuery.minRooms,
      steinerOnly: Boolean(spotQuery.steinerOnly) && activePriorities().schools,
    },
    mobileSheet.isEditing(),
  );
}

function syncCustomizeSummary(): void {
  const mode = spotQuery.commuteMode ?? "car";
  const isTransit = mode !== "car";
  const prios = activePriorities();
  const senior = isSeniorProfile(activeProfile);
  const isSteiner = Boolean(spotQuery.steinerOnly);

  spotTrafficFieldEl.hidden = isTransit;
  spotSteinerWrapEl.hidden = !prios.schools;
  spotSchModeFieldEl.hidden = !prios.schools;
  spotPrioSchoolsLabelEl.textContent = isSteiner
    ? "Rudolf Steiner schools (≤ 10 min)"
    : "Top schools (≤ 10 min)";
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
  const modeOrTraffic = isTransit ? commuteModeWord(mode) : TRAFFIC_SUMMARY_LABELS[trafficProfile];

  const extraParts: string[] = [];
  if (prios.schools) {
    extraParts.push(
      isSteiner
        ? `Rudolf Steiner school within 10 min ${spotQuery.schoolMode === "walk" ? "walk" : "bike"}`
        : spotQuery.schoolMode === "walk"
          ? "walk 10 min to school"
          : "bike 10 min to school",
    );
  } else {
    if (prios.hospital) extraParts.push("ER");
    if (prios.parks) extraParts.push("Parks");
    if (prios.safetyBuffer && !prios.hospital && !prios.parks) extraParts.push("Safe area");
    if (!prios.hospital && !prios.parks && !prios.safetyBuffer) extraParts.push("Budget");
  }
  spotActiveSummaryEl.textContent = [`${spotQuery.maxCommuteMin} min ${modeOrTraffic}`, ...extraParts, roomLbl]
    .filter(Boolean)
    .join(", ");
  syncQueryChips();
}

function syncUiFromState(): void {
  const prios = activePriorities();
  const senior = isSeniorProfile(activeProfile);
  const customized = isCustomizedProfile(activeProfile, prios);
  const familyFit = isEffectiveFamily();
  const preset = getProfilePreset(activeProfile);
  spotSubtitle =
    activeProfile === "family" && !prios.schools ? "For a family" : preset.hudSubtitle;
  hudSubtitleEl.textContent = spotSubtitle;

  spotProfileBadgeEl.textContent = customized
    ? `${activeProfile === "single" ? "Single" : preset.shortBadge}, edited`
    : preset.shortBadge;

  workSearchLabelEl.textContent = senior ? "Preferred area or near family" : "Where do you work?";
  workSearchInput.placeholder = senior
    ? "Search a town, or drag the red A pin"
    : "Search a city, or drag the red W pin";
  workDotIconEl.textContent = senior ? "A" : "W";
  workDotIconEl.classList.toggle("area-pin", senior);
  mapView.setSpotPinMode(senior ? "area" : "work");
  workSearchInput.value = formatHubDisplayName(workPlaceName, senior);

  spotCommuteModeGroupEl.setAttribute("aria-label", senior ? "Travel mode" : "Commute mode");
  spotTrafficLabelEl.textContent = senior ? "Road traffic" : "Commute traffic";

  spotSortFitOption.textContent = familyFit ? "Best family fit" : "Best fit";
  spotSortCommuteOption.textContent = senior ? "Closest to area" : "Fastest to work";
  spotSortSelect.value = spotQuery.sortBy;
  syncSortLabel();

  spotTapTipEl.innerHTML = senior
    ? "Tap the map to check any neighborhood. Drag the red <strong>A</strong> pin to move your preferred area."
    : "Tap the map to check any neighborhood. Drag the red <strong>W</strong> pin to move work.";

  syncSegGroup(spotCommuteModeGroupEl, "cmode", spotQuery.commuteMode ?? "car");
  syncSegGroup(spotHomeTypeGroupEl, "htype", spotQuery.homeType);
  syncSegGroup(spotCommuteGroupEl, "cmin", spotQuery.maxCommuteMin);
  syncSegGroup(spotTrafficGroupEl, "tprof", trafficProfile);
  syncSegGroup(spotRoomsGroupEl, "rooms", spotQuery.minRooms);
  syncSegGroup(spotSchModeGroupEl, "smode", spotQuery.schoolMode);
  syncSegGroup(spotTierGroupEl, "stier", spotQuery.schoolTier);
  syncSegGroup(spotSchTypeGroupEl, "stype", spotQuery.schoolType);
  syncSegGroup(spotAvoidGroupEl, "akm", spotQuery.minAvoidKm);

  const budgetM = spotQuery.maxBudgetDkk / 1_000_000;
  spotBudgetSlider.value = budgetM.toFixed(1);
  spotBudgetValEl.textContent = `${budgetM.toFixed(1)}M kr.`;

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
  syncCustomizeSummary();
  refreshAvoidLayers();
  syncMapModeVisibility();
}

/** The visible sort pill mirrors the (transparent, 16px) native select laid over it. */
function syncSortLabel(): void {
  spotSortLabelEl.textContent = spotSortSelect.selectedOptions[0]?.textContent ?? "Sort";
}

// ---------------------------------------------------------------------------
// Worker requests
// ---------------------------------------------------------------------------

const spotGate = createPinGate((lat, lon) => {
  initialSpotDispatched = true;
  postWorker({
    type: "livability-spread",
    requestId: ++requestSeq,
    query: { ...spotQuery, workLat: lat, workLon: lon, savedIds: [...savedHouseIds] },
    trafficProfileId: trafficProfile,
  });
});

/** Any in-flight neighborhood inspect result is dropped once another popup takes over. */
function cancelPendingInspect(): void {
  latestInspectReqId = -1;
}

function requestInspect(lat: number, lon: number): void {
  const reqId = ++requestSeq;
  latestInspectReqId = reqId;
  postWorker({
    type: "livability-inspect",
    requestId: reqId,
    lat,
    lon,
    query: { ...spotQuery, savedIds: [...savedHouseIds] },
    trafficProfileId: trafficProfile,
  });
}

/**
 * Asks the worker for the schools around a popup's road node; the reply fills that popup.
 * The node is the one the score reads, so the list and the fit always agree.
 */
function requestNearbySchools(node: number, popupEl: HTMLElement): void {
  if (!activePriorities().schools) return;
  const ctx = popupContext();
  if (!workerReady || !schoolsReady) {
    fillNearbySchools(popupEl, null, ctx);
    return;
  }
  const reqId = ++requestSeq;
  latestNearbySchoolsReqId = reqId;
  nearbySchoolsTarget = { el: popupEl, ctx };
  postWorker({
    type: "nearby-schools",
    requestId: reqId,
    node,
    travelMode: spotQuery.schoolMode,
    maxTimeSec: spotQuery.schoolMaxMin * 60,
    // The same filter the Home Finder score uses, so tagged schools match the fit.
    filter: {
      schoolType: spotQuery.schoolType,
      rankBy: "gpa",
      tier: spotQuery.schoolTier,
      steinerOnly: Boolean(spotQuery.steinerOnly),
    },
  });
}

const mapView = new HomeFinderMapView(
  "map",
  { lat: spotQuery.workLat, lon: spotQuery.workLon },
  {
    onMapClick(lat, lon, hitInteractiveDot) {
      workSuggestionsEl.hidden = true;
      if (hitInteractiveDot || !workerReady || !livabilityReady) return;
      requestInspect(lat, lon);
    },
    onMapMoveEnd() {
      if (setupCompleted && mapView.isLoaded()) {
        schedulePersistAppState(250, false);
      }
    },
    onMarkerDrag(lat, lon, ended) {
      if (ended) setWorkLocation(nearestDanishPlace(lat, lon), lat, lon, { moveMarker: false });
      else requestSpotSpread(lat, lon, false);
    },
    onHouseDotClick(houseId) {
      const item = spotHousesById.get(houseId);
      if (item) showHousePopup(item);
    },
    onAvoidDotClick(area) {
      cancelPendingInspect();
      mapView.showPopup(
        area.lon,
        area.lat,
        buildAvoidPopupHtml(area, { prios: activePriorities(), minAvoidKm: spotQuery.minAvoidKm }),
        10,
      );
    },
    onIncomeHover(props) {
      if (!props || !spotShowIncome) {
        probePill.hidden = true;
        return;
      }
      probePill.hidden = false;
      const medK = Math.round(props.medDisp / 1000);
      const wageK = Math.round(props.avgWage / 1000);
      probeText.textContent = `${props.name}: typical household income ${medK}k kr. a year, average salary ${wageK}k`;
    },
  },
  savedState?.mapCamera ?? null,
);

function syncMapModeVisibility(): void {
  mapView.syncVisibility({
    showHouses: spotShowHouses && listingsAvailable,
    showIncome: spotShowIncome,
    showAvoid: spotShowAvoid,
  });
  renderLegend(mapLegendEl, {
    lowLabel: "Weaker",
    highLabel: "Stronger fit",
    showHomes: spotShowHouses && listingsAvailable,
  });
}

/** Shows or hides everything built on listings: pins toggle, sort, saved filter, credit line. */
function syncListingsUi(): void {
  spotToggleHousesWrapEl.hidden = !listingsAvailable;
  spotSortWrapEl.hidden = !listingsAvailable;
  spotListingsCreditEl.hidden = !listingsAvailable;
  spotEditDoneBtn.textContent = listingsAvailable ? "Show homes" : "Show map";
  if (!listingsAvailable) showSavedOnly = false;
  syncSavedButton();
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

// ---------------------------------------------------------------------------
// Shared actions
// ---------------------------------------------------------------------------

/** The one way to move the work / area pin: updates name, input, map, results and storage. */
function setWorkLocation(
  name: string,
  lat: number,
  lon: number,
  opts: { ease?: boolean; moveMarker?: boolean } = {},
): void {
  workPlaceName = name;
  workSearchInput.value = formatHubDisplayName(name, isSeniorProfile(activeProfile));
  if (opts.ease) mapView.easeTo(lon, lat, isMobileViewport() ? 9.1 : 9.7, 500);
  requestSpotSpread(lat, lon, opts.moveMarker ?? true);
  persistAppState();
}

/** The one way to save / unsave a home: storage, open popup button and list all follow. */
function toggleSavedHouse(item: ScoredHouse): void {
  const id = item.house.id;
  if (savedHouseIds.has(id)) {
    savedHouseIds.delete(id);
  } else {
    savedHouseIds.add(id);
    if (!lastSpotHouses.some((x) => x.house.id === id)) {
      lastSpotHouses = [...lastSpotHouses, item];
    }
  }
  persistSaved();
  const popupBtn = document.getElementById(POPUP_SAVE_BTN_ID) as HTMLButtonElement | null;
  if (popupBtn && popupBtn.dataset.houseId === id) syncSaveButton(popupBtn, savedHouseIds.has(id));
  renderSpotHouses(lastSpotHouses, lastSpotTotal, lastSpotDream);
}

function requestSpotSpread(lat: number, lon: number, moveMarker = true): void {
  spotQuery.workLat = lat;
  spotQuery.workLon = lon;
  if (moveMarker) mapView.setMarkerPosition(lat, lon);
  syncCustomizeSummary();
  if (!workerReady || !livabilityReady) return;
  spotGate.send(lat, lon, true);
}

// ---------------------------------------------------------------------------
// Popups
// ---------------------------------------------------------------------------

function showHousePopup(item: ScoredHouse): void {
  cancelPendingInspect();
  const el = buildHousePopup(item, popupContext(), savedHouseIds.has(item.house.id));
  el.querySelector(`#${POPUP_SAVE_BTN_ID}`)?.addEventListener("click", () => toggleSavedHouse(item));
  mapView.showPopup(item.house.lon, item.house.lat, el, 12);
  requestNearbySchools(item.house.u, el);
}

function showNeighborhoodSnapshot(snap: NeighborhoodSnapshot): void {
  const place = snap.muniName ? `${snap.muniName} area` : nearestDanishPlace(snap.lat, snap.lon);
  const el = buildNeighborhoodPopup(snap, place, popupContext());
  el.querySelector('[data-action="move-pin"]')?.addEventListener("click", () => {
    mapView.closePopup();
    setWorkLocation(place, snap.lat, snap.lon, { moveMarker: true });
  });
  mapView.showPopup(snap.lon, snap.lat, el, 8);
  requestNearbySchools(snap.node, el);
}

// ---------------------------------------------------------------------------
// Homes list
// ---------------------------------------------------------------------------

function syncSavedButton(): void {
  const n = savedHouseIds.size;
  let savedFilterCleared = false;
  if (n === 0 && showSavedOnly) {
    showSavedOnly = false;
    savedFilterCleared = true;
  }
  spotSavedBtn.hidden = n === 0 || !listingsAvailable;
  spotSavedBtn.textContent = `Saved ${n}`;
  spotSavedBtn.setAttribute("aria-label", `Show only saved homes (${n})`);
  spotSavedBtn.classList.toggle("active", showSavedOnly);
  spotSavedBtn.setAttribute("aria-pressed", String(showSavedOnly));
  if (savedFilterCleared && setupCompleted) {
    persistAppState();
  }
}

function openHomeFromList(item: ScoredHouse): void {
  mapView.easeTo(item.house.lon, item.house.lat, 12.8, 450, true, true);
  showHousePopup(item);
  if (isMobileViewport()) mobileSheet.setExpanded(false);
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

  if (!listingsAvailable) {
    renderListingsOff();
    return;
  }

  const prios = activePriorities();
  const senior = isSeniorProfile(activeProfile);
  const pool = showSavedOnly ? houses.filter((x) => savedHouseIds.has(x.house.id)) : houses;
  const budgetLbl = fmtKrShort(spotQuery.maxBudgetDkk);

  const copy = describeResults({
    showSavedOnly,
    poolCount: pool.length,
    matchingTotal,
    dreamCount,
    relaxed: Boolean(relaxedNote),
    maxBudgetDkk: spotQuery.maxBudgetDkk,
    prios,
    steinerOnly: Boolean(spotQuery.steinerOnly),
  });
  // On phones the sheet handle already shows the title; the list keeps only the note.
  const titleMain = document.createElement("span");
  titleMain.className = "homes-title-main";
  titleMain.textContent = copy.title;
  spotHousesTitleEl.replaceChildren(titleMain);
  if (copy.titleNote) {
    const note = document.createElement("span");
    note.className = "homes-note";
    note.textContent = copy.titleNote;
    spotHousesTitleEl.appendChild(note);
  }
  mobileLatencyEl.textContent = copy.barCount;
  sheetSummaryEl.textContent = copy.sheetSummary;

  renderHomeList(spotHousesListEl, {
    ctx: { prios, senior, schoolMode: spotQuery.schoolMode, savedIds: savedHouseIds },
    items: pool.slice(0, spotVisibleLimit),
    poolCount: pool.length,
    totalLabel: showSavedOnly ? String(pool.length) : fmtCount(matchingTotal),
    relaxedNote: showSavedOnly ? null : relaxedNote,
    emptyText: showSavedOnly
      ? "None of your saved homes match this area and budget. Tap the heart on a listing to save it."
      : `No homes under ${budgetLbl} within ${spotQuery.maxCommuteMin} min of ${senior ? "your area" : "work"}. Try a higher budget, a longer trip, or fewer filters.`,
    onOpen: openHomeFromList,
    onToggleSave: toggleSavedHouse,
    onShowMore() {
      spotVisibleLimit += PAGE_SIZE;
      renderSpotHouses(lastSpotHouses, lastSpotTotal, lastSpotDream);
    },
  });
}

/** The list area when listings are off: point people to Boligsiden for homes in the areas they find. */
function renderListingsOff(): void {
  const title = document.createElement("span");
  title.className = "homes-title-main";
  title.textContent = "Homes for sale";
  spotHousesTitleEl.replaceChildren(title);
  mobileLatencyEl.textContent = "";
  sheetSummaryEl.textContent = "Tap the map to check an area";

  const msg = document.createElement("p");
  msg.className = "listings-off";
  msg.append("Homes for sale aren't shown here. Find an area that fits on the map, then look for homes there on ");
  const link = document.createElement("a");
  link.href = "https://www.boligsiden.dk/";
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = "Boligsiden ↗";
  msg.append(link);
  spotHousesListEl.replaceChildren(msg);
}

// ---------------------------------------------------------------------------
// Setup modal
// ---------------------------------------------------------------------------

const setupModal = new SetupModalController({
  onComplete(prefs) {
    showSavedOnly = false;
    mapView.closePopup();
    applyPreferences(prefs);
    stripSetupQueryParams();
    syncUiFromState();
    mapView.setMarkerPosition(spotQuery.workLat, spotQuery.workLon);
    mapView.easeTo(spotQuery.workLon, spotQuery.workLat, isMobileViewport() ? 9.1 : 9.7, 500);
    if (workerReady && livabilityReady) {
      requestSpotSpread(spotQuery.workLat, spotQuery.workLon, true);
    }
    persistAppState({ markSetupDone: true, skipped: false });
  },
  onSkip(isFirstVisit) {
    if (isFirstVisit) {
      persistAppState({ markSetupDone: true, skipped: true });
      syncUiFromState();
    }
    stripSetupQueryParams();
    if (workerReady && livabilityReady && !initialSpotDispatched) {
      requestSpotSpread(spotQuery.workLat, spotQuery.workLon, true);
    }
  },
});

// ---------------------------------------------------------------------------
// Worker responses
// ---------------------------------------------------------------------------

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
    listingsAvailable = msg.listingsReady;
    syncListingsUi();
    spinner.hidden = true;
    loadingToastEl.hidden = true;
    mobileLatencyEl.textContent = "";
    setupModal.setLoadProgress(100, true);

    cachedAvoidDataset = msg.avoidAreas;
    if (msg.incomeGeojson) {
      mapView.setGeoJson("spot-income", msg.incomeGeojson as unknown as GeoJSON.FeatureCollection);
    }
    refreshAvoidLayers();
    syncMapModeVisibility();

    if (!setupModal.isOpen()) {
      requestSpotSpread(spotQuery.workLat, spotQuery.workLon, true);
    }
    return;
  }

  if (msg.type === "error") {
    spotGate.reset();
    spinner.hidden = true;
    loadingToastEl.hidden = false;
    loadingToastEl.classList.add("error");
    statusText.textContent = `Something went wrong: ${msg.message}`;
    setupModal.setLoadProgress(null, false, msg.message);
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
    spotVisibleLimit = PAGE_SIZE;
    renderSpotHouses(res.topHouses, res.matchingHouseCount, res.dreamHouseCount, res.relaxedNote);
    spotGate.finish(true);
    return;
  }

  if (msg.type === "livability-inspect") {
    if (msg.requestId !== latestInspectReqId) return;
    if (msg.snapshot) showNeighborhoodSnapshot(msg.snapshot);
    return;
  }

  if (msg.type === "nearby-schools") {
    const target = nearbySchoolsTarget;
    if (msg.requestId !== latestNearbySchoolsReqId || !target?.el.isConnected) return;
    nearbySchoolsTarget = null;
    fillNearbySchools(target.el, msg.schools, target.ctx);
    mapView.refitPopup();
  }
};

// ---------------------------------------------------------------------------
// Setup buttons
// ---------------------------------------------------------------------------

toolsMenuBtn.addEventListener("click", () => {
  setupModal.open(currentPreferences(), false, toolsMenuBtn);
});

spotOpenSetupBtn.addEventListener("click", () => {
  setupModal.open(currentPreferences(), false);
});

document.addEventListener("click", (ev) => {
  if (!workSuggestionsEl.hidden && !(ev.target as HTMLElement).closest(".work-search-wrap")) {
    workSuggestionsEl.hidden = true;
  }
});

// ---------------------------------------------------------------------------
// Work / area search
// ---------------------------------------------------------------------------

initWorkSearch({
  input: workSearchInput,
  suggestionsEl: workSuggestionsEl,
  getPlaceName: () => workPlaceName,
  isSenior: () => isSeniorProfile(activeProfile),
  onPick: (name, lat, lon) => setWorkLocation(name, lat, lon, { ease: true, moveMarker: true }),
});

// ---------------------------------------------------------------------------
// Home Finder controls
// ---------------------------------------------------------------------------

spotFiltersToggleBtn.addEventListener("click", () => {
  const open = spotFiltersDrawerEl.hidden;
  spotFiltersDrawerEl.hidden = !open;
  spotFiltersToggleBtn.setAttribute("aria-expanded", String(open));
  spotFiltersCaretEl.textContent = open ? "Hide" : "More filters";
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
  spotBudgetValEl.textContent = `${m.toFixed(1)}M kr.`;
  requestSpotSpread(spotQuery.workLat, spotQuery.workLon, false);
  schedulePersistAppState(150, true);
});
spotBudgetSlider.addEventListener("change", () => {
  persistAppState();
});

spotSortSelect.addEventListener("change", () => {
  spotQuery.sortBy = spotSortSelect.value as HomeSortBy;
  syncSortLabel();
  if (lastSpotHouses.length > 0 && lastSpotHouses.length === lastSpotTotal) {
    const sorted = [...lastSpotHouses];
    if (spotQuery.sortBy === "price") {
      sorted.sort((a, b) => a.house.p - b.house.p || b.score - a.score);
    } else if (spotQuery.sortBy === "commute") {
      sorted.sort((a, b) => a.commuteMin - b.commuteMin || b.score - a.score);
    } else {
      sorted.sort((a, b) => b.score - a.score || a.commuteMin - b.commuteMin || a.house.p - b.house.p);
    }
    spotVisibleLimit = PAGE_SIZE;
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

// ---------------------------------------------------------------------------
// Hidden reset dialog (tap the brand five times)
// ---------------------------------------------------------------------------

initResetDialog({
  triggers: [mobileBrandEl, hudBrandTriggerEl],
  getSavedCount: () => savedHouseIds.size,
  onConfirm(includeSaved) {
    isResettingStorage = true;
    cancelPendingPersist();
    clearAppStorage(includeSaved);
    stripSetupQueryParams();
    window.location.reload();
  },
});

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

syncUiFromState();
if (shouldOpenFirstRunSetup) {
  setupModal.open(currentPreferences(), isFirstRunVisitor);
}
postWorker({ type: "init", ...DATA_URLS });
