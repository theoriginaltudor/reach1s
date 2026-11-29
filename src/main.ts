import maplibregl from "maplibre-gl";
import "./style.css";
import { TRAFFIC_PROFILES, type TrafficProfileId } from "./engine/traffic.ts";
import {
  FACILITY_LAYERS,
  type FacilityLayerId,
  type RankedSite,
  type CandidateImpact,
} from "./engine/optimizer.ts";
import type {
  SchoolTravelMode,
  SchoolTypeFilter,
  SchoolRankMetric,
  SchoolTierFilter,
  SchoolRecord,
  ReachableSchool,
} from "./engine/schools.ts";
import type {
  AvoidAreasDataset,
  HomeSortBy,
  HomeTypeFilter,
  IncomeDataset,
  NeighborhoodSnapshot,
  ScoredHouse,
} from "./engine/livability.ts";
import type { CommuteMode, TransitReliabilityTier } from "./engine/transit.ts";
import type { WorkerRequest, WorkerResponse } from "./worker/reach.worker.ts";

const GRAPH_URL = "/data/denmark-car.bin";
const POP_URL = "/data/denmark-pop.bin";
const FACILITIES_URL = "/data/denmark-facilities.json";
const SCHOOLS_URL = "/data/denmark-schools.json";
const INCOME_URL = "/data/denmark-income.geojson";
const AVOID_URL = "/data/denmark-avoid-areas.json";
const HOUSES_URL = "/data/denmark-houses.json";
const GREEN_URL = "/data/denmark-green.bin";
const TRANSIT_URL = "/data/denmark-transit.bin";
const THRESHOLDS_SEC = [900, 1800, 2700, 3600];

type AppMode = "spot" | "schools" | "drive" | "optimizer";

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

// Instant zero-network Danish work hub & city search directory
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

