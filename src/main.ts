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
  IncomeDataset,
  ScoredHouse,
} from "./engine/livability.ts";
import type { WorkerRequest, WorkerResponse } from "./worker/reach.worker.ts";

const GRAPH_URL = "/data/denmark-car.bin";
const POP_URL = "/data/denmark-pop.bin";
const FACILITIES_URL = "/data/denmark-facilities.json";
const SCHOOLS_URL = "/data/denmark-schools.json";
const INCOME_URL = "/data/denmark-income.geojson";
const AVOID_URL = "/data/denmark-avoid-areas.json";
const HOUSES_URL = "/data/denmark-houses.json";
const THRESHOLDS_SEC = [900, 1800, 2700, 3600]; // 15, 30, 45, 60 min

type AppMode = "spot" | "schools" | "drive" | "optimizer";

const WORK_PRESETS: readonly { name: string; lat: number; lon: number; zoom: number }[] = [
  { name: "CPH Center", lat: 55.6761, lon: 12.5683, zoom: 9.2 },
  { name: "Lyngby / DTU", lat: 55.7856, lon: 12.5214, zoom: 9.4 },
  { name: "Ballerup", lat: 55.7314, lon: 12.3633, zoom: 9.3 },
  { name: "Ørestad", lat: 55.6295, lon: 12.5790, zoom: 9.2 },
  { name: "Aarhus", lat: 56.1572, lon: 10.2107, zoom: 9.2 },
  { name: "Odense", lat: 55.4038, lon: 10.4024, zoom: 9.2 },
  { name: "Billund", lat: 55.7335, lon: 9.1180, zoom: 9.0 },
];

const SCHOOL_AREAS: readonly { name: string; lat: number; lon: number; zoom: number }[] = [
  { name: "Østerbro / CPH", lat: 55.7015, lon: 12.5785, zoom: 12.4 },
  { name: "Frederiksberg", lat: 55.6794, lon: 12.5346, zoom: 12.6 },
  { name: "Gentofte / Hellerup", lat: 55.7360, lon: 12.5670, zoom: 12.2 },
  { name: "Lyngby / Holte", lat: 55.7740, lon: 12.5020, zoom: 11.8 },
  { name: "Aarhus", lat: 56.1530, lon: 10.2050, zoom: 12.0 },
  { name: "Odense", lat: 55.3980, lon: 10.3880, zoom: 12.0 },
  { name: "Aalborg", lat: 57.0480, lon: 9.9180, zoom: 12.0 },
];

interface PresetCity {
  name: string;
  lat: number;
  lon: number;
  zoom: number;
}

const PRESETS: PresetCity[] = [
  { name: "Copenhagen", lat: 55.6761, lon: 12.5683, zoom: 8.6 },
  { name: "Roskilde", lat: 55.6415, lon: 12.0803, zoom: 8.5 },
  { name: "Odense", lat: 55.4038, lon: 10.4024, zoom: 8.4 },
  { name: "Aarhus", lat: 56.1572, lon: 10.2107, zoom: 8.3 },
  { name: "Aalborg", lat: 57.0488, lon: 9.9217, zoom: 8.3 },
  { name: "Esbjerg", lat: 55.4765, lon: 8.4594, zoom: 8.4 },
];

// Lightweight Danish towns reference for zero-network reverse labeling of optimal candidate sites
const DANISH_TOWNS: readonly [string, number, number][] = [
  ["Copenhagen", 55.6761, 12.5683],
  ["Frederiksberg", 55.6794, 12.5346],
  ["Ballerup", 55.7314, 12.3633],
  ["Taastrup", 55.6500, 12.3000],
  ["Stenløse / Egedal", 55.7686, 12.2000],
  ["Roskilde", 55.6415, 12.0803],
  ["Køge", 55.4580, 12.1821],
  ["Hillerød", 55.9279, 12.3008],
  ["Helsinge / Gribskov", 56.0230, 12.1970],
  ["Frederikssund", 55.8396, 12.0690],
  ["Helsingør", 56.0361, 12.6136],
  ["Ringsted", 55.4426, 11.7901],
  ["Holbæk", 55.7175, 11.7128],
  ["Kalundborg", 55.6795, 11.0886],
  ["Slagelse", 55.4028, 11.3546],
  ["Næstved", 55.2299, 11.7609],
  ["Vordingborg", 55.0080, 11.9110],
  ["Nykøbing Falster", 54.7691, 11.8743],
  ["Nakskov", 54.8304, 11.1357],
  ["Rønne (Bornholm)", 55.1009, 14.7066],
  ["Odense", 55.4038, 10.4024],
  ["Svendborg", 55.0598, 10.6068],
  ["Nyborg", 55.3127, 10.7896],
  ["Middelfart", 55.5059, 9.7305],
  ["Sønderborg", 54.9090, 9.7922],
  ["Aabenraa", 55.0443, 9.4174],
  ["Haderslev", 55.2533, 9.4898],
  ["Kolding", 55.4904, 9.4722],
  ["Fredericia", 55.5657, 9.7526],
  ["Vejle", 55.7093, 9.5357],
  ["Esbjerg", 55.4765, 8.4594],
  ["Varde", 55.6211, 8.4807],
  ["Horsens", 55.8607, 9.8503],
  ["Skanderborg", 56.0365, 9.9277],
  ["Silkeborg", 56.1697, 9.5451],
  ["Herning", 56.1393, 8.9738],
  ["Holstebro", 56.3601, 8.6161],
  ["Ringkøbing", 56.0901, 8.2440],
  ["Aarhus", 56.1572, 10.2107],
  ["Randers", 56.4607, 10.0364],
  ["Grenaa", 56.4158, 10.8783],
  ["Viborg", 56.4532, 9.4020],
  ["Skive", 56.5667, 9.0333],
  ["Thisted", 56.9552, 8.6949],
  ["Hobro", 56.6431, 9.7903],
  ["Aalborg", 57.0488, 9.9217],
  ["Hjørring", 57.4642, 9.9823],
  ["Frederikshavn", 57.4407, 10.5366],
  ["Skagen", 57.7209, 10.5839],
];

function nearestDanishPlace(lat: number, lon: number): string {
  let best = "Denmark";
  let bestDist = Infinity;
  const cosLat = Math.cos((lat * Math.PI) / 180);
  for (const [name, la, lo] of DANISH_TOWNS) {
    const d = Math.hypot((la - lat) * 111.32, (lo - lon) * 111.32 * cosLat);
    if (d < bestDist) {
      bestDist = d;
      best = name;
    }
  }
  return bestDist < 12 ? `Near ${best}` : `${best} area (~${Math.round(bestDist)} km)`;
}

function fmtPop(n: number): string {
  const r = Math.round(n);
  if (r >= 1_000_000) return `${(r / 1_000_000).toFixed(2)}M`;
  if (r >= 10_000) return `${(r / 1000).toFixed(1)}k`;
  return r.toLocaleString();
}

