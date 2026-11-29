import "./style.css";
import { approxDistKm, KM_PER_DEG_LAT } from "./engine/format.ts";
import { TRAFFIC_PROFILES, type TrafficProfileId } from "./engine/traffic.ts";
import {
  FACILITY_LAYERS,
  type CandidateImpact,
  type FacilityLayerId,
  type RankedSite,
} from "./engine/optimizer.ts";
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
  LivabilityQuery,
  NeighborhoodSnapshot,
  ScoredHouse,
} from "./engine/livability.ts";
import type { CommuteMode, TransitReliabilityTier } from "./engine/transit.ts";
import type { WorkerRequest, WorkerResponse } from "./worker/reach.worker.ts";
import { isMobileViewport, MapView, type AppMode } from "./map-view.ts";

const DATA_URLS = {
  graphUrl: "/data/denmark-car.bin",
  popUrl: "/data/denmark-pop.bin",
  facilitiesUrl: "/data/denmark-facilities.json",
  schoolsUrl: "/data/denmark-schools.json",
  incomeUrl: "/data/denmark-income.geojson",
  avoidUrl: "/data/denmark-avoid-areas.json",
  housesUrl: "/data/denmark-houses.json",
  greenUrl: "/data/denmark-green.bin",
  transitUrl: "/data/denmark-transit.bin",
} as const;

const THRESHOLDS_SEC = [900, 1800, 2700, 3600];

const PRESETS = [
  { name: "Copenhagen", lat: 55.6761, lon: 12.5683, zoom: 8.8 },
  { name: "Roskilde", lat: 55.6415, lon: 12.0803, zoom: 8.8 },
  { name: "Odense", lat: 55.4038, lon: 10.4024, zoom: 8.8 },
  { name: "Aarhus", lat: 56.1572, lon: 10.2107, zoom: 8.8 },
  { name: "Aalborg", lat: 57.0488, lon: 9.9217, zoom: 8.8 },
  { name: "Esbjerg", lat: 55.4765, lon: 8.4594, zoom: 8.8 },
];

const SCHOOL_AREAS = [
  { name: "Østerbro", lat: 55.7015, lon: 12.5785, zoom: 12.4 },
  { name: "Frederiksberg", lat: 55.6794, lon: 12.5346, zoom: 12.6 },
  { name: "Hellerup", lat: 55.736, lon: 12.567, zoom: 12.2 },
  { name: "Lyngby", lat: 55.774, lon: 12.502, zoom: 11.8 },
  { name: "Aarhus", lat: 56.153, lon: 10.205, zoom: 12.0 },
  { name: "Odense", lat: 55.398, lon: 10.388, zoom: 12.0 },
];

const DANISH_WORK_HUBS: readonly [string, number, number][] = [
  ["Copenhagen Center", 55.6761, 12.5683],
  ["Islands Brygge (Deloitte / SimCorp / HK / Pension)", 55.6677, 12.5838],
  ["Ørestad / Field's", 55.6295, 12.579],
  ["Nordhavn / Østerbro", 55.7082, 12.596],
  ["Kalvebod / Vesterbro", 55.6645, 12.563],
  ["Copenhagen Airport (Kastrup)", 55.629, 12.649],
  ["Frederiksberg", 55.6794, 12.5346],
  ["Lyngby / DTU", 55.7856, 12.5214],
  ["Gentofte / Hellerup", 55.736, 12.567],
  ["Bagsværd / Gladsaxe (Novo)", 55.758, 12.455],
  ["Ballerup / Lautrupparken", 55.7314, 12.3633],
  ["Herlev", 55.724, 12.435],
  ["Glostrup", 55.667, 12.398],
  ["Høje-Taastrup", 55.65, 12.275],
  ["Birkerød / Rudersdal", 55.845, 12.429],
  ["Hørsholm", 55.881, 12.501],
  ["Allerød", 55.871, 12.357],
  ["Hillerød", 55.9279, 12.3008],
  ["Helsingør", 56.0361, 12.6136],
  ["Frederikssund", 55.8396, 12.069],
  ["Roskilde", 55.6415, 12.0803],
  ["Greve", 55.585, 12.295],
  ["Køge", 55.458, 12.1821],
  ["Ringsted", 55.4426, 11.7901],
  ["Holbæk", 55.7175, 11.7128],
  ["Kalundborg (Novo)", 55.6795, 11.0886],
  ["Slagelse", 55.4028, 11.3546],
  ["Næstved", 55.2299, 11.7609],
  ["Nykøbing Falster", 54.7691, 11.8743],
  ["Rønne (Bornholm)", 55.1009, 14.7066],
  ["Odense Center", 55.4038, 10.4024],
  ["Svendborg", 55.0598, 10.6068],
  ["Nyborg", 55.3127, 10.7896],
  ["Middelfart", 55.5059, 9.7305],
  ["Aarhus Center", 56.1572, 10.2107],
  ["Aarhus N / Skejby", 56.1925, 10.187],
  ["Skanderborg", 56.0365, 9.9277],
  ["Silkeborg", 56.1697, 9.5451],
  ["Horsens", 55.8607, 9.8503],
  ["Vejle", 55.7093, 9.5357],
  ["Kolding", 55.4904, 9.4722],
  ["Fredericia", 55.5657, 9.7526],
  ["Billund (LEGO)", 55.7335, 9.118],
  ["Esbjerg", 55.4765, 8.4594],
  ["Herning", 56.1393, 8.9738],
  ["Holstebro", 56.3601, 8.6161],
  ["Viborg", 56.4532, 9.402],
  ["Randers", 56.4607, 10.0364],
  ["Aalborg Center", 57.0488, 9.9217],
  ["Aalborg Øst / AAU", 57.0145, 9.988],
  ["Hjørring", 57.4642, 9.9823],
  ["Frederikshavn", 57.4407, 10.5366],
  ["Sønderborg", 54.909, 9.7922],
  ["Aabenraa", 55.0443, 9.4174],
  ["Haderslev", 55.2533, 9.4898],
];