function nearestDanishPlace(lat: number, lon: number): string {
  let best = "Denmark";
  let bestDist = Infinity;
  const cosLat = Math.cos((lat * Math.PI) / 180);
  for (const [name, la, lo] of DANISH_WORK_HUBS) {
    const d = Math.hypot((la - lat) * 111.32, (lo - lon) * 111.32 * cosLat);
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

// DOM refs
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

// Tools dropdown menu
const toolsMenuBtn = document.getElementById("tools-menu-btn")!;
const toolsDropdownEl = document.getElementById("tools-dropdown")!;

// Panels
const panelSpotEl = document.getElementById("panel-spot")!;
const panelSchoolsEl = document.getElementById("panel-schools")!;
const panelDriveEl = document.getElementById("panel-drive")!;
const panelOptEl = document.getElementById("panel-optimizer")!;
const trafficPanelEl = document.getElementById("traffic-panel")!;

// Family Home Finder DOM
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

// Secondary tools DOM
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

const isMobileViewport = () => window.matchMedia("(max-width: 720px)").matches;
const getEasePadding = () =>
  isMobileViewport()
    ? { top: 56, bottom: 90, left: 16, right: 16 }
    : { top: 24, bottom: 24, left: 372, right: 24 };

function setMobileSheetExpanded(expanded: boolean): void {
  hudEl.classList.toggle("expanded", expanded);
  sheetToggleBtn.setAttribute("aria-expanded", String(expanded));
  sheetChevronEl.textContent = expanded ? "Map ▾" : "Browse ▴";
}

sheetToggleBtn.addEventListener("click", () => {
  setMobileSheetExpanded(!hudEl.classList.contains("expanded"));
});

// Initialize MapLibre
const map = new maplibregl.Map({
  container: "map",
  center: isMobileViewport() ? [12.48, 55.7] : [12.38, 55.7],
  zoom: isMobileViewport() ? 9.1 : 9.7,
  style: "https://tiles.openfreemap.org/styles/positron",
});

map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

// Markers
const markerEl = document.createElement("div");
markerEl.className = "origin-marker";
const originMarker = new maplibregl.Marker({ element: markerEl, draggable: true }).setLngLat([
  PRESETS[0].lon,
  PRESETS[0].lat,
]);

const candEl = document.createElement("div");
candEl.className = "candidate-marker";
const candidateMarker = new maplibregl.Marker({ element: candEl, draggable: true });
let candidateMarkerAttached = false;
let optPinMarkers: maplibregl.Marker[] = [];

const homeEl = document.createElement("div");
homeEl.className = "home-marker";
const homeMarker = new maplibregl.Marker({ element: homeEl, draggable: true });
let homeMarkerAttached = false;

const workEl = document.createElement("div");
workEl.className = "work-marker";
const workMarker = new maplibregl.Marker({ element: workEl, draggable: true })
  .setLngLat([12.5683, 55.6761])
  .addTo(map);
let workMarkerAttached = true;

let activePopup: maplibregl.Popup | null = null;
const spotCanvas = document.createElement("canvas");
const TRANSPARENT_1PX =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const EMPTY_FC: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

const worker = new Worker(new URL("./worker/reach.worker.ts", import.meta.url), {
  type: "module",
});

// App State (Sensible family defaults!)
let appMode: AppMode = "spot";
let workerReady = false;
let m2Ready = false;
let schoolsReady = false;
let livabilityReady = false;
let mapLoaded = false;
let requestSeq = 0;
let inFlight = false;
let currentOrigin = { lat: PRESETS[0].lat, lon: PRESETS[0].lon };
let trafficEnabled = true;
let selectedTimeProfile: TrafficProfileId = "morning-peak"; // Realistic 08:00 rush-hour default!
let selectedLayer: FacilityLayerId = "hospitals";
let currentCandidate: { lat: number; lon: number } | null = null;
let queuedOrigin: { lat: number; lon: number } | null = null;
let queuedCandidate: { lat: number; lon: number } | null = null;
let queuedSchoolHome: { lat: number; lon: number } | null = null;

// Schools Explorer state
let schoolTravelMode: SchoolTravelMode = "bike";
let schoolMaxMin = 10;
let schoolTypeFilter: SchoolTypeFilter = "all";
let schoolRankBy: SchoolRankMetric = "gpa";
let schoolTierFilter: SchoolTierFilter = "top10";
let currentSchoolHome = { lat: SCHOOL_AREAS[0].lat, lon: SCHOOL_AREAS[0].lon };
let schoolHomeInFlight = false;

// Family Home Finder state (Sensible family defaults: 4.5M DKK, 30m rush, 3+ rooms, Bike 10m school, clean map)
let currentWork = { lat: 55.6761, lon: 12.5683 };
let spotCommuteMode: CommuteMode = "car";
let spotMaxCommuteMin = 30;
let spotMaxBudgetDkk = 4_500_000;
let spotHomeType: HomeTypeFilter = "all";
let spotMinRooms = 3;
let spotSortBy: HomeSortBy = "fit";
let spotSchoolMode: SchoolTravelMode = "bike";
let spotSchoolTier: SchoolTierFilter = "top25";
let spotSchoolType: SchoolTypeFilter = "all";
let spotSteinerOnly = false;
let spotMinAvoidKm = 2.5;
let spotIncludePrev = true;
let spotShowHouses = true;
let spotShowIncome = false;
let spotShowAvoid = false; // Clean map by default; red tint already shows watch-list areas
let spotInFlight = false;
let queuedWork: { lat: number; lon: number } | null = null;
let lastSpotHouses: ScoredHouse[] = [];
let lastSpotTotal = 0;
let lastSpotDream = 0;
let lastSpotRelaxedNote: string | null = null;
let showSavedOnly = false;
let spotVisibleLimit = 35;
const savedHouseIds = new Set<string>(
  (() => {
    try {
      return JSON.parse(localStorage.getItem("reach1s_saved") ?? "[]") as string[];
    } catch {
      return [];
    }
  })(),
);

let cachedAvoidDataset: AvoidAreasDataset | null = null;
let cachedIncomeDataset: IncomeDataset | null = null;
let pendingDriveGeojson: GeoJSON.FeatureCollection | null = null;
let pendingSpotRaster: {
  url: string;
  coords: [[number, number], [number, number], [number, number], [number, number]];
} | null = null;
let lastQueryStartMs = 0;
let lastProbeSentMs = 0;
let facilityCounts: Record<FacilityLayerId, number> = {
  hospitals: 0,
  fire_stations: 0,
  ambulances: 0,
  aeds: 0,
};

function getEffectiveTrafficProfile(): TrafficProfileId {
  return trafficEnabled ? selectedTimeProfile : "free-flow";
}

function postWorker(msg: WorkerRequest): void {
  worker.postMessage(msg);
}

function persistSaved(): void {
  try {
    localStorage.setItem("reach1s_saved", JSON.stringify([...savedHouseIds]));
  } catch {
    // ignore storage quota
  }
}

function reliabilityInfo(tier: TransitReliabilityTier): {
  short: string;
  detail: string;
  cls: string;
} | null {
  if (tier === 3) {
    return { short: "Reliable", detail: "Reliable (Metro / S-tog)", cls: "rel-high" };
  }
  if (tier === 2) {
    return { short: "Usually on time", detail: "Usually on time (Bus / Letbane)", cls: "rel-mid" };
  }
  if (tier === 1) {
    return { short: "Delays common", detail: "Delays common (DSB Regional / IC)", cls: "rel-low" };
  }
  return null;
}

function commuteModeWord(mode: CommuteMode): string {
  return mode === "transit" ? "transit" : mode === "bike_transit" ? "bike+train" : "drive";
}

function syncCustomizeSummary(): void {
  const isTransit = spotCommuteMode !== "car";
  spotTrafficFieldEl.hidden = isTransit;
  spotTierFieldEl.hidden = spotSteinerOnly;
  spotSchTypeFieldEl.hidden = spotSteinerOnly;
  spotCommuteLabelEl.textContent =
    spotCommuteMode === "transit"
      ? "Max transit to work"
      : spotCommuteMode === "bike_transit"
        ? "Max bike + train to work"
        : "Max drive to work";

  const schLbl = spotSteinerOnly
    ? `Rudolf Steiner (${spotSchoolMode === "walk" ? "10m walk" : "10m bike"})`
    : spotSchoolMode === "walk"
      ? "Walk 10m school"
      : "Bike 10m school";
  const roomLbl = spotMinRooms > 0 ? `${spotMinRooms}+ rooms` : "any size";
  if (isTransit) {
    const modeLbl = spotCommuteMode === "transit" ? "transit" : "bike+train";
    spotActiveSummaryEl.textContent = `${spotMaxCommuteMin}m ${modeLbl} · ${schLbl} · ${roomLbl}`;
  } else {
    const trMap: Record<TrafficProfileId, string> = {
      "morning-peak": "08:00 rush",
      midday: "midday",
      "evening-peak": "16:30 rush",
      evening: "evening",
      "free-flow": "no traffic",
    };
    const trLbl = trMap[getEffectiveTrafficProfile()];
    spotActiveSummaryEl.textContent = `${spotMaxCommuteMin}m ${trLbl} · ${schLbl} · ${roomLbl}`;
  }
}

function ensureMapLayers(): void {
  if (map.getSource("isochrones")) return;
  const firstSymbolId = map.getStyle().layers?.find((l) => l.type === "symbol")?.id;

  // 1. Drive Isochrones
  map.addSource("isochrones", { type: "geojson", data: EMPTY_FC });
  map.addLayer(
    {
      id: "isochrone-fill",
      type: "fill",
      source: "isochrones",
      layout: { visibility: "none" },
      paint: {
        "fill-color": [
          "match",
          ["get", "thresholdMin"],
          15, "#10b981",
          30, "#06b6d4",
          45, "#3b82f6",
          60, "#6366f1",
          "#6366f1",
        ],
        "fill-opacity": [
          "match",
          ["get", "thresholdMin"],
          15, 0.3,
          30, 0.22,
          45, 0.17,
          60, 0.14,
          0.14,
        ],
      },
    },
    firstSymbolId,
  );
  map.addLayer(
    {
      id: "isochrone-outline",
      type: "line",
      source: "isochrones",
      layout: { visibility: "none" },
      paint: {
        "line-color": [
          "match",
          ["get", "thresholdMin"],
          15, "#059669",
          30, "#0891b2",
          45, "#2563eb",
          60, "#4f46e5",
          "#4f46e5",
        ],
        "line-width": 1.6,
        "line-opacity": 0.85,
      },
    },
    firstSymbolId,
  );

  // 2. Optimizer Layers
  map.addSource("m2-baseline", { type: "geojson", data: EMPTY_FC });
  map.addLayer(
    {
      id: "m2-baseline-fill",
      type: "fill",
      source: "m2-baseline",
      layout: { visibility: "none" },
      paint: { "fill-color": "#3b82f6", "fill-opacity": 0.11 },
    },
    firstSymbolId,
  );
  map.addLayer(
    {
      id: "m2-baseline-outline",
      type: "line",
      source: "m2-baseline",
      layout: { visibility: "none" },
      paint: { "line-color": "#60a5fa", "line-width": 1.1, "line-opacity": 0.55 },
    },
    firstSymbolId,
  );

  map.addSource("m2-gain", { type: "geojson", data: EMPTY_FC });
  map.addLayer(
    {
      id: "m2-gain-fill",
      type: "fill",
      source: "m2-gain",
      layout: { visibility: "none" },
      paint: { "fill-color": "#10b981", "fill-opacity": 0.34 },
    },
    firstSymbolId,
  );
  map.addLayer(
    {
      id: "m2-gain-outline",
      type: "line",
      source: "m2-gain",
      layout: { visibility: "none" },
      paint: { "line-color": "#059669", "line-width": 2.2, "line-opacity": 0.95 },
    },
    firstSymbolId,
  );

  map.addSource("m2-facilities", { type: "geojson", data: EMPTY_FC });
  map.addLayer({
    id: "m2-facilities-dots",
    type: "circle",
    source: "m2-facilities",
    layout: { visibility: "none" },
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 3, 10, 5.5, 13, 7],
      "circle-color": FACILITY_LAYERS.hospitals.color,
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": 1.4,
      "circle-opacity": 0.92,
    },
  });

  // 3. Schools Explorer Layers
  map.addSource("schools-zones", { type: "geojson", data: EMPTY_FC });
  map.addLayer(
    {
      id: "schools-zones-fill",
      type: "fill",
      source: "schools-zones",
      layout: { visibility: "none" },
      paint: {
        "fill-color": ["case", ["<=", ["get", "thresholdMin"], 5.5], "#eab308", "#f59e0b"],
        "fill-opacity": ["case", ["<=", ["get", "thresholdMin"], 5.5], 0.24, 0.16],
      },
    },
    firstSymbolId,
  );
  map.addLayer(
    {
      id: "schools-zones-outline",
      type: "line",
      source: "schools-zones",
      layout: { visibility: "none" },
      paint: { "line-color": "#d97706", "line-width": 1.4, "line-opacity": 0.72 },
    },
    firstSymbolId,
  );

  map.addSource("schools-home", { type: "geojson", data: EMPTY_FC });
  map.addLayer(
    {
      id: "schools-home-fill",
      type: "fill",
      source: "schools-home",
      layout: { visibility: "none" },
      paint: { "fill-color": "#06b6d4", "fill-opacity": 0.14 },
    },
    firstSymbolId,
  );
  map.addLayer(
    {
      id: "schools-home-outline",
      type: "line",
      source: "schools-home",
      layout: { visibility: "none" },
      paint: { "line-color": "#0891b2", "line-width": 2.4, "line-opacity": 0.95 },
    },
    firstSymbolId,
  );

  map.addSource("schools-points", { type: "geojson", data: EMPTY_FC });
  map.addLayer({
    id: "schools-dots",
    type: "circle",
    source: "schools-points",
    layout: { visibility: "none" },
    paint: {
      "circle-radius": [
        "interpolate",
        ["linear"],
        ["zoom"],
        6, ["case", ["==", ["get", "q"], 1], 3.4, 2.0],
        10, ["case", ["==", ["get", "q"], 1], 6.0, 3.8],
        13, ["case", ["==", ["get", "q"], 1], 8.2, 5.4],
      ],
      "circle-color": [
        "match",
        ["get", "band"],
        3, "#facc15",
        2, "#34d399",
        1, "#60a5fa",
        "#94a3b8",
      ],
      "circle-stroke-color": ["case", ["==", ["get", "q"], 1], "#0f172a", "#ffffff"],
      "circle-stroke-width": ["case", ["==", ["get", "q"], 1], 2.0, 1.0],
      "circle-opacity": ["case", ["==", ["get", "q"], 1], 0.98, 0.58],
    },
  });

  // 4. Family Home Finder Layers
  map.addSource("spot-income", { type: "geojson", data: EMPTY_FC });
  map.addLayer(
    {
      id: "spot-income-fill",
      type: "fill",
      source: "spot-income",
      layout: { visibility: "none" },
      paint: {
        "fill-color": [
          "interpolate",
          ["linear"],
          ["get", "medDisp"],
          255000, "#e2e8f0",
          300000, "#93c5fd",
          350000, "#3b82f6",
          410000, "#6366f1",
          480000, "#7c3aed",
        ],
        "fill-opacity": 0.38,
      },
    },
    firstSymbolId,
  );
  map.addLayer(
    {
      id: "spot-income-outline",
      type: "line",
      source: "spot-income",
      layout: { visibility: "none" },
      paint: { "line-color": "#475569", "line-width": 0.9, "line-opacity": 0.5 },
    },
    firstSymbolId,
  );

  map.addSource("spot-spread", {
    type: "image",
    url: TRANSPARENT_1PX,
    coordinates: [
      [11.5, 56.2],
      [13.0, 56.2],
      [13.0, 55.2],
      [11.5, 55.2],
    ],
  });
  map.addLayer(
    {
      id: "spot-spread-raster",
      type: "raster",
      source: "spot-spread",
      layout: { visibility: "visible" },
      paint: {
        "raster-opacity": 0.58, // Balanced opacity so Positron street & town labels stay crisp!
        "raster-resampling": "linear",
        "raster-fade-duration": 0,
      },
    },
    firstSymbolId,
  );

  map.addSource("spot-rings", { type: "geojson", data: EMPTY_FC });
  map.addLayer(
    {
      id: "spot-rings-outline",
      type: "line",
      source: "spot-rings",
      layout: { visibility: "visible" },
      paint: {
        "line-color": "#0f172a",
        "line-width": 1.1,
        "line-opacity": 0.34,
        "line-dasharray": [3, 2],
      },
    },
    firstSymbolId,
  );

  map.addSource("spot-avoid-rings", { type: "geojson", data: EMPTY_FC });
  map.addLayer(
    {
      id: "spot-avoid-fill",
      type: "fill",
      source: "spot-avoid-rings",
      layout: { visibility: "none" },
      paint: {
        "fill-color": [
          "match",
          ["get", "cat"],
          "parallelsamfund", "#dc2626",
          "udsat", "#ef4444",
          "#f97316",
        ],
        "fill-opacity": 0.13,
      },
    },
    firstSymbolId,
  );
  map.addLayer(
    {
      id: "spot-avoid-outline",
      type: "line",
      source: "spot-avoid-rings",
      layout: { visibility: "none" },
      paint: {
        "line-color": [
          "match",
          ["get", "cat"],
          "parallelsamfund", "#dc2626",
          "udsat", "#ef4444",
          "#ea580c",
        ],
        "line-width": 1.5,
        "line-dasharray": [2, 2],
        "line-opacity": 0.78,
      },
    },
    firstSymbolId,
  );

  map.addSource("spot-avoid-pts", { type: "geojson", data: EMPTY_FC });
  map.addLayer({
    id: "spot-avoid-dots",
    type: "circle",
    source: "spot-avoid-pts",
    layout: { visibility: "none" },
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 3, 10, 5, 13, 6.5],
      "circle-color": [
        "match",
        ["get", "cat"],
        "parallelsamfund", "#b91c1c",
        "udsat", "#dc2626",
        "#ea580c",
      ],
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": 1.5,
    },
  });

  map.addSource("spot-houses", { type: "geojson", data: EMPTY_FC });
  map.addLayer({
    id: "spot-houses-dots",
    type: "circle",
    source: "spot-houses",
    layout: { visibility: "visible" },
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 7, 3.6, 10, 5.8, 13, 7.8],
      "circle-color": [
        "step",
        ["get", "score"],
        "#f59e0b",
        58, "#84cc16",
        75, "#10b981",
      ],
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": 1.8,
      "circle-opacity": 0.96,
    },
  });

  // Layer click & hover interactions
  for (const lyr of ["schools-dots", "spot-houses-dots", "spot-avoid-dots"]) {
    map.on("mouseenter", lyr, () => {
      map.getCanvas().style.cursor = "pointer";
    });
    map.on("mouseleave", lyr, () => {
      map.getCanvas().style.cursor = "";
    });
  }

  map.on("click", "schools-dots", (e) => {
    if (appMode !== "schools") return;
    const feat = e.features?.[0];
    if (!feat || feat.geometry.type !== "Point") return;
    e.originalEvent.stopPropagation();
    const p = feat.properties as Record<string, unknown>;
    const [lon, lat] = feat.geometry.coordinates;
    showSchoolPopup({
      id: String(p.id ?? ""),
      n: String(p.n ?? ""),
      t: Number(p.t) === 1 ? 1 : 0,
      k: String(p.k ?? ""),
      a: String(p.a ?? ""),
      g: Number(p.g ?? 0),
      e: Number(p.e ?? 0),
      ue: Number(p.ue ?? 0),
      sig: Number(p.sig) === 1 ? 1 : 0,
      rg: Number(p.rg ?? 0),
      ru: Number(p.ru ?? 0),
      lat,
      lon,
      u: 0,
    });
  });

  map.on("click", "spot-houses-dots", (e) => {
    if (appMode !== "spot") return;
    const feat = e.features?.[0];
    if (!feat || feat.geometry.type !== "Point") return;
    e.originalEvent.stopPropagation();
    const p = feat.properties as Record<string, unknown>;
    const [lon, lat] = feat.geometry.coordinates;
    const score = Number(p.score ?? 0);
    showHousePopup({
      house: {
        id: String(p.id ?? ""),
        p: Number(p.p ?? 0),
        pm: Number(p.pm ?? 0),
        m2: Number(p.m2 ?? 0),
        lot: Number(p.lot ?? 0),
        r: Number(p.r ?? 0),
        y: Number(p.y ?? 0),
        e: String(p.e ?? ""),
        t: (Number(p.t) === 2 ? 2 : Number(p.t) === 1 ? 1 : 0) as 0 | 1 | 2,
        a: String(p.a ?? ""),
        k: String(p.k ?? ""),
        kc: "",
        lat,
        lon,
        u: 0,
      },
      score,
      fitLabel: score >= 75 ? "Great fit" : score >= 58 ? "Good fit" : "Mixed",
      commuteMode: (String(p.commuteMode ?? spotCommuteMode) as CommuteMode),
      commuteMin: Number(p.commuteMin ?? 0),
      commuteRelTier: (Number(p.relTier ?? 0) as TransitReliabilityTier),
      bestSchoolName: String(p.schName ?? "") || null,
      bestSchoolGpa: Number(p.schGpa ?? 0) || null,
      bestSchoolRank: null,
      bestSchoolType: Number(p.schType ?? -1) === 1 ? 1 : Number(p.schType ?? -1) === 0 ? 0 : null,
      bestSchoolIsSteiner: Number(p.schSteiner ?? 0) === 1,
      schoolTravelMin: Number(p.schMin ?? -1) >= 0 ? Number(p.schMin) : null,
      hospitalMin: Number(p.hospMin ?? -1) >= 0 ? Number(p.hospMin) : null,
      hospitalName: String(p.hospName ?? "") || null,
      playgroundWalkMin: Number(p.playMin ?? -1) >= 0 ? Number(p.playMin) : null,
      parkWalkMin: Number(p.parkMin ?? -1) >= 0 ? Number(p.parkMin) : null,
      nearestAvoidKm: Number(p.avKm ?? 99),
      nearestAvoidName: String(p.avName ?? ""),
      muniMedDisp: Number(p.medDisp ?? 0) || null,
      muniAvgWage: Number(p.avgWage ?? 0) || null,
    });
  });

  map.on("click", "spot-avoid-dots", (e) => {
    if (appMode !== "spot") return;
    const feat = e.features?.[0];
    if (!feat || feat.geometry.type !== "Point") return;
    e.originalEvent.stopPropagation();
    const p = feat.properties as Record<string, unknown>;
    const [lon, lat] = feat.geometry.coordinates;
    const catLbl =
      p.cat === "parallelsamfund"
        ? "Official parallel society area (Dec 2025)"
        : p.cat === "udsat"
          ? "Official vulnerable residential area (Dec 2025)"
          : "Official prevention area (Dec 2025)";
    if (activePopup) activePopup.remove();
    activePopup = new maplibregl.Popup({ className: "school-popup", offset: 10 })
      .setLngLat([lon, lat])
      .setHTML(
        `<div class="sp-title">${escapeHtml(String(p.n ?? ""))}</div>
         <div class="sp-sub">${escapeHtml(String(p.k ?? ""))} · ${catLbl}</div>
         <div class="sp-rows"><span>Your buffer: ${spotMinAvoidKm.toFixed(1)} km</span></div>`,
      )
      .addTo(map);
  });

  map.on("mousemove", "spot-income-fill", (e) => {
    if (appMode !== "spot" || !spotShowIncome) return;
    const p = e.features?.[0]?.properties as Record<string, unknown> | undefined;
    if (!p) return;
    probePill.hidden = false;
    const medK = Math.round(Number(p.medDisp ?? 0) / 1000);
    const wageK = Math.round(Number(p.avgWage ?? 0) / 1000);
    probeText.textContent = `${p.name}: Typical household income ${medK}k DKK/yr · Avg salary ${wageK}k`;
  });
  map.on("mouseleave", "spot-income-fill", () => {
    if (appMode === "spot") probePill.hidden = true;
  });
}

