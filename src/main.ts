import maplibregl from "maplibre-gl";
import "./style.css";
import { TRAFFIC_PROFILES, type TrafficProfileId } from "./engine/traffic.ts";
import {
  FACILITY_LAYERS,
  type FacilityLayerId,
  type RankedSite,
  type CandidateImpact,
} from "./engine/optimizer.ts";
import type { WorkerRequest, WorkerResponse } from "./worker/reach.worker.ts";

const GRAPH_URL = "/data/denmark-car.bin";
const POP_URL = "/data/denmark-pop.bin";
const FACILITIES_URL = "/data/denmark-facilities.json";
const THRESHOLDS_SEC = [900, 1800, 2700, 3600]; // 15, 30, 45, 60 min

type AppMode = "drive" | "optimizer";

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

// Mode & Milestone 2 DOM
const tabDriveBtn = document.getElementById("tab-drive")!;
const tabOptBtn = document.getElementById("tab-optimizer")!;
const panelDriveEl = document.getElementById("panel-drive")!;
const panelOptEl = document.getElementById("panel-optimizer")!;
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
  .setLngLat([PRESETS[0].lon, PRESETS[0].lat])
  .addTo(map);

// Mode 2 draggable candidate facility pin (added to map when active)
const candEl = document.createElement("div");
candEl.className = "candidate-marker";
const candidateMarker = new maplibregl.Marker({ element: candEl, draggable: true });
let candidateMarkerAttached = false;
let optPinMarkers: maplibregl.Marker[] = [];

// State & Web Worker coordination
const worker = new Worker(new URL("./worker/reach.worker.ts", import.meta.url), {
  type: "module",
});

let appMode: AppMode = "drive";
let workerReady = false;
let m2Ready = false;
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
  const isDrive = appMode === "drive";
  setLayerVisibility("isochrone-fill", isDrive);
  setLayerVisibility("isochrone-outline", isDrive);
  setLayerVisibility("m2-baseline-fill", !isDrive);
  setLayerVisibility("m2-baseline-outline", !isDrive);
  setLayerVisibility("m2-gain-fill", !isDrive);
  setLayerVisibility("m2-gain-outline", !isDrive);
  setLayerVisibility("m2-facilities-dots", !isDrive);

  if (isDrive) {
    originMarker.addTo(map);
    if (candidateMarkerAttached) {
      candidateMarker.remove();
      candidateMarkerAttached = false;
    }
    clearOptMarkers();
    mobileLegendEl.innerHTML =
      '<span><i class="swatch s15"></i>15</span><span><i class="swatch s30"></i>30</span><span><i class="swatch s45"></i>45</span><span><i class="swatch s60"></i>60m</span>';
  } else {
    originMarker.remove();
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
    facilityCounts = msg.facilityCounts;
    spinner.hidden = true;
    statusRow.classList.add("ready");
    statusText.textContent = `Graph ready · ${(msg.byteLength / (1024 * 1024)).toFixed(1)} MB loaded in ${(msg.fetchMs + msg.parseMs).toFixed(0)} ms`;
    metricGraph.textContent = `${(msg.nodeCount / 1000).toFixed(0)}k nodes`;
    metricsEl.hidden = false;
    renderLayerPills();

    const initial = queuedOrigin ?? { lat: PRESETS[0].lat, lon: PRESETS[0].lon };
    queuedOrigin = null;
    if (appMode === "drive") {
      requestIsochrone(initial.lat, initial.lon);
    } else {
      requestM2Baseline();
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
  syncMapModeVisibility();
});

map.on("click", (e) => {
  if (appMode === "drive") {
    clearActivePreset();
    requestIsochrone(e.lngLat.lat, e.lngLat.lng, true);
  } else {
    m2RankedListEl.querySelectorAll(".ranked-item").forEach((el) => el.classList.remove("active"));
    requestM2Candidate(e.lngLat.lat, e.lngLat.lng, true);
  }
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
  const isDrive = mode === "drive";

  tabDriveBtn.classList.toggle("active", isDrive);
  tabDriveBtn.setAttribute("aria-selected", String(isDrive));
  tabOptBtn.classList.toggle("active", !isDrive);
  tabOptBtn.setAttribute("aria-selected", String(!isDrive));

  panelDriveEl.hidden = !isDrive;
  panelOptEl.hidden = isDrive;
  probePill.hidden = true;

  syncMapModeVisibility();
  syncTrafficUi();

  if (isDrive) {
    requestIsochrone(currentOrigin.lat, currentOrigin.lon, true);
  } else {
    // Zoom out slightly to show all of Denmark when entering Optimizer mode
    map.easeTo({ center: [10.6, 55.95], zoom: isMobileViewport() ? 6.1 : 6.9, duration: 550 });
    requestM2Baseline();
    if (isMobileViewport()) setMobileSheetExpanded(true);
  }
}

tabDriveBtn.addEventListener("click", () => setAppMode("drive"));
tabOptBtn.addEventListener("click", () => setAppMode("optimizer"));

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
    appMode === "optimizer"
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
  if (appMode === "drive") {
    requestIsochrone(currentOrigin.lat, currentOrigin.lon, false);
  } else {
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

// Kick off graph + Milestone 2 data load in Web Worker immediately
postWorker({
  type: "init",
  graphUrl: GRAPH_URL,
  popUrl: POP_URL,
  facilitiesUrl: FACILITIES_URL,
});