// DOM elements
const statusRow = document.getElementById("status-row")!;
const statusText = document.getElementById("status-text")!;
const spinner = document.getElementById("spinner")!;
const metricsEl = document.getElementById("metrics")!;
const metricTotal = document.getElementById("metric-total")!;
const metricSolve = document.getElementById("metric-solve")!;
const metricContour = document.getElementById("metric-contour")!;
const metricNodes = document.getElementById("metric-nodes")!;
const metricGraph = document.getElementById("metric-graph")!;
const presetButtonsEl = document.getElementById("preset-buttons")!;
const probePill = document.getElementById("probe-pill")!;
const probeText = document.getElementById("probe-text")!;
const trafficToggle = document.getElementById("traffic-toggle") as HTMLInputElement;
const trafficToggleLabel = document.getElementById("traffic-toggle-label")!;
const timePillsEl = document.getElementById("time-pills")!;
const trafficNoteEl = document.getElementById("traffic-note")!;
const hudEl = document.getElementById("hud")!;
const sheetToggleBtn = document.getElementById("sheet-toggle")!;
const sheetSummaryEl = document.getElementById("sheet-summary")!;
const sheetChevronEl = document.getElementById("sheet-chevron")!;
const mobileLatencyEl = document.getElementById("mobile-latency")!;
const mobileLegendEl = document.getElementById("mobile-legend")!;

// Mode, Milestone 2, Schools & Spot Finder DOM
const tabSpotBtn = document.getElementById("tab-spot")!;
const tabDriveBtn = document.getElementById("tab-drive")!;
const tabOptBtn = document.getElementById("tab-optimizer")!;
const tabSchoolsBtn = document.getElementById("tab-schools")!;
const trafficPanelEl = document.getElementById("traffic-panel")!;
const panelSpotEl = document.getElementById("panel-spot")!;
const panelDriveEl = document.getElementById("panel-drive")!;
const panelOptEl = document.getElementById("panel-optimizer")!;
const panelSchoolsEl = document.getElementById("panel-schools")!;
const spotBudgetSlider = document.getElementById("spot-budget-slider") as HTMLInputElement;
const spotBudgetValEl = document.getElementById("spot-budget-val")!;
const spotCommuteGroupEl = document.getElementById("spot-commute-group")!;
const spotSchModeGroupEl = document.getElementById("spot-schmode-group")!;
const spotTierGroupEl = document.getElementById("spot-tier-group")!;
const spotAvoidGroupEl = document.getElementById("spot-avoid-group")!;
const spotTogglePrev = document.getElementById("spot-toggle-prev") as HTMLInputElement;
const spotToggleIncome = document.getElementById("spot-toggle-income") as HTMLInputElement;
const spotToggleHouses = document.getElementById("spot-toggle-houses") as HTMLInputElement;
const spotToggleAvoid = document.getElementById("spot-toggle-avoid") as HTMLInputElement;
const spotSummaryEl = document.getElementById("spot-summary")!;
const spotHousesTitleEl = document.getElementById("spot-houses-title")!;
const spotHousesBadgeEl = document.getElementById("spot-houses-badge")!;
const spotHousesListEl = document.getElementById("spot-houses-list")!;
const spotWorkButtonsEl = document.getElementById("spot-work-buttons")!;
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

const isMobileViewport = () => window.matchMedia("(max-width: 720px)").matches;

function setMobileSheetExpanded(expanded: boolean): void {
  hudEl.classList.toggle("expanded", expanded);
  sheetToggleBtn.setAttribute("aria-expanded", String(expanded));
  sheetChevronEl.textContent = expanded ? "Hide ▾" : "Details ▴";
}

sheetToggleBtn.addEventListener("click", () => {
  setMobileSheetExpanded(!hudEl.classList.contains("expanded"));
});

// Initialize MapLibre with free OpenFreeMap Positron vector basemap
const map = new maplibregl.Map({
  container: "map",
  center: isMobileViewport() ? [12.18, 55.62] : [12.0, 55.6761],
  zoom: isMobileViewport() ? 7.9 : 8.6,
  style: "https://tiles.openfreemap.org/styles/positron",
});

map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

// Mode 1 draggable origin pin
const markerEl = document.createElement("div");
markerEl.className = "origin-marker";
const originMarker = new maplibregl.Marker({ element: markerEl, draggable: true })
  .setLngLat([PRESETS[0].lon, PRESETS[0].lat]);

// Mode 2 draggable candidate facility pin (added to map when active)
const candEl = document.createElement("div");
candEl.className = "candidate-marker";
const candidateMarker = new maplibregl.Marker({ element: candEl, draggable: true });
let candidateMarkerAttached = false;
let optPinMarkers: maplibregl.Marker[] = [];

// Schools draggable home pin & active scorecard popup
const homeEl = document.createElement("div");
homeEl.className = "home-marker";
const homeMarker = new maplibregl.Marker({ element: homeEl, draggable: true });
let homeMarkerAttached = false;
let activeSchoolPopup: maplibregl.Popup | null = null;

// Spot Finder draggable Work/Office pin
const workEl = document.createElement("div");
workEl.className = "work-marker";
const workMarker = new maplibregl.Marker({ element: workEl, draggable: true })
  .setLngLat([WORK_PRESETS[0].lon, WORK_PRESETS[0].lat])
  .addTo(map);
let workMarkerAttached = true;

// Offscreen canvas for rendering smooth Green-Amber-Red Spot Finder raster
const spotCanvas = document.createElement("canvas");
const TRANSPARENT_1PX =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

// State & Web Worker coordination
const worker = new Worker(new URL("./worker/reach.worker.ts", import.meta.url), {
  type: "module",
});

let appMode: AppMode = "spot";
let workerReady = false;
let m2Ready = false;
let schoolsReady = false;
let livabilityReady = false;
let schoolsCount = 0;
let housesCount = 0;
let mapLoaded = false;
let requestSeq = 0;
let inFlight = false;
let currentOrigin = { lat: PRESETS[0].lat, lon: PRESETS[0].lon };
let trafficEnabled = true;
let selectedTimeProfile: TrafficProfileId = "midday";
let selectedLayer: FacilityLayerId = "hospitals";
let currentCandidate: { lat: number; lon: number } | null = null;
let rankedSites: RankedSite[] = [];
let queuedOrigin: { lat: number; lon: number } | null = null;
let queuedCandidate: { lat: number; lon: number } | null = null;
let queuedSchoolHome: { lat: number; lon: number } | null = null;
let schoolTravelMode: SchoolTravelMode = "bike";
let schoolMaxMin = 10;
let schoolTypeFilter: SchoolTypeFilter = "all";
let schoolRankBy: SchoolRankMetric = "gpa";
let schoolTierFilter: SchoolTierFilter = "top10";
let currentSchoolHome = { lat: SCHOOL_AREAS[0].lat, lon: SCHOOL_AREAS[0].lon };
let schoolHomeInFlight = false;

// Spot Finder state
let currentWork = { lat: WORK_PRESETS[0].lat, lon: WORK_PRESETS[0].lon };
let spotMaxCommuteMin = 45;
let spotMaxBudgetDkk = 6_000_000;
let spotSchoolMode: SchoolTravelMode = "bike";
let spotSchoolTier: SchoolTierFilter = "top25";
let spotMinAvoidKm = 2.5;
let spotIncludePrev = true;
let spotShowIncome = false;
let spotShowHouses = true;
let spotShowAvoid = true;
let spotInFlight = false;
let queuedWork: { lat: number; lon: number } | null = null;
let lastSpotQueryStartMs = 0;
let cachedAvoidDataset: AvoidAreasDataset | null = null;
let cachedIncomeDataset: IncomeDataset | null = null;
let pendingSpotRaster: {
  url: string;
  coords: [[number, number], [number, number], [number, number], [number, number]];
} | null = null;

let lastQueryStartMs = 0;
let lastSchoolQueryStartMs = 0;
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

const EMPTY_FC: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