function setSourceData(id: string, data: GeoJSON.FeatureCollection): void {
  if (!mapLoaded) return;
  ensureMapLayers();
  const src = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
  src?.setData(data);
}

function setLayerVisibility(id: string, visible: boolean): void {
  if (!mapLoaded || !map.getLayer(id)) return;
  map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
}

function clearOptMarkers(): void {
  for (const m of optPinMarkers) m.remove();
  optPinMarkers = [];
}

function syncMapModeVisibility(): void {
  const isSpot = appMode === "spot";
  const isDrive = appMode === "drive";
  const isOpt = appMode === "optimizer";
  const isSchools = appMode === "schools";

  mapLegendPillEl.hidden = !isSpot;
  setLayerVisibility("isochrone-fill", isDrive);
  setLayerVisibility("isochrone-outline", isDrive);
  setLayerVisibility("m2-baseline-fill", isOpt);
  setLayerVisibility("m2-baseline-outline", isOpt);
  setLayerVisibility("m2-gain-fill", isOpt);
  setLayerVisibility("m2-gain-outline", isOpt);
  setLayerVisibility("m2-facilities-dots", isOpt);
  setLayerVisibility("schools-zones-fill", isSchools);
  setLayerVisibility("schools-zones-outline", isSchools);
  setLayerVisibility("schools-home-fill", isSchools);
  setLayerVisibility("schools-home-outline", isSchools);
  setLayerVisibility("schools-dots", isSchools);

  setLayerVisibility("spot-spread-raster", isSpot);
  setLayerVisibility("spot-rings-outline", isSpot);
  setLayerVisibility("spot-income-fill", isSpot && spotShowIncome);
  setLayerVisibility("spot-income-outline", isSpot && spotShowIncome);
  setLayerVisibility("spot-avoid-fill", isSpot && spotShowAvoid);
  setLayerVisibility("spot-avoid-outline", isSpot && spotShowAvoid);
  setLayerVisibility("spot-avoid-dots", isSpot && spotShowAvoid);
  setLayerVisibility("spot-houses-dots", isSpot && spotShowHouses);

  if (activePopup && !isSchools && !isSpot) {
    activePopup.remove();
    activePopup = null;
  }

  if (isSpot) {
    originMarker.remove();
    if (candidateMarkerAttached) {
      candidateMarker.remove();
      candidateMarkerAttached = false;
    }
    if (homeMarkerAttached) {
      homeMarker.remove();
      homeMarkerAttached = false;
    }
    clearOptMarkers();
    if (!workMarkerAttached) {
      workMarker.setLngLat([currentWork.lon, currentWork.lat]).addTo(map);
      workMarkerAttached = true;
    }
    mobileLegendEl.innerHTML =
      '<span><i class="swatch" style="background:#ef4444"></i>Avoid</span><span><i class="swatch" style="background:#10b981"></i>Ideal</span>';
  } else if (isDrive) {
    if (workMarkerAttached) {
      workMarker.remove();
      workMarkerAttached = false;
    }
    originMarker.addTo(map);
    if (candidateMarkerAttached) {
      candidateMarker.remove();
      candidateMarkerAttached = false;
    }
    if (homeMarkerAttached) {
      homeMarker.remove();
      homeMarkerAttached = false;
    }
    clearOptMarkers();
    mobileLegendEl.innerHTML =
      '<span><i class="swatch s15"></i>15</span><span><i class="swatch s30"></i>30</span><span><i class="swatch s45"></i>45</span><span><i class="swatch s60"></i>60m</span>';
  } else if (isOpt) {
    if (workMarkerAttached) {
      workMarker.remove();
      workMarkerAttached = false;
    }
    originMarker.remove();
    if (homeMarkerAttached) {
      homeMarker.remove();
      homeMarkerAttached = false;
    }
    if (currentCandidate && !candidateMarkerAttached) {
      candidateMarker.setLngLat([currentCandidate.lon, currentCandidate.lat]).addTo(map);
      candidateMarkerAttached = true;
    }
    const cfg = FACILITY_LAYERS[selectedLayer];
    if (mapLoaded && map.getLayer("m2-facilities-dots")) {
      map.setPaintProperty("m2-facilities-dots", "circle-color", cfg.color);
      map.setPaintProperty(
        "m2-facilities-dots",
        "circle-radius",
        selectedLayer === "aeds"
          ? ["interpolate", ["linear"], ["zoom"], 6, 1.5, 10, 3, 13, 5]
          : ["interpolate", ["linear"], ["zoom"], 6, 3.2, 10, 5.5, 13, 7],
      );
    }
    mobileLegendEl.innerHTML = `<span><i class="swatch" style="background:${cfg.color}"></i>Existing</span><span><i class="swatch s15"></i>Gain</span>`;
  } else {
    if (workMarkerAttached) {
      workMarker.remove();
      workMarkerAttached = false;
    }
    originMarker.remove();
    if (candidateMarkerAttached) {
      candidateMarker.remove();
      candidateMarkerAttached = false;
    }
    clearOptMarkers();
    if (!homeMarkerAttached) {
      homeMarker.setLngLat([currentSchoolHome.lon, currentSchoolHome.lat]).addTo(map);
      homeMarkerAttached = true;
    }
    mobileLegendEl.innerHTML =
      '<span><i class="swatch" style="background:#facc15"></i>Top</span><span><i class="swatch" style="background:#06b6d4"></i>Home</span>';
  }
}