const MODE_SUBTITLES: Record<AppMode, string> = {
  spot: "Family Home Finder · Denmark",
  schools: "Schools Explorer · 1,228 Official Schools",
  drive: "Drive Time Map · Denmark",
  optimizer: "Emergency Access Planner",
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

function fmtPop(n: number): string {
  const r = Math.round(n);
  if (r >= 1_000_000) return `${(r / 1_000_000).toFixed(2)}M`;
  if (r >= 10_000) return `${(r / 1000).toFixed(1)}k`;
  return r.toLocaleString();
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
  isBusy(): boolean;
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
    isBusy() {
      return busy;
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
    container.querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
    onSelect(val);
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
const mobileLatencyEl = document.getElementById("mobile-latency")!;
const mobileLegendEl = document.getElementById("mobile-legend")!;
const mapLegendPillEl = document.getElementById("map-legend-pill")!;
const probePill = document.getElementById("probe-pill")!;
const probeText = document.getElementById("probe-text")!;

const toolsMenuBtn = document.getElementById("tools-menu-btn")!;
const toolsDropdownEl = document.getElementById("tools-dropdown")!;

const panelSpotEl = document.getElementById("panel-spot")!;
const panelSchoolsEl = document.getElementById("panel-schools")!;
const panelDriveEl = document.getElementById("panel-drive")!;
const panelOptEl = document.getElementById("panel-optimizer")!;
const trafficPanelEl = document.getElementById("traffic-panel")!;

const workSearchInput = document.getElementById("work-search-input") as HTMLInputElement;
const workSuggestionsEl = document.getElementById("work-suggestions")!;
const spotCommuteModeGroupEl = document.getElementById("spot-commute-mode-group")!;
const spotBudgetSlider = document.getElementById("spot-budget-slider") as HTMLInputElement;
const spotBudgetValEl = document.getElementById("spot-budget-val")!;
const spotHomeTypeGroupEl = document.getElementById("spot-hometype-group")!;
const spotFiltersToggleBtn = document.getElementById("spot-filters-toggle")!;
const spotFiltersCaretEl = document.getElementById("spot-filters-caret")!;
const spotActiveSummaryEl = document.getElementById("spot-active-summary")!;
const spotFiltersDrawerEl = document.getElementById("spot-filters-drawer")!;
const spotCommuteLabelEl = document.getElementById("spot-commute-label")!;
const spotCommuteGroupEl = document.getElementById("spot-commute-group")!;
const spotTrafficFieldEl = document.getElementById("spot-traffic-field")!;
const spotTrafficGroupEl = document.getElementById("spot-traffic-group")!;
const spotRoomsGroupEl = document.getElementById("spot-rooms-group")!;
const spotSchModeGroupEl = document.getElementById("spot-schmode-group")!;
const spotTierFieldEl = document.getElementById("spot-tier-field")!;
const spotTierGroupEl = document.getElementById("spot-tier-group")!;
const spotSchTypeFieldEl = document.getElementById("spot-schtype-field")!;
const spotSchTypeGroupEl = document.getElementById("spot-schtype-group")!;
const spotSteinerToggle = document.getElementById("spot-steiner-toggle") as HTMLInputElement;
const spotAvoidGroupEl = document.getElementById("spot-avoid-group")!;
const spotTogglePrev = document.getElementById("spot-toggle-prev") as HTMLInputElement;
const spotToggleHouses = document.getElementById("spot-toggle-houses") as HTMLInputElement;
const spotToggleIncome = document.getElementById("spot-toggle-income") as HTMLInputElement;
const spotToggleAvoid = document.getElementById("spot-toggle-avoid") as HTMLInputElement;
const spotHousesTitleEl = document.getElementById("spot-houses-title")!;
const spotSavedBtn = document.getElementById("spot-saved-btn")!;
const spotSortSelect = document.getElementById("spot-sort-select") as HTMLSelectElement;
const spotHousesListEl = document.getElementById("spot-houses-list")!;

const trafficToggle = document.getElementById("traffic-toggle") as HTMLInputElement;
const trafficToggleLabel = document.getElementById("traffic-toggle-label")!;
const timePillsEl = document.getElementById("time-pills")!;
const trafficNoteEl = document.getElementById("traffic-note")!;
const metricsEl = document.getElementById("metrics")!;
const metricTotal = document.getElementById("metric-total")!;
const metricSolve = document.getElementById("metric-solve")!;
const metricContour = document.getElementById("metric-contour")!;
const metricNodes = document.getElementById("metric-nodes")!;
const metricGraph = document.getElementById("metric-graph")!;
const presetButtonsEl = document.getElementById("preset-buttons")!;
const layerPillsEl = document.getElementById("layer-pills")!;
const m2CoverageTitleEl = document.getElementById("m2-coverage-title")!;
const m2CoveragePctEl = document.getElementById("m2-coverage-pct")!;
const m2CoverageBarEl = document.getElementById("m2-coverage-bar")!;
const m2CoverageMetaEl = document.getElementById("m2-coverage-meta")!;
const m2FindBestBtn = document.getElementById("m2-find-best") as HTMLButtonElement;
const m2OptMsEl = document.getElementById("m2-opt-ms")!;
const m2ImpactCardEl = document.getElementById("m2-impact-card")!;
const m2ImpactPlaceEl = document.getElementById("m2-impact-place")!;
const m2ImpactMsEl = document.getElementById("m2-impact-ms")!;
const m2ImpactNewlyEl = document.getElementById("m2-impact-newly")!;
const m2ImpactNewlyLabelEl = document.getElementById("m2-impact-newly-label")!;
const m2ImpactImprovedEl = document.getElementById("m2-impact-improved")!;
const m2ImpactSavedEl = document.getElementById("m2-impact-saved")!;
const m2RankedWrapEl = document.getElementById("m2-ranked-wrap")!;
const m2RankedListEl = document.getElementById("m2-ranked-list")!;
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

function setMobileSheetExpanded(expanded: boolean): void {
  hudEl.classList.toggle("expanded", expanded);
  sheetToggleBtn.setAttribute("aria-expanded", String(expanded));
  sheetChevronEl.textContent = expanded ? "Map ▾" : "Browse ▴";
}

sheetToggleBtn.addEventListener("click", () => {
  setMobileSheetExpanded(!hudEl.classList.contains("expanded"));
});

const worker = new Worker(new URL("./worker/reach.worker.ts", import.meta.url), {
  type: "module",
});

function postWorker(msg: WorkerRequest): void {
  worker.postMessage(msg);
}

let appMode: AppMode = "spot";
let workerReady = false;
let m2Ready = false;
let schoolsReady = false;
let livabilityReady = false;
let requestSeq = 0;

let trafficEnabled = true;
let selectedTimeProfile: TrafficProfileId = "morning-peak";
let selectedLayer: FacilityLayerId = "hospitals";
let currentOrigin = { lat: PRESETS[0].lat, lon: PRESETS[0].lon };
let currentCandidate: { lat: number; lon: number } | null = null;
let lastQueryStartMs = 0;
let lastProbeSentMs = 0;
let facilityCounts: Record<FacilityLayerId, number> = {
  hospitals: 0,
  fire_stations: 0,
  ambulances: 0,
  aeds: 0,
};

let schoolTravelMode: SchoolTravelMode = "bike";
let schoolMaxMin = 10;
const schoolFilter: SchoolFilterOptions = {
  schoolType: "all",
  rankBy: "gpa",
  tier: "top10",
};
let currentSchoolHome = { lat: SCHOOL_AREAS[0].lat, lon: SCHOOL_AREAS[0].lon };

const spotQuery: LivabilityQuery = {
  workLat: 55.6761,
  workLon: 12.5683,
  commuteMode: "car",
  maxCommuteMin: 30,
  maxBudgetDkk: 4_500_000,
  homeType: "all",
  minRooms: 3,
  sortBy: "fit",
  schoolMode: "bike",
  schoolMaxMin: 10,
  schoolType: "all",
  schoolTier: "top25",
  steinerOnly: false,
  minAvoidKm: 2.5,
  includePrevention: true,
};
let spotShowHouses = true;
let spotShowIncome = false;
let spotShowAvoid = false;
let lastSpotHouses: ScoredHouse[] = [];
const spotHousesById = new Map<string, ScoredHouse>();
let lastSpotTotal = 0;
let lastSpotDream = 0;
let lastSpotRelaxedNote: string | null = null;
let showSavedOnly = false;
let spotVisibleLimit = 35;
let cachedAvoidDataset: AvoidAreasDataset | null = null;

const savedHouseIds = new Set<string>(
  (() => {
    try {
      return JSON.parse(localStorage.getItem("reach1s_saved") ?? "[]") as string[];
    } catch {
      return [];
    }
  })(),
);

function getEffectiveTrafficProfile(): TrafficProfileId {
  return trafficEnabled ? selectedTimeProfile : "free-flow";
}

function persistSaved(): void {
  try {
    localStorage.setItem("reach1s_saved", JSON.stringify([...savedHouseIds]));
  } catch {
    // ignore storage quota
  }
}

function syncCustomizeSummary(): void {
  const mode = spotQuery.commuteMode ?? "car";
  const isTransit = mode !== "car";
  const isSteiner = Boolean(spotQuery.steinerOnly);
  spotTrafficFieldEl.hidden = isTransit;
  spotTierFieldEl.hidden = isSteiner;
  spotSchTypeFieldEl.hidden = isSteiner;
  spotCommuteLabelEl.textContent =
    mode === "transit"
      ? "Max transit to work"
      : mode === "bike_transit"
        ? "Max bike + train to work"
        : "Max drive to work";

  const schLbl = isSteiner
    ? `Rudolf Steiner (${spotQuery.schoolMode === "walk" ? "10m walk" : "10m bike"})`
    : spotQuery.schoolMode === "walk"
      ? "Walk 10m school"
      : "Bike 10m school";
  const roomLbl = spotQuery.minRooms > 0 ? `${spotQuery.minRooms}+ rooms` : "any size";
  const modeOrTraffic = isTransit
    ? commuteModeWord(mode)
    : TRAFFIC_SUMMARY_LABELS[getEffectiveTrafficProfile()];
  spotActiveSummaryEl.textContent = `${spotQuery.maxCommuteMin}m ${modeOrTraffic} · ${schLbl} · ${roomLbl}`;
}

const driveGate = createPinGate((lat, lon) => {
  lastQueryStartMs = performance.now();
  postWorker({
    type: "query",
    requestId: ++requestSeq,
    lat,
    lon,
    thresholdsSec: THRESHOLDS_SEC,
    trafficProfileId: getEffectiveTrafficProfile(),
  });
});

const candidateGate = createPinGate((lat, lon) => {
  lastQueryStartMs = performance.now();
  postWorker({
    type: "m2-candidate",
    requestId: ++requestSeq,
    lat,
    lon,
    layerId: selectedLayer,
    trafficProfileId: getEffectiveTrafficProfile(),
  });
});

const schoolHomeGate = createPinGate((lat, lon) => {
  postWorker({
    type: "schools-home",
    requestId: ++requestSeq,
    lat,
    lon,
    travelMode: schoolTravelMode,
    maxTimeSec: schoolMaxMin * 60,
    filter: { ...schoolFilter },
  });
});

const spotGate = createPinGate((lat, lon) => {
  postWorker({
    type: "livability-spread",
    requestId: ++requestSeq,
    query: { ...spotQuery, workLat: lat, workLon: lon, savedIds: [...savedHouseIds] },
    trafficProfileId: getEffectiveTrafficProfile(),
  });
});

let schoolMoveDebounce: number | null = null;

const mapView = new MapView(
  "map",
  {
    spot: { lat: spotQuery.workLat, lon: spotQuery.workLon },
    drive: currentOrigin,
    optimizer: currentOrigin,
    schools: currentSchoolHome,
  },
  {
    onMapClick(lat, lon, hitInteractiveDot) {
      toolsDropdownEl.hidden = true;
      workSuggestionsEl.hidden = true;

      if (appMode === "spot") {
        if (hitInteractiveDot || !workerReady || !livabilityReady) return;
        postWorker({
          type: "livability-inspect",
          lat,
          lon,
          query: { ...spotQuery, savedIds: [...savedHouseIds] },
          trafficProfileId: getEffectiveTrafficProfile(),
        });
      } else if (appMode === "drive") {
        clearActivePreset();
        requestIsochrone(lat, lon, true);
      } else if (appMode === "optimizer") {
        m2RankedListEl.querySelectorAll(".ranked-item").forEach((el) => el.classList.remove("active"));
        requestM2Candidate(lat, lon, true);
      } else {
        if (hitInteractiveDot) return;
        requestSchoolHome(lat, lon, true);
      }
    },
    onMapMoveEnd() {
      if (appMode !== "schools" || !workerReady || !schoolsReady) return;
      if (schoolMoveDebounce !== null) window.clearTimeout(schoolMoveDebounce);
      schoolMoveDebounce = window.setTimeout(() => {
        schoolMoveDebounce = null;
        requestSchoolZones();
      }, 120);
    },
    onMapMouseMove(lat, lon) {
      if (!workerReady || driveGate.isBusy() || appMode !== "drive") return;
      const now = performance.now();
      if (now - lastProbeSentMs < 40) return;
      lastProbeSentMs = now;
      postWorker({ type: "probe", lat, lon });
    },
    onMapMouseOut() {
      if (appMode === "drive") probePill.hidden = true;
    },
    onMarkerDrag(mode, lat, lon, ended) {
      if (appMode !== mode) return;
      if (mode === "spot") {
        if (ended) workSearchInput.value = nearestDanishPlace(lat, lon);
        requestSpotSpread(lat, lon, false);
      } else if (mode === "schools") {
        requestSchoolHome(lat, lon, false);
      } else if (mode === "drive") {
        if (!ended) clearActivePreset();
        requestIsochrone(lat, lon, false);
      } else {
        requestM2Candidate(lat, lon, false);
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
      mapView.showPopup(
        area.lon,
        area.lat,
        `<div class="sp-title">${escapeHtml(area.n)}</div>
         <div class="sp-sub">${escapeHtml(area.k)} · ${catLbl}</div>
         <div class="sp-rows"><span>Your buffer: ${spotQuery.minAvoidKm.toFixed(1)} km</span></div>`,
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
);

function syncMapModeVisibility(): void {
  mapLegendPillEl.hidden = appMode !== "spot";
  mapView.syncMode(appMode, {
    showHouses: spotShowHouses,
    showIncome: spotShowIncome,
    showAvoid: spotShowAvoid,
    selectedLayer,
    hasCandidate: currentCandidate !== null,
  });

  if (appMode === "spot") {
    mobileLegendEl.innerHTML =
      '<span><i class="swatch" style="background:#ef4444"></i>Avoid</span><span><i class="swatch" style="background:#10b981"></i>Ideal</span>';
  } else if (appMode === "drive") {
    mobileLegendEl.innerHTML =
      '<span><i class="swatch s15"></i>15</span><span><i class="swatch s30"></i>30</span><span><i class="swatch s45"></i>45</span><span><i class="swatch s60"></i>60m</span>';
  } else if (appMode === "optimizer") {
    const cfg = FACILITY_LAYERS[selectedLayer];
    mobileLegendEl.innerHTML = `<span><i class="swatch" style="background:${cfg.color}"></i>Existing</span><span><i class="swatch s15"></i>Gain</span>`;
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

function formatFamilyDetailRows(info: {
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
  const schModeLbl = spotQuery.schoolMode === "walk" ? "walk" : "bike";
  const schKindTag = info.schoolIsSteiner
    ? "Rudolf Steiner"
    : info.schoolType === 0
      ? "Public"
      : info.schoolType === 1
        ? "Private"
        : "";
  const school = info.schoolName
    ? info.schoolIsSteiner
      ? `<strong>School:</strong> ${escapeHtml(info.schoolName)} (Rudolf Steiner) · ${Math.round(info.schoolTravelMin ?? 0)} min ${schModeLbl}`
      : `<strong>School:</strong> ${escapeHtml(info.schoolName)}${schKindTag ? ` (${schKindTag})` : ""} · GPA ${info.schoolGpa?.toFixed(1)}, ${Math.round(info.schoolTravelMin ?? 0)} min ${schModeLbl}`
    : spotQuery.steinerOnly
      ? `<strong>School:</strong> No Rudolf Steiner school within 10 min ${schModeLbl}`
      : `<strong>School:</strong> No top-ranked school within 10 min ${schModeLbl}`;
  const er = info.hospitalName
    ? `<strong>Nearest ER:</strong> ${escapeHtml(info.hospitalName)} (${Math.round(info.hospitalMin ?? 0)} min drive)`
    : `<strong>Nearest ER:</strong> 30+ min drive`;
  const greenParts: string[] = [];
  if (info.playgroundWalkMin !== null) greenParts.push(`Playground ${info.playgroundWalkMin} min walk`);
  if (info.parkWalkMin !== null) greenParts.push(`Park/green ${info.parkWalkMin} min walk`);
  const green = greenParts.length > 0 ? `<strong>Parks &amp; Play:</strong> ${greenParts.join(" · ")}` : "";
  const watch =
    info.nearestAvoidKm < spotQuery.minAvoidKm
      ? `<strong class="warn-txt">Watch-list buffer:</strong> Inside buffer (${info.nearestAvoidKm.toFixed(1)} km from ${escapeHtml(info.nearestAvoidName)})`
      : `<strong>Watch-list distance:</strong> ${info.nearestAvoidKm.toFixed(1)} km clear`;
  return { school, er, green, watch };
}

function showHousePopup(item: ScoredHouse): void {
  const h = item.house;
  const rows = formatFamilyDetailRows({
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
  const incRow = item.muniMedDisp
    ? `<strong>Area Income:</strong> ${Math.round(item.muniMedDisp / 1000)}k DKK/yr typical${item.muniAvgWage ? ` (avg salary ${Math.round(item.muniAvgWage / 1000)}k)` : ""}`
    : "";
  const boligUrl = `https://www.boligsiden.dk/adresse/${encodeURIComponent(h.id)}`;
  const fitCls = item.score >= 75 ? "pos" : item.score >= 58 ? "gold" : "";
  const isSaved = savedHouseIds.has(h.id);
  const rel = item.commuteMode !== "car" ? reliabilityInfo(item.commuteRelTier) : null;
  const transitRow = rel
    ? `<strong>Commute:</strong> Weekday AM + PM avg (${commuteModeWord(item.commuteMode)}) <span class="rel-tag ${rel.cls}">${rel.detail}</span>`
    : "";

  const container = document.createElement("div");
  container.innerHTML = `
    <div class="sp-title">${fmtDkk(h.p)} DKK · ${homeTypeLabel(h.t)}</div>
    <div class="sp-sub">${escapeHtml(h.a)}${h.k ? ` (${escapeHtml(h.k)})` : ""}<br>${h.m2} m² · ${h.r} rooms${h.lot ? ` · ${h.lot} m² garden/lot` : ""}${h.y ? ` · Built ${h.y}` : ""}${h.e ? ` · Energy ${escapeHtml(h.e)}` : ""}</div>
    <div class="sp-grid">
      <div class="sp-stat"><span class="sp-stat-lbl">Family Fit</span><span class="sp-stat-val ${fitCls}">${item.fitLabel}</span></div>
      <div class="sp-stat"><span class="sp-stat-lbl">To Work</span><span class="sp-stat-val">${Math.round(item.commuteMin)} min</span></div>
      <div class="sp-stat"><span class="sp-stat-lbl">To ER</span><span class="sp-stat-val">${item.hospitalMin !== null ? `${Math.round(item.hospitalMin)} min` : "30+m"}</span></div>
    </div>
    <div class="sp-rows">
      ${transitRow ? `<span>${transitRow}</span>` : ""}
      <span>${rows.school}</span>
      <span>${rows.er}</span>
      ${rows.green ? `<span>${rows.green}</span>` : ""}
      <span>${rows.watch}</span>
      ${incRow ? `<span>${incRow}</span>` : ""}
    </div>
    <div class="sp-actions">
      <a class="sp-link" href="${boligUrl}" target="_blank" rel="noopener noreferrer">View on Boligsiden ↗</a>
      <button type="button" class="sp-action-btn ${isSaved ? "saved" : ""}" id="popup-save-btn">${isSaved ? "♥ Saved" : "♡ Save"}</button>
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
    renderSpotHouses(lastSpotHouses, lastSpotTotal, lastSpotDream);
  });

  mapView.showPopup(h.lon, h.lat, container, 12);
}

function showNeighborhoodSnapshot(snap: NeighborhoodSnapshot): void {
  const place = snap.muniName ? `${snap.muniName} area` : nearestDanishPlace(snap.lat, snap.lon);
  const rows = formatFamilyDetailRows(snap);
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

  const container = document.createElement("div");
  container.innerHTML = `
    <div class="sp-title">${escapeHtml(place)}</div>
    <div class="sp-sub">Neighborhood Snapshot</div>
    <div class="sp-grid">
      <div class="sp-stat"><span class="sp-stat-lbl">Family Fit</span><span class="sp-stat-val ${fitCls}">${snap.fitLabel}</span></div>
      <div class="sp-stat"><span class="sp-stat-lbl">To Work</span><span class="sp-stat-val">${commStr}</span></div>
      <div class="sp-stat"><span class="sp-stat-lbl">To ER</span><span class="sp-stat-val">${snap.hospitalMin !== null ? `${Math.round(snap.hospitalMin)} min` : "30+m"}</span></div>
    </div>
    <div class="sp-rows">
      ${transitRow ? `<span>${transitRow}</span>` : ""}
      <span>${rows.school}</span>
      <span>${rows.er}</span>
      ${rows.green ? `<span>${rows.green}</span>` : ""}
      <span><strong>Homes nearby:</strong> ${priceStr}</span>
      <span>${rows.watch}</span>
      ${snap.muniMedDisp ? `<span><strong>Area income:</strong> ${Math.round(snap.muniMedDisp / 1000)}k DKK/yr typical</span>` : ""}
    </div>
    <div class="sp-actions">
      <button type="button" class="sp-action-btn purple" id="popup-set-work-btn">Move Work Pin Here</button>
    </div>
  `;

  container.querySelector("#popup-set-work-btn")?.addEventListener("click", () => {
    workSearchInput.value = place;
    mapView.closePopup();
    requestSpotSpread(snap.lat, snap.lon, true);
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
  spotSavedBtn.hidden = n === 0 && !showSavedOnly;
  spotSavedBtn.textContent = `Saved (${n})`;
  spotSavedBtn.classList.toggle("active", showSavedOnly);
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

  const pool = showSavedOnly ? houses.filter((x) => savedHouseIds.has(x.house.id)) : houses;
  const displayed = pool.slice(0, spotVisibleLimit);
  const budgetLbl = `${fmtDkk(spotQuery.maxBudgetDkk)} DKK`;

  spotHousesTitleEl.textContent = showSavedOnly
    ? `${pool.length} saved homes`
    : relaxedNote
      ? `${matchingTotal.toLocaleString()} next-best homes`
      : dreamCount > 0
        ? `${dreamCount.toLocaleString()} great family homes`
        : `${matchingTotal.toLocaleString()} homes under ${fmtDkk(spotQuery.maxBudgetDkk)}`;

  if (appMode === "spot") {
    const mobileCount = relaxedNote ? matchingTotal : dreamCount > 0 ? dreamCount : matchingTotal;
    mobileLatencyEl.textContent = `${mobileCount} ${mobileCount === 1 ? "home" : "homes"}`;
    sheetSummaryEl.textContent = relaxedNote
      ? `${budgetLbl} · ${matchingTotal} next-best ${matchingTotal === 1 ? "home" : "homes"}`
      : `${budgetLbl} · ${dreamCount > 0 ? `${dreamCount} great family ${dreamCount === 1 ? "home" : "homes"}` : `${matchingTotal} matching ${matchingTotal === 1 ? "home" : "homes"}`}`;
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
      : `No matching homes under ${budgetLbl} within ${spotQuery.maxCommuteMin} min of work. Try raising your budget, commute time, or opening Filters & Map.`;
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
      chips.push(`<span class="info-chip good">${Math.round(item.commuteMin)}m to work</span>`);
    } else {
      chips.push(
        `<span class="info-chip good">${Math.round(item.commuteMin)}m ${commuteModeWord(item.commuteMode)}</span>`,
      );
      const rel = reliabilityInfo(item.commuteRelTier);
      if (rel) chips.push(`<span class="info-chip ${rel.cls}">${rel.short}</span>`);
    }
    if (item.bestSchoolName) {
      const schTag = item.bestSchoolIsSteiner
        ? `${escapeHtml(item.bestSchoolName)} (Steiner)`
        : `${escapeHtml(item.bestSchoolName)} (${item.bestSchoolGpa?.toFixed(1)})`;
      chips.push(
        `<span class="info-chip good">${Math.round(item.schoolTravelMin ?? 0)}m ${schModeLbl} · ${schTag}</span>`,
      );
    }
    if (item.hospitalMin !== null && item.hospitalMin <= 20) {
      chips.push(`<span class="info-chip">${Math.round(item.hospitalMin)}m to ER</span>`);
    }
    if (item.playgroundWalkMin !== null && item.playgroundWalkMin <= 8) {
      chips.push(`<span class="info-chip">${item.playgroundWalkMin}m playground</span>`);
    } else if (item.parkWalkMin !== null && item.parkWalkMin <= 10) {
      chips.push(`<span class="info-chip">${item.parkWalkMin}m park</span>`);
    }

    card.innerHTML = `
      <div class="home-card-top">
        <div class="home-price-row">
          <span class="home-price">${fmtDkk(h.p)} DKK</span>
          <span class="home-type-tag">${homeTypeLabel(h.t)}</span>
        </div>
        <div class="home-card-actions">
          <span class="fit-pill ${fitCls}">${item.fitLabel}</span>
          <button type="button" class="heart-btn ${isSaved ? "saved" : ""}" aria-label="Save home">${isSaved ? "♥" : "♡"}</button>
        </div>
      </div>
      <div class="home-addr">${escapeHtml(h.a)}</div>
      <div class="home-specs">${h.m2} m² · ${h.r} rooms${h.k ? ` · ${escapeHtml(h.k)}` : ""}</div>
      <div class="home-chips">${chips.join("")}</div>
    `;

    card.querySelector(".heart-btn")?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (savedHouseIds.has(h.id)) savedHouseIds.delete(h.id);
      else savedHouseIds.add(h.id);
      persistSaved();
      renderSpotHouses(lastSpotHouses, lastSpotTotal, lastSpotDream);
    });

    const openHome = () => {
      mapView.easeTo(h.lon, h.lat, 12.8, 450, true);
      showHousePopup(item);
      if (isMobileViewport()) setMobileSheetExpanded(false);
    };
    card.addEventListener("click", openHome);
    card.addEventListener("keydown", (ev) => {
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

function requestIsochrone(lat: number, lon: number, moveMarker = true): void {
  currentOrigin = { lat, lon };
  if (moveMarker) mapView.setMarkerPosition("drive", lat, lon, appMode === "drive");
  driveGate.send(lat, lon, workerReady);
}

function requestM2Baseline(): void {
  if (!workerReady || !m2Ready) return;
  const cfg = FACILITY_LAYERS[selectedLayer];
  m2CoverageTitleEl.textContent = `${cfg.label} (≤ ${cfg.targetSec / 60} min)`;
  m2CoverageMetaEl.textContent = "Computing national baseline…";
  postWorker({
    type: "m2-baseline",
    requestId: ++requestSeq,
    layerId: selectedLayer,
    trafficProfileId: getEffectiveTrafficProfile(),
  });
}

function requestM2Candidate(lat: number, lon: number, moveMarker = true): void {
  currentCandidate = { lat, lon };
  if (moveMarker) mapView.setMarkerPosition("optimizer", lat, lon, appMode === "optimizer");
  if (!workerReady || !m2Ready) return;
  candidateGate.send(lat, lon, true);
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
  postWorker({
    type: "schools-zones",
    requestId: ++requestSeq,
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

function renderImpactCard(impact: CandidateImpact, roundTripMs: number): void {
  const cfg = FACILITY_LAYERS[selectedLayer];
  m2ImpactCardEl.hidden = false;
  m2ImpactPlaceEl.textContent = nearestDanishPlace(impact.lat, impact.lon);
  m2ImpactMsEl.textContent = `${roundTripMs.toFixed(0)} ms`;
  m2ImpactNewlyEl.textContent = `+${fmtPop(impact.newlyCoveredPop)}`;
  m2ImpactNewlyLabelEl.textContent = `newly ≤ ${cfg.targetSec / 60} min (→ ${impact.newCoveragePct.toFixed(1)}%)`;
  m2ImpactImprovedEl.textContent = `${fmtPop(impact.improvedPop)} people`;
  m2ImpactSavedEl.textContent =
    impact.improvedPop > 0 ? `-${impact.avgTimeSavedMin.toFixed(1)} min` : "0.0 min";
  mapView.setGeoJson(
    "m2-gain",
    impact.gainGeojson ? (impact.gainGeojson as unknown as GeoJSON.FeatureCollection) : null,
  );
}

function renderRankedSites(sites: RankedSite[], activeRank = 1): void {
  mapView.setRankedPins(sites, selectRankedSite);
  m2RankedListEl.innerHTML = "";
  if (sites.length === 0) {
    m2RankedWrapEl.hidden = true;
    return;
  }
  m2RankedWrapEl.hidden = false;
  for (const s of sites) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = s.rank === activeRank ? "ranked-item active" : "ranked-item";
    btn.dataset.rank = String(s.rank);
    btn.innerHTML = `
      <span class="rank-badge">${s.rank}</span>
      <span class="rank-body">
        <span class="rank-name">${nearestDanishPlace(s.lat, s.lon)}</span>
        <span class="rank-sub">${fmtPop(s.improvedPop)} faster · avg -${s.avgTimeSavedMin.toFixed(1)}m</span>
      </span>
      <span class="rank-gain">+${fmtPop(s.newlyCoveredPop)}</span>
    `;
    btn.addEventListener("click", () => selectRankedSite(s));
    m2RankedListEl.appendChild(btn);
  }
}

function selectRankedSite(site: RankedSite): void {
  m2RankedListEl.querySelectorAll<HTMLButtonElement>(".ranked-item").forEach((el) => {
    el.classList.toggle("active", el.dataset.rank === String(site.rank));
  });
  mapView.easeTo(site.lon, site.lat, 9.2, 450, true);
  requestM2Candidate(site.lat, site.lon, true);
  if (isMobileViewport()) setMobileSheetExpanded(false);
}

worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
  const msg = event.data;

  if (msg.type === "progress") {
    const pct = Math.min(100, Math.round((msg.loadedBytes / msg.totalBytes) * 100));
    statusText.textContent = `Loading Denmark map… ${pct}%`;
    mobileLatencyEl.textContent = `${pct}%`;
    return;
  }

  if (msg.type === "ready") {
    workerReady = true;
    m2Ready = msg.m2Ready;
    schoolsReady = msg.schoolsReady;
    livabilityReady = msg.livabilityReady;
    facilityCounts = msg.facilityCounts;
    spinner.hidden = true;
    loadingToastEl.hidden = true;
    metricGraph.textContent = `${(msg.nodeCount / 1000).toFixed(0)}k nodes`;
    metricsEl.hidden = false;
    renderLayerPills();

    cachedAvoidDataset = msg.avoidAreas;
    if (msg.incomeGeojson) {
      mapView.setGeoJson("spot-income", msg.incomeGeojson as unknown as GeoJSON.FeatureCollection);
    }
    refreshAvoidLayers();
    syncMapModeVisibility();

    if (appMode === "spot") {
      requestSpotSpread(spotQuery.workLat, spotQuery.workLon, true);
    } else if (appMode === "drive") {
      requestIsochrone(currentOrigin.lat, currentOrigin.lon);
    } else if (appMode === "optimizer") {
      requestM2Baseline();
    } else {
      requestSchoolZones();
      requestSchoolHome(currentSchoolHome.lat, currentSchoolHome.lon, true);
    }
    return;
  }

  if (msg.type === "error") {
    driveGate.reset();
    candidateGate.reset();
    spotGate.reset();
    schoolHomeGate.reset();
    spinner.hidden = true;
    loadingToastEl.hidden = false;
    loadingToastEl.classList.add("error");
    statusText.textContent = `Something went wrong: ${msg.message}`;
    return;
  }

  if (msg.type === "result") {
    const roundTripMs = performance.now() - lastQueryStartMs;
    if (msg.geojson && msg.snap) {
      mapView.setGeoJson("isochrones", msg.geojson as unknown as GeoJSON.FeatureCollection);
      metricTotal.textContent = `${roundTripMs.toFixed(0)} ms`;
      metricSolve.textContent = `${msg.stats.solveMs.toFixed(1)} ms`;
      metricContour.textContent = `${msg.stats.contourMs.toFixed(1)} ms`;
      metricNodes.textContent = msg.stats.settledNodes.toLocaleString();
      if (appMode === "drive") mobileLatencyEl.textContent = `${roundTripMs.toFixed(0)} ms`;
    } else {
      mapView.setGeoJson("isochrones", null);
    }
    driveGate.finish(appMode === "drive");
    return;
  }

  if (msg.type === "probe") {
    if (appMode === "drive" && msg.travelTimeSec !== null) {
      probePill.hidden = false;
      probeText.textContent = `${Math.round(msg.travelTimeSec / 60)} min drive from pin`;
    } else {
      probePill.hidden = true;
    }
    return;
  }

  if (msg.type === "m2-baseline") {
    const s = msg.stats;
    mapView.setGeoJson("m2-baseline", msg.baselineGeojson as unknown as GeoJSON.FeatureCollection);
    mapView.setGeoJson("m2-facilities", msg.facilitiesGeojson);
    syncMapModeVisibility();
    m2CoverageTitleEl.textContent = `${FACILITY_LAYERS[s.layerId].label} (≤ ${s.targetMin} min)`;
    m2CoveragePctEl.textContent = `${s.coveragePct.toFixed(1)}%`;
    m2CoverageBarEl.style.width = `${Math.min(100, s.coveragePct).toFixed(1)}%`;
    m2CoverageMetaEl.textContent = `${fmtPop(s.coveredPopulation)} / ${fmtPop(s.totalPopulation)} residents · avg ${s.avgAccessMin.toFixed(1)} min`;
    if (appMode === "optimizer") {
      mobileLatencyEl.textContent = `${s.coveragePct.toFixed(1)}%`;
      sheetSummaryEl.textContent = `${FACILITY_LAYERS[s.layerId].label} · ${s.coveragePct.toFixed(1)}% covered`;
    }
    if (currentCandidate) requestM2Candidate(currentCandidate.lat, currentCandidate.lon, false);
    return;
  }

  if (msg.type === "m2-candidate") {
    const roundTripMs = performance.now() - lastQueryStartMs;
    if (msg.impact) {
      renderImpactCard(msg.impact, roundTripMs);
    } else {
      mapView.setGeoJson("m2-gain", null);
      m2ImpactCardEl.hidden = true;
    }
    candidateGate.finish(appMode === "optimizer");
    return;
  }

  if (msg.type === "m2-optimize") {
    const opt = msg.result;
    m2FindBestBtn.disabled = false;
    m2OptMsEl.textContent = `${opt.evaluatedCandidates} sites checked`;
    renderRankedSites(opt.sites, 1);
    if (opt.topSiteImpact) {
      const top = opt.topSiteImpact;
      currentCandidate = { lat: top.lat, lon: top.lon };
      mapView.setMarkerPosition("optimizer", top.lat, top.lon, appMode === "optimizer");
      renderImpactCard(top, opt.elapsedMs);
      mapView.easeTo(top.lon, top.lat, 9.0, 550);
    }
    return;
  }

  if (msg.type === "schools-zones") {
    const res = msg.result;
    mapView.setGeoJson("schools-zones", res.zonesGeojson as unknown as GeoJSON.FeatureCollection);
    mapView.setGeoJson("schools-points", res.schoolsGeojson);
    syncMapModeVisibility();
    const modeWord = msg.travelMode === "walk" ? "walk" : "bike";
    schoolZoneSummaryEl.textContent = `${res.qualifyingCount.toLocaleString()} highlighted schools · ≤ ${Math.round(msg.maxTimeSec / 60)} min ${modeWord} zones`;
    return;
  }

  if (msg.type === "schools-home") {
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
      features: res.topHouses.slice(0, 260).map((item) => ({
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

function setAppMode(mode: AppMode): void {
  toolsDropdownEl.hidden = true;
  toolsMenuBtn.setAttribute("aria-expanded", "false");
  if (appMode === mode) return;
  appMode = mode;

  hudSubtitleEl.textContent = MODE_SUBTITLES[mode];
  toolsDropdownEl.querySelectorAll<HTMLButtonElement>(".tools-item").forEach((el) => {
    el.classList.toggle("active", el.dataset.mode === mode);
  });

  panelSpotEl.hidden = mode !== "spot";
  panelSchoolsEl.hidden = mode !== "schools";
  panelDriveEl.hidden = mode !== "drive";
  panelOptEl.hidden = mode !== "optimizer";
  trafficPanelEl.hidden = mode === "spot" || mode === "schools";
  probePill.hidden = true;

  syncMapModeVisibility();
  syncTrafficUi();

  if (mode === "spot") {
    mapView.easeTo(spotQuery.workLon, spotQuery.workLat, isMobileViewport() ? 9.0 : 9.7, 500);
    requestSpotSpread(spotQuery.workLat, spotQuery.workLon, true);
  } else if (mode === "drive") {
    requestIsochrone(currentOrigin.lat, currentOrigin.lon, true);
  } else if (mode === "optimizer") {
    mapView.easeTo(10.6, 55.95, isMobileViewport() ? 6.1 : 6.9, 550);
    requestM2Baseline();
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
  if (!btn?.dataset.mode) return;
  setAppMode(btn.dataset.mode as AppMode);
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

function renderWorkSuggestions(query: string): void {
  const q = query.trim().toLowerCase();
  const matches = q
    ? DANISH_WORK_HUBS.filter(([name]) => name.toLowerCase().includes(q)).slice(0, 8)
    : DANISH_WORK_HUBS.slice(0, 8);

  workSuggestionsEl.innerHTML = "";
  if (matches.length === 0) {
    const note = document.createElement("div");
    note.className = "work-sug-empty";
    note.textContent = "Not in quick list — drag the purple W pin or tap any spot on the map to set work there.";
    workSuggestionsEl.appendChild(note);
    workSuggestionsEl.hidden = false;
    return;
  }
  for (const [name, lat, lon] of matches) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "work-sug-item";
    btn.textContent = name;
    btn.addEventListener("click", () => {
      workSearchInput.value = name;
      workSuggestionsEl.hidden = true;
      mapView.easeTo(lon, lat, isMobileViewport() ? 9.1 : 9.7, 500);
      requestSpotSpread(lat, lon, true);
    });
    workSuggestionsEl.appendChild(btn);
  }
  workSuggestionsEl.hidden = false;
}

workSearchInput.addEventListener("focus", () => {
  workSearchInput.select();
  renderWorkSuggestions("");
});
workSearchInput.addEventListener("input", () => {
  renderWorkSuggestions(workSearchInput.value);
});
workSearchInput.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") {
    workSuggestionsEl.querySelector<HTMLButtonElement>(".work-sug-item")?.click();
  } else if (ev.key === "Escape") {
    workSuggestionsEl.hidden = true;
  }
});

spotFiltersToggleBtn.addEventListener("click", () => {
  const open = spotFiltersDrawerEl.hidden;
  spotFiltersDrawerEl.hidden = !open;
  spotFiltersToggleBtn.setAttribute("aria-expanded", String(open));
  spotFiltersCaretEl.textContent = open ? "Hide ▴" : "Filters & Map ▾";
});

const refreshSpot = () => requestSpotSpread(spotQuery.workLat, spotQuery.workLon, false);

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
  if (v === "free-flow") {
    trafficEnabled = false;
  } else {
    trafficEnabled = true;
    selectedTimeProfile = v as TrafficProfileId;
  }
  trafficToggle.checked = trafficEnabled;
  syncTrafficUi();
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
  refreshSpot();
});

spotSortSelect.addEventListener("change", () => {
  spotQuery.sortBy = spotSortSelect.value as HomeSortBy;
  refreshSpot();
});

spotSavedBtn.addEventListener("click", () => {
  showSavedOnly = !showSavedOnly;
  renderSpotHouses(lastSpotHouses, lastSpotTotal, lastSpotDream);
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
});

spotToggleIncome.addEventListener("change", () => {
  spotShowIncome = spotToggleIncome.checked;
  if (!spotShowIncome) probePill.hidden = true;
  syncMapModeVisibility();
});

spotToggleAvoid.addEventListener("change", () => {
  spotShowAvoid = spotToggleAvoid.checked;
  syncMapModeVisibility();
});

const refreshSchools = () => {
  requestSchoolZones();
  requestSchoolHome(currentSchoolHome.lat, currentSchoolHome.lon, false);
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
    schoolCityButtonsEl.querySelectorAll(".preset-btn").forEach((el) => el.classList.remove("active"));
    btn.classList.add("active");
    mapView.easeTo(area.lon, area.lat, isMobileViewport() ? area.zoom - 0.5 : area.zoom, 500);
    requestSchoolHome(area.lat, area.lon, true);
    if (isMobileViewport()) setMobileSheetExpanded(false);
  });
  schoolCityButtonsEl.appendChild(btn);
});

function renderLayerPills(): void {
  layerPillsEl.innerHTML = "";
  const order: FacilityLayerId[] = ["hospitals", "fire_stations", "ambulances", "aeds"];
  for (const id of order) {
    const cfg = FACILITY_LAYERS[id];
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = id === selectedLayer ? "layer-pill active" : "layer-pill";
    const cnt = facilityCounts[id];
    const cntLabel = cnt >= 1000 ? `${(cnt / 1000).toFixed(1)}k` : String(cnt);
    btn.innerHTML = `<span>${cfg.shortLabel}</span><span class="layer-count">${cntLabel}</span>`;
    btn.addEventListener("click", () => {
      if (selectedLayer === id) return;
      selectedLayer = id;
      currentCandidate = null;
      mapView.removeMarker("optimizer");
      mapView.setGeoJson("m2-gain", null);
      m2ImpactCardEl.hidden = true;
      renderRankedSites([]);
      renderLayerPills();
      syncMapModeVisibility();
      requestM2Baseline();
    });
    layerPillsEl.appendChild(btn);
  }
}
renderLayerPills();

m2FindBestBtn.addEventListener("click", () => {
  if (!workerReady || !m2Ready) return;
  m2FindBestBtn.disabled = true;
  m2OptMsEl.textContent = "Searching…";
  postWorker({
    type: "m2-optimize",
    requestId: ++requestSeq,
    layerId: selectedLayer,
    trafficProfileId: getEffectiveTrafficProfile(),
  });
});

function clearActivePreset(): void {
  presetButtonsEl.querySelectorAll(".preset-btn").forEach((el) => el.classList.remove("active"));
}

PRESETS.forEach((city, idx) => {
  const btn = document.createElement("button");
  btn.className = idx === 0 ? "preset-btn active" : "preset-btn";
  btn.textContent = city.name;
  btn.addEventListener("click", () => {
    clearActivePreset();
    btn.classList.add("active");
    mapView.easeTo(city.lon, city.lat, isMobileViewport() ? city.zoom - 0.6 : city.zoom, 500);
    requestIsochrone(city.lat, city.lon, true);
    if (isMobileViewport()) setMobileSheetExpanded(false);
  });
  presetButtonsEl.appendChild(btn);
});

function syncTrafficUi(): void {
  const effectiveId = getEffectiveTrafficProfile();
  const meta = TRAFFIC_PROFILES.find((p) => p.id === effectiveId)!;
  trafficToggleLabel.textContent = trafficEnabled ? "On" : "Off";
  trafficNoteEl.textContent = trafficEnabled
    ? `${meta.label} (${meta.window})`
    : "Traffic off · Uncongested estimate";

  timePillsEl.querySelectorAll<HTMLButtonElement>(".time-pill").forEach((btn) => {
    const id = btn.dataset.profileId as TrafficProfileId;
    btn.disabled = !trafficEnabled;
    btn.classList.toggle("active", trafficEnabled && id === selectedTimeProfile);
  });
}

function rerunActiveTrafficMode(): void {
  if (appMode === "drive") {
    requestIsochrone(currentOrigin.lat, currentOrigin.lon, false);
  } else if (appMode === "optimizer") {
    renderRankedSites([]);
    requestM2Baseline();
  }
}

TRAFFIC_PROFILES.forEach((profile) => {
  const btn = document.createElement("button");
  const isPeak = profile.id === "morning-peak" || profile.id === "evening-peak";
  btn.className = isPeak ? "time-pill peak" : "time-pill";
  btn.dataset.profileId = profile.id;
  btn.textContent = profile.shortLabel;
  btn.addEventListener("click", () => {
    selectedTimeProfile = profile.id;
    trafficEnabled = true;
    trafficToggle.checked = true;
    syncTrafficUi();
    rerunActiveTrafficMode();
  });
  timePillsEl.appendChild(btn);
});

trafficToggle.addEventListener("change", () => {
  trafficEnabled = trafficToggle.checked;
  syncTrafficUi();
  rerunActiveTrafficMode();
});

syncTrafficUi();
syncCustomizeSummary();
postWorker({ type: "init", ...DATA_URLS });