function ensureMapLayers(): void {
  if (map.getSource("isochrones")) return;

  const firstSymbolId = map.getStyle().layers?.find((l) => l.type === "symbol")?.id;

  // 1. Mode 1 Drive Isochrones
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
          15, 0.34,
          30, 0.25,
          45, 0.20,
          60, 0.16,
          0.16,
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

  // 2. Mode 2 Existing Multi-Source Coverage Baseline
  map.addSource("m2-baseline", { type: "geojson", data: EMPTY_FC });
  map.addLayer(
    {
      id: "m2-baseline-fill",
      type: "fill",
      source: "m2-baseline",
      layout: { visibility: "none" },
      paint: {
        "fill-color": "#3b82f6",
        "fill-opacity": 0.11,
      },
    },
    firstSymbolId,
  );
  map.addLayer(
    {
      id: "m2-baseline-outline",
      type: "line",
      source: "m2-baseline",
      layout: { visibility: "none" },
      paint: {
        "line-color": "#60a5fa",
        "line-width": 1.1,
        "line-opacity": 0.55,
      },
    },
    firstSymbolId,
  );

  // 3. Mode 2 Candidate Pin Coverage Gain Zone (bright emerald territory won by new facility)
  map.addSource("m2-gain", { type: "geojson", data: EMPTY_FC });
  map.addLayer(
    {
      id: "m2-gain-fill",
      type: "fill",
      source: "m2-gain",
      layout: { visibility: "none" },
      paint: {
        "fill-color": "#10b981",
        "fill-opacity": 0.34,
      },
    },
    firstSymbolId,
  );
  map.addLayer(
    {
      id: "m2-gain-outline",
      type: "line",
      source: "m2-gain",
      layout: { visibility: "none" },
      paint: {
        "line-color": "#059669",
        "line-width": 2.2,
        "line-opacity": 0.95,
      },
    },
    firstSymbolId,
  );

  // 4. Mode 2 Existing Facility Dots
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

  // 5. Schools Mode: Top-School Sweet-Spot Zones (Gold/Amber union polygons)
  map.addSource("schools-zones", { type: "geojson", data: EMPTY_FC });
  map.addLayer(
    {
      id: "schools-zones-fill",
      type: "fill",
      source: "schools-zones",
      layout: { visibility: "none" },
      paint: {
        "fill-color": [
          "case",
          ["<=", ["get", "thresholdMin"], 5.5], "#eab308",
          "#f59e0b",
        ],
        "fill-opacity": [
          "case",
          ["<=", ["get", "thresholdMin"], 5.5], 0.24,
          0.16,
        ],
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
      paint: {
        "line-color": "#d97706",
        "line-width": 1.4,
        "line-opacity": 0.72,
      },
    },
    firstSymbolId,
  );

  // 6. Schools Mode: Home Pin exact Walk/Bike reachability ring (Cyan)
  map.addSource("schools-home", { type: "geojson", data: EMPTY_FC });
  map.addLayer(
    {
      id: "schools-home-fill",
      type: "fill",
      source: "schools-home",
      layout: { visibility: "none" },
      paint: {
        "fill-color": "#06b6d4",
        "fill-opacity": 0.14,
      },
    },
    firstSymbolId,
  );
  map.addLayer(
    {
      id: "schools-home-outline",
      type: "line",
      source: "schools-home",
      layout: { visibility: "none" },
      paint: {
        "line-color": "#0891b2",
        "line-width": 2.4,
        "line-opacity": 0.95,
      },
    },
    firstSymbolId,
  );

  // 7. Schools Mode: All 1,228 Official Ranked Schools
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
        3, "#facc15", // Top 10% Gold
        2, "#34d399", // Top 25% Emerald
        1, "#60a5fa", // Mid Sky
        "#94a3b8",    // Lower Slate
      ],
      "circle-stroke-color": [
        "case",
        ["==", ["get", "q"], 1], "#0f172a",
        "#ffffff",
      ],
      "circle-stroke-width": [
        "case",
        ["==", ["get", "q"], 1], 2.0,
        1.0,
      ],
      "circle-opacity": [
        "case",
        ["==", ["get", "q"], 1], 0.98,
        0.58,
      ],
    },
  });

  map.on("mouseenter", "schools-dots", () => {
    if (appMode === "schools") map.getCanvas().style.cursor = "pointer";
  });
  map.on("mouseleave", "schools-dots", () => {
    map.getCanvas().style.cursor = "";
  });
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

  // 8. Spot Finder: 98-Municipality Official 2025 Median Salary Choropleth (Danmarks Statistik)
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
        "fill-opacity": 0.42,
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
      paint: {
        "line-color": "#475569",
        "line-width": 0.9,
        "line-opacity": 0.55,
      },
    },
    firstSymbolId,
  );

  // 9. Spot Finder: Continuous Green <-> Amber <-> Red Raster Spread from Work Pin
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
        "raster-opacity": 0.88,
        "raster-resampling": "linear",
        "raster-fade-duration": 0,
      },
    },
    firstSymbolId,
  );

  // 10. Spot Finder: Subtle Work Commute Reference Rings
  map.addSource("spot-rings", { type: "geojson", data: EMPTY_FC });
  map.addLayer(
    {
      id: "spot-rings-outline",
      type: "line",
      source: "spot-rings",
      layout: { visibility: "visible" },
      paint: {
        "line-color": "#0f172a",
        "line-width": 1.3,
        "line-opacity": 0.48,
        "line-dasharray": [3, 2],
      },
    },
    firstSymbolId,
  );

  // 11. Spot Finder: Official Dec 2025 Avoid Zones (Parallelsamfund / Udsatte / Forebyggelse)
  map.addSource("spot-avoid-rings", { type: "geojson", data: EMPTY_FC });
  map.addLayer(
    {
      id: "spot-avoid-fill",
      type: "fill",
      source: "spot-avoid-rings",
      layout: { visibility: "visible" },
      paint: {
        "fill-color": [
          "match",
          ["get", "cat"],
          "parallelsamfund", "#dc2626",
          "udsat", "#ef4444",
          "#f97316",
        ],
        "fill-opacity": 0.14,
      },
    },
    firstSymbolId,
  );
  map.addLayer(
    {
      id: "spot-avoid-outline",
      type: "line",
      source: "spot-avoid-rings",
      layout: { visibility: "visible" },
      paint: {
        "line-color": [
          "match",
          ["get", "cat"],
          "parallelsamfund", "#dc2626",
          "udsat", "#ef4444",
          "#ea580c",
        ],
        "line-width": 1.6,
        "line-dasharray": [2, 2],
        "line-opacity": 0.82,
      },
    },
    firstSymbolId,
  );

  map.addSource("spot-avoid-pts", { type: "geojson", data: EMPTY_FC });
  map.addLayer({
    id: "spot-avoid-dots",
    type: "circle",
    source: "spot-avoid-pts",
    layout: { visibility: "visible" },
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 3, 10, 5.5, 13, 7],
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

  // 12. Spot Finder: Active Affordable House Offer Pins (Boligsiden)
  map.addSource("spot-houses", { type: "geojson", data: EMPTY_FC });
  map.addLayer({
    id: "spot-houses-dots",
    type: "circle",
    source: "spot-houses",
    layout: { visibility: "visible" },
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 7, 3.8, 10, 6.2, 13, 8.2],
      "circle-color": [
        "step",
        ["get", "score"],
        "#f59e0b",
        60, "#84cc16",
        74, "#10b981",
      ],
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": 1.8,
      "circle-opacity": 0.96,
    },
  });

  map.on("mouseenter", "spot-houses-dots", () => {
    if (appMode === "spot") map.getCanvas().style.cursor = "pointer";
  });
  map.on("mouseleave", "spot-houses-dots", () => {
    map.getCanvas().style.cursor = "";
  });
  map.on("click", "spot-houses-dots", (e) => {
    if (appMode !== "spot") return;
    const feat = e.features?.[0];
    if (!feat || feat.geometry.type !== "Point") return;
    e.originalEvent.stopPropagation();
    const p = feat.properties as Record<string, unknown>;
    const [lon, lat] = feat.geometry.coordinates;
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
        t: Number(p.t) === 1 ? 1 : 0,
        a: String(p.a ?? ""),
        k: String(p.k ?? ""),
        kc: "",
        lat,
        lon,
        u: 0,
      },
      score: Number(p.score ?? 0),
      commuteMin: Number(p.commuteMin ?? 0),
      bestSchoolName: String(p.schName ?? "") || null,
      bestSchoolGpa: Number(p.schGpa ?? 0) || null,
      bestSchoolRank: null,
      bestSchoolType: null,
      schoolTravelMin: Number(p.schMin ?? -1) >= 0 ? Number(p.schMin) : null,
      nearestAvoidKm: Number(p.avKm ?? 99),
      nearestAvoidName: String(p.avName ?? ""),
      muniMedDisp: Number(p.medDisp ?? 0) || null,
      muniAvgWage: Number(p.avgWage ?? 0) || null,
    });
  });

  map.on("mouseenter", "spot-avoid-dots", () => {
    if (appMode === "spot") map.getCanvas().style.cursor = "pointer";
  });
  map.on("mouseleave", "spot-avoid-dots", () => {
    map.getCanvas().style.cursor = "";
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
        ? "Official Parallelsamfund (Dec 2025)"
        : p.cat === "udsat"
          ? "Official Udsat boligområde (Dec 2025)"
          : "Official Forebyggelsesområde (Dec 2025)";
    if (activeSchoolPopup) activeSchoolPopup.remove();
    activeSchoolPopup = new maplibregl.Popup({ className: "school-popup", offset: 10 })
      .setLngLat([lon, lat])
      .setHTML(
        `<div class="sp-title">${escapeHtml(String(p.n ?? ""))}</div>
         <div class="sp-sub">${escapeHtml(String(p.k ?? ""))} · ${catLbl}</div>
         <div class="sp-ranks">Avoidance radius: ${spotMinAvoidKm.toFixed(1)} km</div>`,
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
    probeText.textContent = `${p.name}: Median disp. ${medK}k DKK/yr (#${p.rankMed}) · Avg salary ${wageK}k`;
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

  if (activeSchoolPopup && !isSchools && !isSpot) {
    activeSchoolPopup.remove();
    activeSchoolPopup = null;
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

// Mode 1 query
function requestIsochrone(lat: number, lon: number, moveMarker = true): void {
  currentOrigin = { lat, lon };
  if (moveMarker) originMarker.setLngLat([lon, lat]);
  if (!workerReady) {
    queuedOrigin = { lat, lon };
    return;
  }
  if (inFlight) {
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

// Mode 2 baseline + optional candidate re-eval
function requestM2Baseline(): void {
  if (!workerReady || !m2Ready) return;
  const cfg = FACILITY_LAYERS[selectedLayer];
  m2CoverageTitleEl.textContent = `${cfg.label} (≤ ${cfg.targetSec / 60} min)`;
  m2CoverageMetaEl.textContent = "Computing multi-source baseline…";
  m2OptMsEl.textContent = "48 hotspots";
  lastQueryStartMs = performance.now();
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

function renderImpactCard(impact: CandidateImpact, roundTripMs: number): void {
  const cfg = FACILITY_LAYERS[selectedLayer];
  m2ImpactCardEl.hidden = false;
  m2ImpactPlaceEl.textContent = nearestDanishPlace(impact.lat, impact.lon);
  m2ImpactMsEl.textContent = `${roundTripMs.toFixed(1)} ms`;
  m2ImpactNewlyEl.textContent = `+${fmtPop(impact.newlyCoveredPop)}`;
  m2ImpactNewlyLabelEl.textContent = `newly ≤ ${cfg.targetSec / 60} min (→ ${impact.newCoveragePct.toFixed(1)}%)`;
  m2ImpactImprovedEl.textContent = `${fmtPop(impact.improvedPop)} people`;
  m2ImpactSavedEl.textContent =
    impact.improvedPop > 0 ? `-${impact.avgTimeSavedMin.toFixed(1)} min` : "0.0 min";
  mobileLatencyEl.textContent = `+${fmtPop(impact.newlyCoveredPop)}`;
  if (impact.gainGeojson) {
    setSourceData("m2-gain", impact.gainGeojson as unknown as GeoJSON.FeatureCollection);
  } else {
    setSourceData("m2-gain", EMPTY_FC);
  }
}

function renderRankedSites(sites: RankedSite[], activeRank = 1): void {
  rankedSites = sites;
  clearOptMarkers();
  m2RankedListEl.innerHTML = "";
  if (sites.length === 0) {
    m2RankedWrapEl.hidden = true;
    return;
  }
  m2RankedWrapEl.hidden = false;

  sites.forEach((s) => {
    // Map badge marker (#1..#5)
    const pin = document.createElement("div");
    pin.className = "opt-pin-marker";
    pin.textContent = String(s.rank);
    pin.title = `#${s.rank} ${nearestDanishPlace(s.lat, s.lon)}: +${fmtPop(s.newlyCoveredPop)}`;
    pin.addEventListener("click", (ev) => {
      ev.stopPropagation();
      selectRankedSite(s);
    });
    const m = new maplibregl.Marker({ element: pin }).setLngLat([s.lon, s.lat]).addTo(map);
    optPinMarkers.push(m);

    // HUD list row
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
  map.easeTo({ center: [site.lon, site.lat], zoom: Math.max(map.getZoom(), 9.2), duration: 450 });
  requestM2Candidate(site.lat, site.lon, true);
  if (isMobileViewport()) setMobileSheetExpanded(false);
}

// ---------------- Schools Mode Functions ----------------
function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === '"' ? "&quot;" : "&#39;",
  );
}

function showSchoolPopup(school: SchoolRecord, travelMin?: number): void {
  if (activeSchoolPopup) activeSchoolPopup.remove();
  const kind = school.t === 0 ? "Public (Folkeskole)" : "Private / Friskole";
  const ueStr = `${school.ue >= 0 ? "+" : ""}${school.ue.toFixed(1)}`;
  const ueCls = school.ue > 0 ? "pos" : school.ue < 0 ? "neg" : "";
  const modeLabel = schoolTravelMode === "walk" ? "walk" : "bike";
  const travelLine =
    travelMin !== undefined
      ? ` · <strong>${travelMin.toFixed(1)} min ${modeLabel}</strong> from Home`
      : "";
  const html = `
    <div class="sp-title">${escapeHtml(school.n)}</div>
    <div class="sp-sub">${kind} · ${escapeHtml(school.k)}${school.a ? `<br>${escapeHtml(school.a)}` : ""}</div>
    <div class="sp-grid">
      <div class="sp-stat"><span class="sp-stat-lbl">3-Yr GPA</span><span class="sp-stat-val gold">${school.g.toFixed(1)}</span></div>
      <div class="sp-stat"><span class="sp-stat-lbl">Expected</span><span class="sp-stat-val">${school.e.toFixed(1)}</span></div>
      <div class="sp-stat"><span class="sp-stat-lbl">Effect (UE)</span><span class="sp-stat-val ${ueCls}">${ueStr}</span></div>
    </div>
    <div class="sp-ranks">Rank #${school.rg} GPA · #${school.ru} UE${school.sig ? " (sig.)" : ""}${travelLine}</div>
  `;
  activeSchoolPopup = new maplibregl.Popup({
    className: "school-popup",
    offset: 12,
    closeOnClick: true,
  })
    .setLngLat([school.lon, school.lat])
    .setHTML(html)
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
  lastSchoolQueryStartMs = performance.now();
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

function renderReachableSchools(
  reachable: ReachableSchool[],
  qualifyingCount: number,
  roundTripMs: number,
): void {
  const modeWord = schoolTravelMode === "walk" ? "walk" : "bike";
  schoolHomeTitleEl.textContent = `Reachable ≤ ${schoolMaxMin}m ${modeWord}`;
  schoolHomeBadgeEl.textContent =
    reachable.length > 0
      ? `${reachable.length} found (${qualifyingCount} top) · ${roundTripMs.toFixed(1)} ms`
      : `0 found · ${roundTripMs.toFixed(1)} ms`;

  if (appMode === "schools") {
    mobileLatencyEl.textContent =
      qualifyingCount > 0 ? `${qualifyingCount} top` : `${reachable.length} sch`;
  }

  schoolListEl.innerHTML = "";
  if (reachable.length === 0) {
    const empty = document.createElement("div");
    empty.className = "school-empty";
    empty.textContent = `No matching schools within ${schoolMaxMin} min ${modeWord} of this Home pin. Try moving into a gold zone or switching to Bike.`;
    schoolListEl.appendChild(empty);
    return;
  }

  const maxShown = 25;
  for (const item of reachable.slice(0, maxShown)) {
    const s = item.school;
    const rankNum = schoolRankBy === "gpa" ? s.rg : s.ru;
    const ueStr = `${s.ue >= 0 ? "+" : ""}${s.ue.toFixed(1)}`;
    const primaryScore = schoolRankBy === "gpa" ? `${s.g.toFixed(1)}` : `${ueStr} UE`;
    const subMetric =
      schoolRankBy === "gpa"
        ? `UE ${ueStr} · exp ${s.e.toFixed(1)}`
        : `GPA ${s.g.toFixed(1)} · exp ${s.e.toFixed(1)}`;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = item.qualifying ? "school-item qualifying" : "school-item";
    btn.innerHTML = `
      <span class="school-rank-pill">#${rankNum}</span>
      <span class="school-info">
        <span class="school-name-line">
          <span class="school-name">${escapeHtml(s.n)}</span>
          <span class="school-kind ${s.t === 0 ? "pub" : "priv"}">${s.t === 0 ? "Pub" : "Priv"}</span>
        </span>
        <span class="school-meta">${subMetric} · ${escapeHtml(s.k)}</span>
      </span>
      <span class="school-scores">
        <span class="school-gpa">${primaryScore}</span>
        <span class="school-time">${item.travelMin.toFixed(1)}m ${modeWord}</span>
      </span>
    `;
    btn.addEventListener("click", () => {
      map.easeTo({ center: [s.lon, s.lat], zoom: Math.max(map.getZoom(), 13.0), duration: 400 });
      showSchoolPopup(s, item.travelMin);
      if (isMobileViewport()) setMobileSheetExpanded(false);
    });
    schoolListEl.appendChild(btn);
  }
}

// ---------------- Spot Finder (Livability Spread) Functions ----------------
function fmtDkk(dkk: number): string {
  if (dkk >= 1_000_000) return `${(dkk / 1_000_000).toFixed(2).replace(/\.00$/, "")}M`;
  return `${Math.round(dkk / 1000)}k`;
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

  const ringFc: GeoJSON.FeatureCollection = {
    type: "FeatureCollection",
    features: filtered.map((a) => ({
      type: "Feature",
      properties: { n: a.n, k: a.k, cat: a.cat },
      geometry: {
        type: "Polygon",
        coordinates: [makeCircleRing(a.lat, a.lon, spotMinAvoidKm)],
      },
    })),
  };
  const ptFc: GeoJSON.FeatureCollection = {
    type: "FeatureCollection",
    features: filtered.map((a) => ({
      type: "Feature",
      properties: { n: a.n, k: a.k, cat: a.cat },
      geometry: { type: "Point", coordinates: [a.lon, a.lat] },
    })),
  };
  setSourceData("spot-avoid-rings", ringFc);
  setSourceData("spot-avoid-pts", ptFc);
}

function showHousePopup(item: ScoredHouse): void {
  if (activeSchoolPopup) activeSchoolPopup.remove();
  const h = item.house;
  const kind = h.t === 0 ? "Villa" : "Terraced house";
  const schModeLbl = spotSchoolMode === "walk" ? "walk" : "bike";
  const schStr = item.bestSchoolName
    ? `${escapeHtml(item.bestSchoolName)} (GPA ${item.bestSchoolGpa?.toFixed(1)}, ${item.schoolTravelMin?.toFixed(1)}m ${schModeLbl})`
    : item.schoolTravelMin !== null
      ? `Top school in ${item.schoolTravelMin.toFixed(1)}m ${schModeLbl}`
      : `No top school within 10m ${schModeLbl}`;
  const incStr = item.muniMedDisp
    ? `Area median disp. ${Math.round(item.muniMedDisp / 1000)}k DKK/yr${item.muniAvgWage ? ` · avg salary ${Math.round(item.muniAvgWage / 1000)}k` : ""}`
    : "";
  const boligUrl = `https://www.boligsiden.dk/adresse/${encodeURIComponent(h.id)}`;
  const html = `
    <div class="sp-title">${fmtDkk(h.p)} DKK · ${kind}</div>
    <div class="sp-sub">${escapeHtml(h.a)}${h.k ? ` (${escapeHtml(h.k)})` : ""}<br>${h.m2} m² · ${h.r} rooms${h.lot ? ` · ${h.lot} m² lot` : ""}${h.y ? ` · ${h.y}` : ""}${h.e ? ` · Energy ${escapeHtml(h.e)}` : ""}</div>
    <div class="sp-grid">
      <div class="sp-stat"><span class="sp-stat-lbl">Spot Score</span><span class="sp-stat-val pos">${item.score}/100</span></div>
      <div class="sp-stat"><span class="sp-stat-lbl">To Work</span><span class="sp-stat-val">${item.commuteMin.toFixed(0)} min</span></div>
      <div class="sp-stat"><span class="sp-stat-lbl">List Dist</span><span class="sp-stat-val">${item.nearestAvoidKm.toFixed(1)} km</span></div>
    </div>
    <div class="sp-ranks"><strong>School:</strong> ${schStr}${incStr ? `<br>${incStr}` : ""}</div>
    <a class="sp-link" href="${boligUrl}" target="_blank" rel="noopener noreferrer">Open on Boligsiden.dk ↗</a>
  `;
  activeSchoolPopup = new maplibregl.Popup({
    className: "school-popup",
    offset: 12,
    closeOnClick: true,
  })
    .setLngLat([h.lon, h.lat])
    .setHTML(html)
    .addTo(map);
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
  if (!workerReady || !livabilityReady) return;
  if (spotInFlight) {
    queuedWork = { lat, lon };
    return;
  }
  spotInFlight = true;
  queuedWork = null;
  lastSpotQueryStartMs = performance.now();
  postWorker({
    type: "livability-spread",
    requestId: ++requestSeq,
    workLat: lat,
    workLon: lon,
    maxCommuteMin: spotMaxCommuteMin,
    maxBudgetDkk: spotMaxBudgetDkk,
    schoolMode: spotSchoolMode,
    schoolMaxMin: 10,
    schoolType: "all",
    schoolTier: spotSchoolTier,
    minAvoidKm: spotMinAvoidKm,
    includePrevention: spotIncludePrev,
    trafficProfileId: getEffectiveTrafficProfile(),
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

function renderSpotHouses(
  houses: ScoredHouse[],
  matchingTotal: number,
  dreamCount: number,
  roundTripMs: number,
): void {
  spotHousesTitleEl.textContent = `Houses ≤ ${fmtDkk(spotMaxBudgetDkk)} DKK`;
  spotHousesBadgeEl.textContent = `${dreamCount} ideal / ${matchingTotal.toLocaleString()} total · ${roundTripMs.toFixed(0)} ms`;
  spotSummaryEl.textContent =
    `${dreamCount.toLocaleString()} houses hit ALL criteria (≤${spotMaxCommuteMin}m drive · ≤${fmtDkk(spotMaxBudgetDkk)} · top school ≤10m ${spotSchoolMode} · >${spotMinAvoidKm}km clear)`;
  if (appMode === "spot") {
    mobileLatencyEl.textContent = `${dreamCount} ideal`;
  }

  spotHousesListEl.innerHTML = "";
  if (houses.length === 0) {
    const empty = document.createElement("div");
    empty.className = "school-empty";
    empty.textContent = `No houses under ${fmtDkk(spotMaxBudgetDkk)} DKK within ${spotMaxCommuteMin} min of this Work pin. Try raising budget or commute time.`;
    spotHousesListEl.appendChild(empty);
    return;
  }

  for (const item of houses.slice(0, 30)) {
    const h = item.house;
    const scoreCls = item.score >= 74 ? "high" : item.score >= 56 ? "mid" : "low";
    const schPart = item.bestSchoolName
      ? `${item.bestSchoolName} (${item.bestSchoolGpa?.toFixed(1)})`
      : item.schoolTravelMin !== null
        ? `Top school ${item.schoolTravelMin.toFixed(0)}m`
        : "No top school ≤10m";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = item.score >= 74 ? "school-item qualifying" : "school-item";
    btn.innerHTML = `
      <span class="house-score-pill ${scoreCls}">${item.score}</span>
      <span class="school-info">
        <span class="school-name-line">
          <span class="school-name">${escapeHtml(h.a)}</span>
        </span>
        <span class="school-meta">${h.m2}m² · ${h.r}r · ${escapeHtml(schPart)}</span>
      </span>
      <span class="school-scores">
        <span class="house-price">${fmtDkk(h.p)}</span>
        <span class="house-commute">${item.commuteMin.toFixed(0)}m drive</span>
      </span>
    `;
    btn.addEventListener("click", () => {
      map.easeTo({ center: [h.lon, h.lat], zoom: Math.max(map.getZoom(), 12.6), duration: 420 });
      showHousePopup(item);
      if (isMobileViewport()) setMobileSheetExpanded(false);
    });
    spotHousesListEl.appendChild(btn);
  }
}

// Pending data if map hasn't fired "load" yet
let pendingDriveGeojson: GeoJSON.FeatureCollection | null = null;

worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
  const msg = event.data;

  if (msg.type === "progress") {
    const pct = Math.min(100, Math.round((msg.loadedBytes / msg.totalBytes) * 100));
    statusText.textContent = `Downloading Denmark graph… ${pct}%`;
    mobileLatencyEl.textContent = `${pct}%`;
    return;
  }

  if (msg.type === "ready") {
    workerReady = true;
    m2Ready = msg.m2Ready;
    schoolsReady = msg.schoolsReady;
    livabilityReady = msg.livabilityReady;
    schoolsCount = msg.schoolsCount;
    housesCount = msg.housesCount;
    spinner.hidden = true;
    statusRow.classList.add("ready");
    statusText.textContent = `Ready · ${housesCount.toLocaleString()} live houses · ${schoolsCount.toLocaleString()} schools · 98 income areas`;
    metricGraph.textContent = `${(msg.nodeCount / 1000).toFixed(0)}k nodes`;
    metricsEl.hidden = false;
    renderLayerPills();

    if (livabilityReady) {
      postWorker({ type: "livability-static" });
    }

    const initial = queuedOrigin ?? { lat: PRESETS[0].lat, lon: PRESETS[0].lon };
    queuedOrigin = null;
    if (appMode === "spot") {
      requestSpotSpread(currentWork.lat, currentWork.lon, true);
    } else if (appMode === "drive") {
      requestIsochrone(initial.lat, initial.lon);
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
    spinner.hidden = true;
    statusRow.classList.remove("ready");
    statusRow.classList.add("error");
    statusText.textContent = `Error: ${msg.message}`;
    mobileLatencyEl.textContent = "Error";
    return;
  }

  if (msg.type === "result") {
    inFlight = false;
    const roundTripMs = performance.now() - lastQueryStartMs;
    if (msg.geojson && msg.snap) {
      const fc = msg.geojson as unknown as GeoJSON.FeatureCollection;
      if (mapLoaded) setSourceData("isochrones", fc);
      else pendingDriveGeojson = fc;
      metricTotal.textContent = `${roundTripMs.toFixed(1)} ms`;
      if (appMode === "drive") mobileLatencyEl.textContent = `${roundTripMs.toFixed(0)} ms`;
      metricSolve.textContent = `${msg.stats.solveMs.toFixed(1)} ms`;
      metricContour.textContent = `${msg.stats.contourMs.toFixed(1)} ms`;
      metricNodes.textContent = msg.stats.settledNodes.toLocaleString();
      statusText.textContent = `Origin (${msg.snap.lat.toFixed(4)}, ${msg.snap.lon.toFixed(4)}) · ${msg.stats.gridCols}×${msg.stats.gridRows} grid`;
    } else {
      setSourceData("isochrones", EMPTY_FC);
      metricTotal.textContent = "Out of range";
      if (appMode === "drive") mobileLatencyEl.textContent = "No road";
      statusText.textContent = "No Danish road within 15 km of click";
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
      probeText.textContent = `${(msg.travelTimeSec / 60).toFixed(1)} min drive from origin`;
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
    m2CoverageMetaEl.textContent =
      `${fmtPop(s.coveredPopulation)} / ${fmtPop(s.totalPopulation)} Danes · avg ${s.avgAccessMin.toFixed(1)} min · ${s.solveMs.toFixed(0)} ms multi-source`;
    statusText.textContent = `${s.facilityCount} ${FACILITY_LAYERS[s.layerId].label.toLowerCase()} · ${fmtPop(s.underservedPopulation)} underserved`;
    if (appMode === "optimizer" && !currentCandidate) {
      mobileLatencyEl.textContent = `${s.coveragePct.toFixed(1)}%`;
    }

    // Re-evaluate existing candidate pin automatically when traffic or layer changes
    if (currentCandidate) {
      requestM2Candidate(currentCandidate.lat, currentCandidate.lon, false);
    }
    return;
  }

  if (msg.type === "m2-candidate") {
    inFlight = false;
    const roundTripMs = performance.now() - lastQueryStartMs;
    if (msg.impact) {
      renderImpactCard(msg.impact, roundTripMs);
    } else {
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
    m2OptMsEl.textContent = `${msg.elapsedMs.toFixed(0)} ms (${msg.evaluatedCandidates} sites)`;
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
      map.easeTo({ center: [top.lon, top.lat], zoom: 9.0, duration: 550 });
    }
    return;
  }

  if (msg.type === "schools-zones") {
    setSourceData("schools-zones", msg.zonesGeojson as unknown as GeoJSON.FeatureCollection);
    setSourceData("schools-points", msg.schoolsGeojson);
    syncMapModeVisibility();
    const modeWord = msg.travelMode === "walk" ? "walk" : "bike";
    schoolZoneSummaryEl.textContent =
      `${msg.qualifyingCount.toLocaleString()} ${msg.tierSummary} · ≤${Math.round(msg.maxTimeSec / 60)}m ${modeWord} zones · ${msg.totalMs.toFixed(0)} ms`;
    if (appMode === "schools") {
      statusText.textContent = `${msg.totalTypedCount.toLocaleString()} schools shown · ${msg.qualifyingCount} highlighted (${msg.solveMs.toFixed(1)} ms Dijkstra)`;
    }
    return;
  }

  if (msg.type === "schools-home") {
    schoolHomeInFlight = false;
    const roundTripMs = performance.now() - lastSchoolQueryStartMs;
    if (msg.homeGeojson) {
      setSourceData("schools-home", msg.homeGeojson as unknown as GeoJSON.FeatureCollection);
    } else {
      setSourceData("schools-home", EMPTY_FC);
    }
    renderReachableSchools(msg.reachable, msg.qualifyingReachableCount, roundTripMs);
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
    const roundTripMs = performance.now() - lastSpotQueryStartMs;
    if (msg.raster) {
      const { width, height, rgba, bounds } = msg.raster;
      spotCanvas.width = width;
      spotCanvas.height = height;
      const ctx = spotCanvas.getContext("2d");
      if (ctx) {
        const imgData = new ImageData(new Uint8ClampedArray(rgba), width, height);
        ctx.putImageData(imgData, 0, 0);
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
    if (msg.commuteRings) {
      setSourceData("spot-rings", msg.commuteRings as unknown as GeoJSON.FeatureCollection);
    } else {
      setSourceData("spot-rings", EMPTY_FC);
    }
    setSourceData("spot-houses", msg.housesGeojson);
    renderSpotHouses(msg.topHouses, msg.matchingHouseCount, msg.dreamHouseCount, roundTripMs);
    if (appMode === "spot") {
      statusText.textContent = `Work spread (${spotMaxCommuteMin}m) · ${msg.dreamHouseCount} ideal houses · ${roundTripMs.toFixed(0)} ms`;
    }
    if (queuedWork && appMode === "spot") {
      const next = queuedWork;
      queuedWork = null;
      requestSpotSpread(next.lat, next.lon, false);
    }
  }
};

// Map events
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
  if (appMode === "spot") {
    const hit = map.queryRenderedFeatures(e.point, { layers: ["spot-houses-dots", "spot-avoid-dots"] });
    if (hit.length > 0) return;
    spotWorkButtonsEl.querySelectorAll(".preset-btn").forEach((el) => el.classList.remove("active"));
    requestSpotSpread(e.lngLat.lat, e.lngLat.lng, true);
  } else if (appMode === "drive") {
    clearActivePreset();
    requestIsochrone(e.lngLat.lat, e.lngLat.lng, true);
  } else if (appMode === "optimizer") {
    m2RankedListEl.querySelectorAll(".ranked-item").forEach((el) => el.classList.remove("active"));
    requestM2Candidate(e.lngLat.lat, e.lngLat.lng, true);
  } else {
    // Ignore clicks on school dots (handled by layer click handler)
    const hit = map.queryRenderedFeatures(e.point, { layers: ["schools-dots"] });
    if (hit.length > 0) return;
    requestSchoolHome(e.lngLat.lat, e.lngLat.lng, true);
  }
});

workMarker.on("drag", () => {
  if (appMode !== "spot") return;
  spotWorkButtonsEl.querySelectorAll(".preset-btn").forEach((el) => el.classList.remove("active"));
  const ll = workMarker.getLngLat();
  requestSpotSpread(ll.lat, ll.lng, false);
});

workMarker.on("dragend", () => {
  if (appMode !== "spot") return;
  const ll = workMarker.getLngLat();
  requestSpotSpread(ll.lat, ll.lng, false);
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
  probePill.hidden = true;
});

// Mode switching
function setAppMode(mode: AppMode): void {
  if (appMode === mode) return;
  appMode = mode;
  const isSpot = mode === "spot";
  const isDrive = mode === "drive";
  const isOpt = mode === "optimizer";
  const isSchools = mode === "schools";

  tabSpotBtn.classList.toggle("active", isSpot);
  tabSpotBtn.setAttribute("aria-selected", String(isSpot));
  tabDriveBtn.classList.toggle("active", isDrive);
  tabDriveBtn.setAttribute("aria-selected", String(isDrive));
  tabOptBtn.classList.toggle("active", isOpt);
  tabOptBtn.setAttribute("aria-selected", String(isOpt));
  tabSchoolsBtn.classList.toggle("active", isSchools);
  tabSchoolsBtn.setAttribute("aria-selected", String(isSchools));

  trafficPanelEl.hidden = isSchools;
  panelSpotEl.hidden = !isSpot;
  panelDriveEl.hidden = !isDrive;
  panelOptEl.hidden = !isOpt;
  panelSchoolsEl.hidden = !isSchools;
  probePill.hidden = true;

  syncMapModeVisibility();
  syncTrafficUi();

  if (isSpot) {
    map.easeTo({
      center: [currentWork.lon, currentWork.lat],
      zoom: isMobileViewport() ? 8.4 : 9.2,
      duration: 500,
    });
    requestSpotSpread(currentWork.lat, currentWork.lon, true);
  } else if (isDrive) {
    requestIsochrone(currentOrigin.lat, currentOrigin.lon, true);
  } else if (isOpt) {
    // Zoom out slightly to show all of Denmark when entering Optimizer mode
    map.easeTo({ center: [10.6, 55.95], zoom: isMobileViewport() ? 6.1 : 6.9, duration: 550 });
    requestM2Baseline();
    if (isMobileViewport()) setMobileSheetExpanded(true);
  } else {
    map.easeTo({
      center: [currentSchoolHome.lon, currentSchoolHome.lat],
      zoom: Math.max(map.getZoom(), isMobileViewport() ? 11.4 : 12.2),
      duration: 550,
    });
    requestSchoolZones();
    requestSchoolHome(currentSchoolHome.lat, currentSchoolHome.lon, true);
    if (isMobileViewport()) setMobileSheetExpanded(true);
  }
}

tabSpotBtn.addEventListener("click", () => setAppMode("spot"));
tabDriveBtn.addEventListener("click", () => setAppMode("drive"));
tabOptBtn.addEventListener("click", () => setAppMode("optimizer"));
tabSchoolsBtn.addEventListener("click", () => setAppMode("schools"));

// Spot Finder controls
function bindSpotSeg(
  container: HTMLElement,
  attr: string,
  onSelect: (val: string) => void,
): void {
  container.addEventListener("click", (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>(".seg-btn");
    if (!btn) return;
    const val = btn.dataset[attr];
    if (!val) return;
    container.querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
    onSelect(val);
    refreshAvoidLayers();
    syncTrafficUi();
    requestSpotSpread(currentWork.lat, currentWork.lon, false);
  });
}

bindSpotSeg(spotCommuteGroupEl, "cmin", (v) => {
  spotMaxCommuteMin = Number(v);
});
bindSpotSeg(spotSchModeGroupEl, "smode", (v) => {
  spotSchoolMode = v as SchoolTravelMode;
});
bindSpotSeg(spotTierGroupEl, "stier", (v) => {
  spotSchoolTier = v as SchoolTierFilter;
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

spotTogglePrev.addEventListener("change", () => {
  spotIncludePrev = spotTogglePrev.checked;
  refreshAvoidLayers();
  requestSpotSpread(currentWork.lat, currentWork.lon, false);
});

spotToggleIncome.addEventListener("change", () => {
  spotShowIncome = spotToggleIncome.checked;
  if (!spotShowIncome) probePill.hidden = true;
  syncMapModeVisibility();
});

spotToggleHouses.addEventListener("change", () => {
  spotShowHouses = spotToggleHouses.checked;
  syncMapModeVisibility();
});

spotToggleAvoid.addEventListener("change", () => {
  spotShowAvoid = spotToggleAvoid.checked;
  syncMapModeVisibility();
});

WORK_PRESETS.forEach((wp, idx) => {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = idx === 0 ? "preset-btn active" : "preset-btn";
  btn.textContent = wp.name;
  btn.addEventListener("click", () => {
    spotWorkButtonsEl.querySelectorAll(".preset-btn").forEach((el) => el.classList.remove("active"));
    btn.classList.add("active");
    map.easeTo({
      center: [wp.lon, wp.lat],
      zoom: isMobileViewport() ? wp.zoom - 0.6 : wp.zoom,
      duration: 500,
    });
    requestSpotSpread(wp.lat, wp.lon, true);
    if (isMobileViewport()) setMobileSheetExpanded(false);
  });
  spotWorkButtonsEl.appendChild(btn);
});

// Schools segmented controls
function bindSegmented(
  container: HTMLElement,
  attr: string,
  onSelect: (val: string) => void,
): void {
  container.addEventListener("click", (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>(".seg-btn");
    if (!btn) return;
    const val = btn.dataset[attr];
    if (!val) return;
    container.querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
    onSelect(val);
    syncTrafficUi();
    requestSchoolZones();
    requestSchoolHome(currentSchoolHome.lat, currentSchoolHome.lon, false);
  });
}

bindSegmented(schoolModeGroupEl, "mode", (v) => {
  schoolTravelMode = v as SchoolTravelMode;
});
bindSegmented(schoolTimeGroupEl, "min", (v) => {
  schoolMaxMin = Number(v);
});
bindSegmented(schoolTypeGroupEl, "stype", (v) => {
  schoolTypeFilter = v as SchoolTypeFilter;
});
bindSegmented(schoolRankGroupEl, "rank", (v) => {
  schoolRankBy = v as SchoolRankMetric;
});
bindSegmented(schoolTierGroupEl, "tier", (v) => {
  schoolTierFilter = v as SchoolTierFilter;
});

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
      duration: 500,
    });
    requestSchoolHome(area.lat, area.lon, true);
    if (isMobileViewport()) setMobileSheetExpanded(false);
  });
  schoolCityButtonsEl.appendChild(btn);
});

// Facility layer selector (Milestone 2)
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
  m2OptMsEl.textContent = "Optimizing…";
  postWorker({
    type: "m2-optimize",
    requestId: ++requestSeq,
    layerId: selectedLayer,
    trafficProfileId: getEffectiveTrafficProfile(),
  });
});

// Preset city buttons (Mode 1)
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
      zoom: isMobileViewport() ? Math.max(7.6, city.zoom - 0.6) : city.zoom,
      duration: 500,
    });
    requestIsochrone(city.lat, city.lon, true);
    if (isMobileViewport()) setMobileSheetExpanded(false);
  });
  presetButtonsEl.appendChild(btn);
});