// ---------------- Family Home Finder Helpers ----------------
function homeTypeLabel(t: 0 | 1 | 2): string {
  return t === 2 ? "Apartment" : t === 1 ? "Townhouse" : "House";
}

function makeCircleRing(lat: number, lon: number, radiusKm: number, steps = 36): number[][] {
  const cosLat = Math.cos((lat * Math.PI) / 180);
  const dLat = radiusKm / 111.32;
  const dLon = radiusKm / (111.32 * cosLat);
  const pts: number[][] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    pts.push([lon + Math.cos(a) * dLon, lat + Math.sin(a) * dLat]);
  }
  return pts;
}

function refreshAvoidLayers(): void {
  if (!cachedAvoidDataset || !mapLoaded) return;
  const filtered = spotIncludePrev
    ? cachedAvoidDataset.areas
    : cachedAvoidDataset.areas.filter((a) => a.cat === "parallelsamfund" || a.cat === "udsat");

  setSourceData("spot-avoid-rings", {
    type: "FeatureCollection",
    features: filtered.map((a) => ({
      type: "Feature",
      properties: { n: a.n, k: a.k, cat: a.cat },
      geometry: { type: "Polygon", coordinates: [makeCircleRing(a.lat, a.lon, spotMinAvoidKm)] },
    })),
  });
  setSourceData("spot-avoid-pts", {
    type: "FeatureCollection",
    features: filtered.map((a) => ({
      type: "Feature",
      properties: { n: a.n, k: a.k, cat: a.cat },
      geometry: { type: "Point", coordinates: [a.lon, a.lat] },
    })),
  });
}

function showHousePopup(item: ScoredHouse): void {
  if (activePopup) activePopup.remove();
  const h = item.house;
  const schModeLbl = spotSchoolMode === "walk" ? "walk" : "bike";
  const schKindTag = item.bestSchoolIsSteiner
    ? "Rudolf Steiner"
    : item.bestSchoolType === 0
      ? "Public"
      : item.bestSchoolType === 1
        ? "Private"
        : "";
  const schRow = item.bestSchoolName
    ? item.bestSchoolIsSteiner
      ? `<strong>School:</strong> ${escapeHtml(item.bestSchoolName)} (Rudolf Steiner) · ${Math.round(item.schoolTravelMin ?? 0)} min ${schModeLbl}`
      : `<strong>School:</strong> ${escapeHtml(item.bestSchoolName)}${schKindTag ? ` (${schKindTag})` : ""} · GPA ${item.bestSchoolGpa?.toFixed(1)}, ${Math.round(item.schoolTravelMin ?? 0)} min ${schModeLbl}`
    : spotSteinerOnly
      ? `<strong>School:</strong> No Rudolf Steiner school within 10 min ${schModeLbl}`
      : `<strong>School:</strong> No top-ranked school within 10 min ${schModeLbl}`;
  const erRow = item.hospitalName
    ? `<strong>Nearest ER:</strong> ${escapeHtml(item.hospitalName)} (${Math.round(item.hospitalMin ?? 0)} min drive)`
    : `<strong>Nearest ER:</strong> 30+ min drive`;
  const greenParts: string[] = [];
  if (item.playgroundWalkMin !== null) greenParts.push(`Playground ${item.playgroundWalkMin} min walk`);
  if (item.parkWalkMin !== null) greenParts.push(`Park/green ${item.parkWalkMin} min walk`);
  const greenRow =
    greenParts.length > 0 ? `<strong>Parks &amp; Play:</strong> ${greenParts.join(" · ")}` : "";
  const incRow = item.muniMedDisp
    ? `<strong>Area Income:</strong> ${Math.round(item.muniMedDisp / 1000)}k DKK/yr typical${item.muniAvgWage ? ` (avg salary ${Math.round(item.muniAvgWage / 1000)}k)` : ""}`
    : "";
  const insideAvoid = item.nearestAvoidKm < spotMinAvoidKm;
  const watchRow = insideAvoid
    ? `<strong class="warn-txt">Watch-list buffer:</strong> Inside buffer (${item.nearestAvoidKm.toFixed(1)} km from ${escapeHtml(item.nearestAvoidName)})`
    : `<strong>Watch-list distance:</strong> ${item.nearestAvoidKm.toFixed(1)} km clear`;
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
      <span>${schRow}</span>
      <span>${erRow}</span>
      ${greenRow ? `<span>${greenRow}</span>` : ""}
      <span>${watchRow}</span>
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

  activePopup = new maplibregl.Popup({ className: "school-popup", offset: 12, closeOnClick: true })
    .setLngLat([h.lon, h.lat])
    .setDOMContent(container)
    .addTo(map);
}