// Historical traffic toggle & time-of-day selector
function syncTrafficUi(): void {
  const effectiveId = getEffectiveTrafficProfile();
  const meta = TRAFFIC_PROFILES.find((p) => p.id === effectiveId)!;
  trafficToggleLabel.textContent = trafficEnabled ? "On" : "Off";
  trafficNoteEl.textContent = trafficEnabled
    ? `${meta.label} (${meta.window}) · ${meta.description}`
    : "Traffic off · Uncongested free-flow estimate";
  sheetSummaryEl.textContent =
    appMode === "spot"
      ? `Spot Finder · ≤${spotMaxCommuteMin}m work · ≤${fmtDkk(spotMaxBudgetDkk)} DKK`
      : appMode === "schools"
        ? `Schools · ≤${schoolMaxMin}m ${schoolTravelMode === "walk" ? "Walk" : "Bike"} · ${schoolRankBy.toUpperCase()}`
        : appMode === "optimizer"
          ? `${FACILITY_LAYERS[selectedLayer].label} · ${trafficEnabled ? meta.shortLabel : "Free-Flow"}`
          : trafficEnabled
            ? `${meta.label} (${meta.window})`
            : "Free-Flow · Traffic Off";

  timePillsEl.querySelectorAll<HTMLButtonElement>(".time-pill").forEach((btn) => {
    const id = btn.dataset.profileId as TrafficProfileId;
    btn.disabled = !trafficEnabled;
    btn.classList.toggle("active", trafficEnabled && id === selectedTimeProfile);
  });
}

function triggerCurrentModeUpdate(): void {
  if (appMode === "spot") {
    requestSpotSpread(currentWork.lat, currentWork.lon, false);
  } else if (appMode === "drive") {
    requestIsochrone(currentOrigin.lat, currentOrigin.lon, false);
  } else if (appMode === "optimizer") {
    renderRankedSites(rankedSites.length ? [] : []);
    requestM2Baseline();
  }
}

TRAFFIC_PROFILES.forEach((profile) => {
  const btn = document.createElement("button");
  const isPeak = profile.id === "morning-peak" || profile.id === "evening-peak";
  btn.className = isPeak ? "time-pill peak" : "time-pill";
  btn.dataset.profileId = profile.id;
  btn.textContent = profile.shortLabel;
  btn.title = `${profile.label} (${profile.window})`;
  btn.addEventListener("click", () => {
    selectedTimeProfile = profile.id;
    trafficEnabled = true;
    trafficToggle.checked = true;
    syncTrafficUi();
    triggerCurrentModeUpdate();
  });
  timePillsEl.appendChild(btn);
});

trafficToggle.addEventListener("change", () => {
  trafficEnabled = trafficToggle.checked;
  syncTrafficUi();
  triggerCurrentModeUpdate();
});

syncTrafficUi();

// Kick off graph + M2 + official 2026 schools + income + avoid lists + live house offers in Web Worker
postWorker({
  type: "init",
  graphUrl: GRAPH_URL,
  popUrl: POP_URL,
  facilitiesUrl: FACILITIES_URL,
  schoolsUrl: SCHOOLS_URL,
  incomeUrl: INCOME_URL,
  avoidUrl: AVOID_URL,
  housesUrl: HOUSES_URL,
});