function showNeighborhoodSnapshot(snap: NeighborhoodSnapshot): void {
  if (activePopup) activePopup.remove();
  const place = snap.muniName ? `${snap.muniName} area` : nearestDanishPlace(snap.lat, snap.lon);
  const schModeLbl = spotSchoolMode === "walk" ? "walk" : "bike";
  const schKindTag =
    snap.schoolType === 0 ? "Public" : snap.schoolType === 1 ? "Private" : "";
  const fitCls = snap.score >= 75 ? "pos" : snap.score >= 58 ? "gold" : "neg";
  const cWord = commuteModeWord(snap.commuteMode);
  const commStr =
    snap.commuteMin !== null ? `${Math.round(snap.commuteMin)} min ${cWord}` : `Over ${spotMaxCommuteMin} min`;
  const rel =
    snap.commuteMode !== "car" && snap.commuteMin !== null
      ? reliabilityInfo(snap.commuteRelTier)
      : null;
  const transitRow = rel
    ? `<strong>Transit:</strong> Weekday AM + PM avg <span class="rel-tag ${rel.cls}">${rel.detail}</span>`
    : "";
  const schStr = snap.schoolName
    ? snap.schoolIsSteiner
      ? `${escapeHtml(snap.schoolName)} (Rudolf Steiner) · ${Math.round(snap.schoolTravelMin ?? 0)} min ${schModeLbl}`
      : `${escapeHtml(snap.schoolName)}${schKindTag ? ` (${schKindTag})` : ""} · GPA ${snap.schoolGpa?.toFixed(1)}, ${Math.round(snap.schoolTravelMin ?? 0)} min ${schModeLbl}`
    : spotSteinerOnly
      ? `No Rudolf Steiner school within 10 min ${schModeLbl}`
      : `No top-ranked school within 10 min ${schModeLbl}`;
  const erStr = snap.hospitalName
    ? `${escapeHtml(snap.hospitalName)} (${Math.round(snap.hospitalMin ?? 0)} min drive)`
    : "30+ min drive";
  const greenParts: string[] = [];
  if (snap.playgroundWalkMin !== null) greenParts.push(`Playground ${snap.playgroundWalkMin} min walk`);
  if (snap.parkWalkMin !== null) greenParts.push(`Park/green ${snap.parkWalkMin} min walk`);
  const priceStr = snap.localMedianPrice
    ? `${fmtDkk(snap.localMedianPrice)} DKK typical (${snap.nearbyHomesCount} active listings nearby)`
    : "Few matching listings right here";
  const insideAvoid = snap.nearestAvoidKm < spotMinAvoidKm;
  const watchRow = insideAvoid
    ? `<strong class="warn-txt">Watch-list buffer:</strong> Inside buffer (${snap.nearestAvoidKm.toFixed(1)} km from ${escapeHtml(snap.nearestAvoidName)})`
    : `<strong>Watch-list distance:</strong> ${snap.nearestAvoidKm.toFixed(1)} km clear`;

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
      <span><strong>School:</strong> ${schStr}</span>
      <span><strong>Nearest ER:</strong> ${erStr}</span>
      ${greenParts.length ? `<span><strong>Parks &amp; Play:</strong> ${greenParts.join(" · ")}</span>` : ""}
      <span><strong>Homes nearby:</strong> ${priceStr}</span>
      <span>${watchRow}</span>
      ${snap.muniMedDisp ? `<span><strong>Area income:</strong> ${Math.round(snap.muniMedDisp / 1000)}k DKK/yr typical</span>` : ""}
    </div>
    <div class="sp-actions">
      <button type="button" class="sp-action-btn purple" id="popup-set-work-btn">Move Work Pin Here</button>
    </div>
  `;

  container.querySelector("#popup-set-work-btn")?.addEventListener("click", () => {
    workSearchInput.value = place;
    activePopup?.remove();
    requestSpotSpread(snap.lat, snap.lon, true);
  });

  activePopup = new maplibregl.Popup({ className: "school-popup", offset: 8, closeOnClick: true })
    .setLngLat([snap.lon, snap.lat])
    .setDOMContent(container)
    .addTo(map);
}

function buildSpotPayload(lat: number, lon: number) {
  return {
    workLat: lat,
    workLon: lon,
    commuteMode: spotCommuteMode,
    maxCommuteMin: spotMaxCommuteMin,
    maxBudgetDkk: spotMaxBudgetDkk,
    homeType: spotHomeType,
    minRooms: spotMinRooms,
    sortBy: spotSortBy,
    schoolMode: spotSchoolMode,
    schoolMaxMin: 10,
    schoolType: spotSchoolType,
    schoolTier: spotSchoolTier,
    steinerOnly: spotSteinerOnly,
    minAvoidKm: spotMinAvoidKm,
    includePrevention: spotIncludePrev,
    savedIds: [...savedHouseIds],
    trafficProfileId: getEffectiveTrafficProfile(),
  };
}

function requestSpotSpread(lat: number, lon: number, moveMarker = true): void {
  currentWork = { lat, lon };
  if (moveMarker) {
    workMarker.setLngLat([lon, lat]);
    if (!workMarkerAttached && appMode === "spot") {
      workMarker.addTo(map);
      workMarkerAttached = true;
    }
  }
  syncCustomizeSummary();
  if (!workerReady || !livabilityReady) return;
  if (spotInFlight) {
    queuedWork = { lat, lon };
    return;
  }
  spotInFlight = true;
  queuedWork = null;
  postWorker({
    type: "livability-spread",
    requestId: ++requestSeq,
    ...buildSpotPayload(lat, lon),
  });
}

function applySpotRaster(
  url: string,
  coords: [[number, number], [number, number], [number, number], [number, number]],
): void {
  if (!mapLoaded) {
    pendingSpotRaster = { url, coords };
    return;
  }
  ensureMapLayers();
  const src = map.getSource("spot-spread") as maplibregl.ImageSource | undefined;
  src?.updateImage({ url, coordinates: coords });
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

  const pool = showSavedOnly
    ? houses.filter((x) => savedHouseIds.has(x.house.id))
    : houses;
  const displayed = pool.slice(0, spotVisibleLimit);

  spotHousesTitleEl.textContent = showSavedOnly
    ? `${pool.length} saved homes`
    : relaxedNote
      ? `${matchingTotal.toLocaleString()} next-best homes`
      : dreamCount > 0
        ? `${dreamCount.toLocaleString()} great family homes`
        : `${matchingTotal.toLocaleString()} homes under ${fmtDkk(spotMaxBudgetDkk)}`;

  const budgetLbl = `${fmtDkk(spotMaxBudgetDkk)} DKK`;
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
      : `No matching homes under ${budgetLbl} within ${spotMaxCommuteMin} min of work. Try raising your budget, commute time, or opening Filters & Map.`;
    spotHousesListEl.appendChild(empty);
    return;
  }

  const schModeLbl = spotSchoolMode === "walk" ? "walk" : "bike";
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
      const mWord = item.commuteMode === "bike_transit" ? "bike+train" : "transit";
      chips.push(`<span class="info-chip good">${Math.round(item.commuteMin)}m ${mWord}</span>`);
      const rel = reliabilityInfo(item.commuteRelTier);
      if (rel) {
        chips.push(`<span class="info-chip ${rel.cls}">${rel.short}</span>`);
      }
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
      map.easeTo({
        center: [h.lon, h.lat],
        zoom: Math.max(map.getZoom(), 12.8),
        padding: getEasePadding(),
        duration: 450,
      });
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

// ---------------- Secondary Mode Queries (Drive, Optimizer, Schools) ----------------
function requestIsochrone(lat: number, lon: number, moveMarker = true): void {
  currentOrigin = { lat, lon };
  if (moveMarker) originMarker.setLngLat([lon, lat]);
  if (!workerReady || inFlight) {
    queuedOrigin = { lat, lon };
    return;
  }
  inFlight = true;
  queuedOrigin = null;
  lastQueryStartMs = performance.now();
  postWorker({
    type: "query",
    requestId: ++requestSeq,
    lat,
    lon,
    thresholdsSec: THRESHOLDS_SEC,
    trafficProfileId: getEffectiveTrafficProfile(),
  });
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
  if (moveMarker) {
    candidateMarker.setLngLat([lon, lat]);
    if (!candidateMarkerAttached && appMode === "optimizer") {
      candidateMarker.addTo(map);
      candidateMarkerAttached = true;
    }
  }
  if (!workerReady || !m2Ready) return;
  if (inFlight) {
    queuedCandidate = { lat, lon };
    return;
  }
  inFlight = true;
  queuedCandidate = null;
  lastQueryStartMs = performance.now();
  postWorker({
    type: "m2-candidate",
    requestId: ++requestSeq,
    lat,
    lon,
    layerId: selectedLayer,
    trafficProfileId: getEffectiveTrafficProfile(),
  });
}

function showSchoolPopup(school: SchoolRecord, travelMin?: number): void {
  if (activePopup) activePopup.remove();
  const kind = school.t === 0 ? "Public school (Folkeskole)" : "Private / Friskole";
  const ueStr = `${school.ue >= 0 ? "+" : ""}${school.ue.toFixed(1)}`;
  const ueCls = school.ue > 0 ? "pos" : school.ue < 0 ? "neg" : "";
  const modeLabel = schoolTravelMode === "walk" ? "walk" : "bike";
  const travelLine =
    travelMin !== undefined
      ? `<span><strong>From Home pin:</strong> ${travelMin.toFixed(1)} min ${modeLabel}</span>`
      : "";
  activePopup = new maplibregl.Popup({ className: "school-popup", offset: 12, closeOnClick: true })
    .setLngLat([school.lon, school.lat])
    .setHTML(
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
    )
    .addTo(map);
}

function getViewportClipBbox(): readonly [number, number, number, number] | undefined {
  if (!mapLoaded || map.getZoom() < 9.5) return undefined;
  const b = map.getBounds();
  const lonPad = (b.getEast() - b.getWest()) * 0.22;
  const latPad = (b.getNorth() - b.getSouth()) * 0.22;
  return [
    Math.max(7.8, b.getWest() - lonPad),
    Math.max(54.3, b.getSouth() - latPad),
    Math.min(15.6, b.getEast() + lonPad),
    Math.min(58.0, b.getNorth() + latPad),
  ];
}

function requestSchoolZones(): void {
  if (!workerReady || !schoolsReady) return;
  postWorker({
    type: "schools-zones",
    requestId: ++requestSeq,
    travelMode: schoolTravelMode,
    maxTimeSec: schoolMaxMin * 60,
    schoolType: schoolTypeFilter,
    rankBy: schoolRankBy,
    tier: schoolTierFilter,
    clipBbox: getViewportClipBbox(),
  });
}

function requestSchoolHome(lat: number, lon: number, moveMarker = true): void {
  currentSchoolHome = { lat, lon };
  if (moveMarker) {
    homeMarker.setLngLat([lon, lat]);
    if (!homeMarkerAttached && appMode === "schools") {
      homeMarker.addTo(map);
      homeMarkerAttached = true;
    }
  }
  if (!workerReady || !schoolsReady) return;
  if (schoolHomeInFlight) {
    queuedSchoolHome = { lat, lon };
    return;
  }
  schoolHomeInFlight = true;
  queuedSchoolHome = null;
  postWorker({
    type: "schools-home",
    requestId: ++requestSeq,
    lat,
    lon,
    travelMode: schoolTravelMode,
    maxTimeSec: schoolMaxMin * 60,
    schoolType: schoolTypeFilter,
    rankBy: schoolRankBy,
    tier: schoolTierFilter,
  });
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
    const rankNum = schoolRankBy === "gpa" ? s.rg : s.ru;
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
      map.easeTo({
        center: [s.lon, s.lat],
        zoom: Math.max(map.getZoom(), 13.0),
        padding: getEasePadding(),
        duration: 400,
      });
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
  setSourceData(
    "m2-gain",
    impact.gainGeojson ? (impact.gainGeojson as unknown as GeoJSON.FeatureCollection) : EMPTY_FC,
  );
}

function renderRankedSites(sites: RankedSite[], activeRank = 1): void {
  clearOptMarkers();
  m2RankedListEl.innerHTML = "";
  if (sites.length === 0) {
    m2RankedWrapEl.hidden = true;
    return;
  }
  m2RankedWrapEl.hidden = false;
  sites.forEach((s) => {
    const pin = document.createElement("div");
    pin.className = "opt-pin-marker";
    pin.textContent = String(s.rank);
    pin.addEventListener("click", (ev) => {
      ev.stopPropagation();
      selectRankedSite(s);
    });
    optPinMarkers.push(new maplibregl.Marker({ element: pin }).setLngLat([s.lon, s.lat]).addTo(map));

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
  });
}

function selectRankedSite(site: RankedSite): void {
  m2RankedListEl.querySelectorAll<HTMLButtonElement>(".ranked-item").forEach((el) => {
    el.classList.toggle("active", el.dataset.rank === String(site.rank));
  });
  map.easeTo({
    center: [site.lon, site.lat],
    zoom: Math.max(map.getZoom(), 9.2),
    padding: getEasePadding(),
    duration: 450,
  });
  requestM2Candidate(site.lat, site.lon, true);
  if (isMobileViewport()) setMobileSheetExpanded(false);
}

// ---------------- Worker Message Handling ----------------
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
    loadingToastEl.hidden = true; // Auto-hide loading pill completely once ready!
    metricGraph.textContent = `${(msg.nodeCount / 1000).toFixed(0)}k nodes`;
    metricsEl.hidden = false;
    renderLayerPills();

    if (livabilityReady) {
      postWorker({ type: "livability-static" });
    }
    if (appMode === "spot") {
      requestSpotSpread(currentWork.lat, currentWork.lon, true);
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
    inFlight = false;
    spotInFlight = false;
    schoolHomeInFlight = false;
    spinner.hidden = true;
    loadingToastEl.hidden = false;
    loadingToastEl.classList.add("error");
    statusText.textContent = `Something went wrong: ${msg.message}`;
    return;
  }

  if (msg.type === "result") {
    inFlight = false;
    const roundTripMs = performance.now() - lastQueryStartMs;
    if (msg.geojson && msg.snap) {
      const fc = msg.geojson as unknown as GeoJSON.FeatureCollection;
      if (mapLoaded) setSourceData("isochrones", fc);
      else pendingDriveGeojson = fc;
      metricTotal.textContent = `${roundTripMs.toFixed(0)} ms`;
      metricSolve.textContent = `${msg.stats.solveMs.toFixed(1)} ms`;
      metricContour.textContent = `${msg.stats.contourMs.toFixed(1)} ms`;
      metricNodes.textContent = msg.stats.settledNodes.toLocaleString();
      if (appMode === "drive") mobileLatencyEl.textContent = `${roundTripMs.toFixed(0)} ms`;
    } else {
      setSourceData("isochrones", EMPTY_FC);
    }
    if (queuedOrigin && appMode === "drive") {
      const next = queuedOrigin;
      queuedOrigin = null;
      requestIsochrone(next.lat, next.lon, false);
    }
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
    setSourceData("m2-baseline", msg.baselineGeojson as unknown as GeoJSON.FeatureCollection);
    setSourceData("m2-facilities", msg.facilitiesGeojson);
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
    inFlight = false;
    const roundTripMs = performance.now() - lastQueryStartMs;
    if (msg.impact) renderImpactCard(msg.impact, roundTripMs);
    else {
      setSourceData("m2-gain", EMPTY_FC);
      m2ImpactCardEl.hidden = true;
    }
    if (queuedCandidate && appMode === "optimizer") {
      const next = queuedCandidate;
      queuedCandidate = null;
      requestM2Candidate(next.lat, next.lon, false);
    }
    return;
  }

  if (msg.type === "m2-optimize") {
    m2FindBestBtn.disabled = false;
    m2OptMsEl.textContent = `${msg.evaluatedCandidates} sites checked`;
    renderRankedSites(msg.sites, 1);
    if (msg.topSiteImpact) {
      const top = msg.topSiteImpact;
      currentCandidate = { lat: top.lat, lon: top.lon };
      candidateMarker.setLngLat([top.lon, top.lat]);
      if (!candidateMarkerAttached && appMode === "optimizer") {
        candidateMarker.addTo(map);
        candidateMarkerAttached = true;
      }
      renderImpactCard(top, msg.elapsedMs);
      map.easeTo({ center: [top.lon, top.lat], zoom: 9.0, padding: getEasePadding(), duration: 550 });
    }
    return;
  }

  if (msg.type === "schools-zones") {
    setSourceData("schools-zones", msg.zonesGeojson as unknown as GeoJSON.FeatureCollection);
    setSourceData("schools-points", msg.schoolsGeojson);
    syncMapModeVisibility();
    const modeWord = msg.travelMode === "walk" ? "walk" : "bike";
    schoolZoneSummaryEl.textContent = `${msg.qualifyingCount.toLocaleString()} highlighted schools · ≤ ${Math.round(msg.maxTimeSec / 60)} min ${modeWord} zones`;
    return;
  }

  if (msg.type === "schools-home") {
    schoolHomeInFlight = false;
    setSourceData(
      "schools-home",
      msg.homeGeojson ? (msg.homeGeojson as unknown as GeoJSON.FeatureCollection) : EMPTY_FC,
    );
    renderReachableSchools(msg.reachable, msg.qualifyingReachableCount);
    if (queuedSchoolHome && appMode === "schools") {
      const next = queuedSchoolHome;
      queuedSchoolHome = null;
      requestSchoolHome(next.lat, next.lon, false);
    }
    return;
  }

  if (msg.type === "livability-static") {
    cachedIncomeDataset = msg.incomeGeojson;
    cachedAvoidDataset = msg.avoidAreas;
    if (cachedIncomeDataset) {
      setSourceData("spot-income", cachedIncomeDataset as unknown as GeoJSON.FeatureCollection);
    }
    refreshAvoidLayers();
    syncMapModeVisibility();
    return;
  }

  if (msg.type === "livability-spread") {
    spotInFlight = false;
    if (msg.raster) {
      const { width, height, rgba, bounds } = msg.raster;
      spotCanvas.width = width;
      spotCanvas.height = height;
      const ctx = spotCanvas.getContext("2d");
      if (ctx) {
        ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
        const url = spotCanvas.toDataURL("image/png");
        const [minLon, minLat, maxLon, maxLat] = bounds;
        applySpotRaster(url, [
          [minLon, maxLat],
          [maxLon, maxLat],
          [maxLon, minLat],
          [minLon, minLat],
        ]);
      }
    }
    setSourceData(
      "spot-rings",
      msg.commuteRings ? (msg.commuteRings as unknown as GeoJSON.FeatureCollection) : EMPTY_FC,
    );
    setSourceData("spot-houses", msg.housesGeojson);
    spotVisibleLimit = 35;
    renderSpotHouses(msg.topHouses, msg.matchingHouseCount, msg.dreamHouseCount, msg.relaxedNote);
    if (queuedWork && appMode === "spot") {
      const next = queuedWork;
      queuedWork = null;
      requestSpotSpread(next.lat, next.lon, false);
    }
    return;
  }

  if (msg.type === "livability-inspect") {
    if (appMode === "spot" && msg.snapshot) {
      showNeighborhoodSnapshot(msg.snapshot);
    }
  }
};

// ---------------- Map & Marker Events ----------------
map.on("load", () => {
  mapLoaded = true;
  ensureMapLayers();
  if (pendingDriveGeojson) {
    setSourceData("isochrones", pendingDriveGeojson);
    pendingDriveGeojson = null;
  }
  if (pendingSpotRaster) {
    applySpotRaster(pendingSpotRaster.url, pendingSpotRaster.coords);
    pendingSpotRaster = null;
  }
  if (cachedIncomeDataset) {
    setSourceData("spot-income", cachedIncomeDataset as unknown as GeoJSON.FeatureCollection);
  }
  refreshAvoidLayers();
  syncMapModeVisibility();
});

map.on("click", (e) => {
  toolsDropdownEl.hidden = true;
  workSuggestionsEl.hidden = true;

  if (appMode === "spot") {
    // Clicking a map area inspects that neighborhood cleanly (never accidentally teleports Work!)
    const hit = map.queryRenderedFeatures(e.point, { layers: ["spot-houses-dots", "spot-avoid-dots"] });
    if (hit.length > 0) return;
    if (!workerReady || !livabilityReady) return;
    postWorker({
      type: "livability-inspect",
      lat: e.lngLat.lat,
      lon: e.lngLat.lng,
      ...buildSpotPayload(currentWork.lat, currentWork.lon),
    });
  } else if (appMode === "drive") {
    clearActivePreset();
    requestIsochrone(e.lngLat.lat, e.lngLat.lng, true);
  } else if (appMode === "optimizer") {
    m2RankedListEl.querySelectorAll(".ranked-item").forEach((el) => el.classList.remove("active"));
    requestM2Candidate(e.lngLat.lat, e.lngLat.lng, true);
  } else {
    const hit = map.queryRenderedFeatures(e.point, { layers: ["schools-dots"] });
    if (hit.length > 0) return;
    requestSchoolHome(e.lngLat.lat, e.lngLat.lng, true);
  }
});

let schoolMoveDebounce: number | null = null;
map.on("moveend", () => {
  if (appMode !== "schools" || !workerReady || !schoolsReady) return;
  if (schoolMoveDebounce !== null) window.clearTimeout(schoolMoveDebounce);
  schoolMoveDebounce = window.setTimeout(() => {
    schoolMoveDebounce = null;
    requestSchoolZones();
  }, 120);
});

workMarker.on("drag", () => {
  if (appMode !== "spot") return;
  const ll = workMarker.getLngLat();
  requestSpotSpread(ll.lat, ll.lng, false);
});
workMarker.on("dragend", () => {
  if (appMode !== "spot") return;
  const ll = workMarker.getLngLat();
  workSearchInput.value = nearestDanishPlace(ll.lat, ll.lng);
  requestSpotSpread(ll.lat, ll.lng, false);
});

homeMarker.on("drag", () => {
  if (appMode !== "schools") return;
  const ll = homeMarker.getLngLat();
  requestSchoolHome(ll.lat, ll.lng, false);
});
homeMarker.on("dragend", () => {
  if (appMode !== "schools") return;
  const ll = homeMarker.getLngLat();
  requestSchoolHome(ll.lat, ll.lng, false);
});

originMarker.on("drag", () => {
  if (appMode !== "drive") return;
  clearActivePreset();
  const ll = originMarker.getLngLat();
  requestIsochrone(ll.lat, ll.lng, false);
});
originMarker.on("dragend", () => {
  if (appMode !== "drive") return;
  const ll = originMarker.getLngLat();
  requestIsochrone(ll.lat, ll.lng, false);
});

candidateMarker.on("drag", () => {
  if (appMode !== "optimizer") return;
  const ll = candidateMarker.getLngLat();
  requestM2Candidate(ll.lat, ll.lng, false);
});
candidateMarker.on("dragend", () => {
  if (appMode !== "optimizer") return;
  const ll = candidateMarker.getLngLat();
  requestM2Candidate(ll.lat, ll.lng, false);
});

map.on("mousemove", (e) => {
  if (!workerReady || inFlight || appMode !== "drive") return;
  const now = performance.now();
  if (now - lastProbeSentMs < 40) return;
  lastProbeSentMs = now;
  postWorker({ type: "probe", lat: e.lngLat.lat, lon: e.lngLat.lng });
});
map.on("mouseout", () => {
  if (appMode === "drive") probePill.hidden = true;
});

// ---------------- Secondary Tools Dropdown & Mode Switching ----------------
const MODE_SUBTITLES: Record<AppMode, string> = {
  spot: "Family Home Finder · Denmark",
  schools: "Schools Explorer · 1,228 Official Schools",
  drive: "Drive Time Map · Denmark",
  optimizer: "Emergency Access Planner",
};

function setAppMode(mode: AppMode): void {
  toolsDropdownEl.hidden = true;
  toolsMenuBtn.setAttribute("aria-expanded", "false");
  if (appMode === mode) return;
  appMode = mode;

  const isSpot = mode === "spot";
  const isSchools = mode === "schools";
  const isDrive = mode === "drive";
  const isOpt = mode === "optimizer";

  hudSubtitleEl.textContent = MODE_SUBTITLES[mode];
  toolsDropdownEl.querySelectorAll<HTMLButtonElement>(".tools-item").forEach((el) => {
    el.classList.toggle("active", el.dataset.mode === mode);
  });

  panelSpotEl.hidden = !isSpot;
  panelSchoolsEl.hidden = !isSchools;
  panelDriveEl.hidden = !isDrive;
  panelOptEl.hidden = !isOpt;
  trafficPanelEl.hidden = isSpot || isSchools;
  probePill.hidden = true;

  syncMapModeVisibility();
  syncTrafficUi();

  if (isSpot) {
    map.easeTo({
      center: [currentWork.lon, currentWork.lat],
      zoom: isMobileViewport() ? 9.0 : 9.7,
      padding: getEasePadding(),
      duration: 500,
    });
    requestSpotSpread(currentWork.lat, currentWork.lon, true);
  } else if (isDrive) {
    requestIsochrone(currentOrigin.lat, currentOrigin.lon, true);
  } else if (isOpt) {
    map.easeTo({
      center: [10.6, 55.95],
      zoom: isMobileViewport() ? 6.1 : 6.9,
      padding: getEasePadding(),
      duration: 550,
    });
    requestM2Baseline();
  } else {
    map.easeTo({
      center: [currentSchoolHome.lon, currentSchoolHome.lat],
      zoom: Math.max(map.getZoom(), isMobileViewport() ? 11.4 : 12.2),
      padding: getEasePadding(),
      duration: 550,
    });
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

// ---------------- Work Location Search Autocomplete ----------------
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
      map.easeTo({
        center: [lon, lat],
        zoom: isMobileViewport() ? 9.1 : 9.7,
        padding: getEasePadding(),
        duration: 500,
      });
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
    const first = workSuggestionsEl.querySelector<HTMLButtonElement>(".work-sug-item");
    first?.click();
  } else if (ev.key === "Escape") {
    workSuggestionsEl.hidden = true;
  }
});

// ---------------- Family Home Finder Controls ----------------
spotFiltersToggleBtn.addEventListener("click", () => {
  const open = spotFiltersDrawerEl.hidden;
  spotFiltersDrawerEl.hidden = !open;
  spotFiltersToggleBtn.setAttribute("aria-expanded", String(open));
  spotFiltersCaretEl.textContent = open ? "Hide ▴" : "Filters & Map ▾";
});

function bindSpotSeg(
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
    refreshAvoidLayers();
    requestSpotSpread(currentWork.lat, currentWork.lon, false);
  });
}

bindSpotSeg(spotCommuteModeGroupEl, "cmode", (v) => {
  spotCommuteMode = v as CommuteMode;
});
bindSpotSeg(spotHomeTypeGroupEl, "htype", (v) => {
  spotHomeType = v as HomeTypeFilter;
});
bindSpotSeg(spotCommuteGroupEl, "cmin", (v) => {
  spotMaxCommuteMin = Number(v);
});
bindSpotSeg(spotTrafficGroupEl, "tprof", (v) => {
  if (v === "free-flow") {
    trafficEnabled = false;
  } else {
    trafficEnabled = true;
    selectedTimeProfile = v as TrafficProfileId;
  }
  trafficToggle.checked = trafficEnabled;
  syncTrafficUi();
});
bindSpotSeg(spotRoomsGroupEl, "rooms", (v) => {
  spotMinRooms = Number(v);
});
bindSpotSeg(spotSchModeGroupEl, "smode", (v) => {
  spotSchoolMode = v as SchoolTravelMode;
});
bindSpotSeg(spotTierGroupEl, "stier", (v) => {
  spotSchoolTier = v as SchoolTierFilter;
});
bindSpotSeg(spotSchTypeGroupEl, "stype", (v) => {
  spotSchoolType = v as SchoolTypeFilter;
});
bindSpotSeg(spotAvoidGroupEl, "akm", (v) => {
  spotMinAvoidKm = Number(v);
});

spotBudgetSlider.addEventListener("input", () => {
  const m = Number(spotBudgetSlider.value);
  spotMaxBudgetDkk = Math.round(m * 1_000_000);
  spotBudgetValEl.textContent = `${m.toFixed(1)}M DKK`;
  requestSpotSpread(currentWork.lat, currentWork.lon, false);
});

spotSortSelect.addEventListener("change", () => {
  spotSortBy = spotSortSelect.value as HomeSortBy;
  requestSpotSpread(currentWork.lat, currentWork.lon, false);
});

spotSavedBtn.addEventListener("click", () => {
  showSavedOnly = !showSavedOnly;
  renderSpotHouses(lastSpotHouses, lastSpotTotal, lastSpotDream);
});

spotSteinerToggle.addEventListener("change", () => {
  spotSteinerOnly = spotSteinerToggle.checked;
  requestSpotSpread(currentWork.lat, currentWork.lon, false);
});

spotTogglePrev.addEventListener("change", () => {
  spotIncludePrev = spotTogglePrev.checked;
  refreshAvoidLayers();
  requestSpotSpread(currentWork.lat, currentWork.lon, false);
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

// ---------------- Secondary Controls (Schools, Drive, Optimizer) ----------------
function bindSchoolSeg(container: HTMLElement, attr: string, onSelect: (val: string) => void): void {
  container.addEventListener("click", (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>(".seg-btn");
    if (!btn) return;
    const val = btn.dataset[attr];
    if (!val) return;
    container.querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
    onSelect(val);
    requestSchoolZones();
    requestSchoolHome(currentSchoolHome.lat, currentSchoolHome.lon, false);
  });
}

bindSchoolSeg(schoolModeGroupEl, "mode", (v) => (schoolTravelMode = v as SchoolTravelMode));
bindSchoolSeg(schoolTimeGroupEl, "min", (v) => (schoolMaxMin = Number(v)));
bindSchoolSeg(schoolTypeGroupEl, "stype", (v) => (schoolTypeFilter = v as SchoolTypeFilter));
bindSchoolSeg(schoolRankGroupEl, "rank", (v) => (schoolRankBy = v as SchoolRankMetric));
bindSchoolSeg(schoolTierGroupEl, "tier", (v) => (schoolTierFilter = v as SchoolTierFilter));

SCHOOL_AREAS.forEach((area, idx) => {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = idx === 0 ? "preset-btn active" : "preset-btn";
  btn.textContent = area.name;
  btn.addEventListener("click", () => {
    schoolCityButtonsEl.querySelectorAll(".preset-btn").forEach((el) => el.classList.remove("active"));
    btn.classList.add("active");
    map.easeTo({
      center: [area.lon, area.lat],
      zoom: isMobileViewport() ? area.zoom - 0.5 : area.zoom,
      padding: getEasePadding(),
      duration: 500,
    });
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
      if (candidateMarkerAttached) {
        candidateMarker.remove();
        candidateMarkerAttached = false;
      }
      setSourceData("m2-gain", EMPTY_FC);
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
    map.easeTo({
      center: [city.lon, city.lat],
      zoom: isMobileViewport() ? city.zoom - 0.6 : city.zoom,
      padding: getEasePadding(),
      duration: 500,
    });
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
    if (appMode === "drive") requestIsochrone(currentOrigin.lat, currentOrigin.lon, false);
    else if (appMode === "optimizer") {
      renderRankedSites([]);
      requestM2Baseline();
    }
  });
  timePillsEl.appendChild(btn);
});

trafficToggle.addEventListener("change", () => {
  trafficEnabled = trafficToggle.checked;
  syncTrafficUi();
  if (appMode === "drive") requestIsochrone(currentOrigin.lat, currentOrigin.lon, false);
  else if (appMode === "optimizer") {
    renderRankedSites([]);
    requestM2Baseline();
  }
});

syncTrafficUi();
syncCustomizeSummary();

// Start loading all datasets in Web Worker immediately
postWorker({
  type: "init",
  graphUrl: GRAPH_URL,
  popUrl: POP_URL,
  facilitiesUrl: FACILITIES_URL,
  schoolsUrl: SCHOOLS_URL,
  incomeUrl: INCOME_URL,
  avoidUrl: AVOID_URL,
  housesUrl: HOUSES_URL,
  greenUrl: GREEN_URL,
  transitUrl: TRANSIT_URL,
});
