import maplibregl from "maplibre-gl";
import "./style.css";
import { TRAFFIC_PROFILES, type TrafficProfileId } from "./engine/traffic.ts";
import type { WorkerRequest, WorkerResponse } from "./worker/reach.worker.ts";

const GRAPH_URL = "/data/denmark-car.bin";
const THRESHOLDS_SEC = [900, 1800, 2700, 3600]; // 15, 30, 45, 60 min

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

const isMobileViewport = () => window.matchMedia("(max-width: 720px)").matches;

function setMobileSheetExpanded(expanded: boolean): void {
  hudEl.classList.toggle("expanded", expanded);
  sheetToggleBtn.setAttribute("aria-expanded", String(expanded));
  sheetChevronEl.textContent = expanded ? "Hide ▾" : "Details ▴";
}

sheetToggleBtn.addEventListener("click", () => {
  setMobileSheetExpanded(!hudEl.classList.contains("expanded"));
});

// Initialize MapLibre with free, zero-API-key OpenFreeMap Positron vector basemap
const map = new maplibregl.Map({
  container: "map",
  center: isMobileViewport() ? [12.18, 55.62] : [12.0, 55.6761],
  zoom: isMobileViewport() ? 7.9 : 8.6,
  style: "https://tiles.openfreemap.org/styles/positron",
});

map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

// Draggable origin marker
const markerEl = document.createElement("div");
markerEl.className = "origin-marker";
const originMarker = new maplibregl.Marker({ element: markerEl, draggable: true })
  .setLngLat([PRESETS[0].lon, PRESETS[0].lat])
  .addTo(map);

// State & Web Worker coordination
const worker = new Worker(new URL("./worker/reach.worker.ts", import.meta.url), {
  type: "module",
});

let workerReady = false;
let mapLoaded = false;
let requestSeq = 0;
let inFlight = false;
let currentOrigin: { lat: number; lon: number } = { lat: PRESETS[0].lat, lon: PRESETS[0].lon };
let trafficEnabled = true;
let selectedTimeProfile: TrafficProfileId = "midday";
let queuedOrigin: { lat: number; lon: number } | null = null;
let lastQueryStartMs = 0;
let lastProbeSentMs = 0;

function getEffectiveTrafficProfile(): TrafficProfileId {
  return trafficEnabled ? selectedTimeProfile : "free-flow";
}

function postWorker(msg: WorkerRequest): void {
  worker.postMessage(msg);
}

function requestIsochrone(lat: number, lon: number, moveMarker = true): void {
  currentOrigin = { lat, lon };
  if (moveMarker) {
    originMarker.setLngLat([lon, lat]);
  }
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
  const requestId = ++requestSeq;
  lastQueryStartMs = performance.now();
  postWorker({
    type: "query",
    requestId,
    lat,
    lon,
    thresholdsSec: THRESHOLDS_SEC,
    trafficProfileId: getEffectiveTrafficProfile(),
  });
}

function ensureIsochroneLayers(): void {
  if (map.getSource("isochrones")) return;

  map.addSource("isochrones", {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  });

  // Insert beneath city/road labels so place names stay crisp on top of isochrones
  const firstSymbolId = map
    .getStyle()
    .layers?.find((l) => l.type === "symbol")?.id;

  // Band fills (features are ordered 60 -> 45 -> 30 -> 15 min so inner rings paint on top)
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
        "line-width": [
          "match",
          ["get", "thresholdMin"],
          15, 2.0,
          30, 1.8,
          45, 1.5,
          60, 1.6,
          1.5,
        ],
        "line-opacity": 0.88,
      },
    },
    firstSymbolId,
  );
}

let pendingGeojson: GeoJSON.FeatureCollection | null = null;

function applyGeojson(data: GeoJSON.FeatureCollection): void {
  if (!mapLoaded) {
    pendingGeojson = data;
    return;
  }
  ensureIsochroneLayers();
  const src = map.getSource("isochrones") as maplibregl.GeoJSONSource | undefined;
  src?.setData(data);
}

// Worker messages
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
    spinner.hidden = true;
    statusRow.classList.add("ready");
    statusText.textContent = `Graph ready · ${(msg.byteLength / (1024 * 1024)).toFixed(1)} MB loaded in ${(msg.fetchMs + msg.parseMs).toFixed(0)} ms`;
    metricGraph.textContent = `${(msg.nodeCount / 1000).toFixed(0)}k nodes`;
    metricsEl.hidden = false;

    const initial = queuedOrigin ?? { lat: PRESETS[0].lat, lon: PRESETS[0].lon };
    queuedOrigin = null;
    requestIsochrone(initial.lat, initial.lon);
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
      applyGeojson(msg.geojson as unknown as GeoJSON.FeatureCollection);
      metricTotal.textContent = `${roundTripMs.toFixed(1)} ms`;
      mobileLatencyEl.textContent = `${roundTripMs.toFixed(0)} ms`;
      metricSolve.textContent = `${msg.stats.solveMs.toFixed(1)} ms`;
      metricContour.textContent = `${msg.stats.contourMs.toFixed(1)} ms`;
      metricNodes.textContent = msg.stats.settledNodes.toLocaleString();
      statusText.textContent = `Origin (${msg.snap.lat.toFixed(4)}, ${msg.snap.lon.toFixed(4)}) · ${msg.stats.gridCols}×${msg.stats.gridRows} grid`;
    } else {
      applyGeojson({ type: "FeatureCollection", features: [] });
      metricTotal.textContent = "Out of range";
      mobileLatencyEl.textContent = "No road";
      metricSolve.textContent = "—";
      metricContour.textContent = "—";
      metricNodes.textContent = "0";
      statusText.textContent = "No Danish road within 15 km of click";
    }

    // Flush any queued drag/click origin immediately
    if (queuedOrigin) {
      const next = queuedOrigin;
      queuedOrigin = null;
      requestIsochrone(next.lat, next.lon, false);
    }
    return;
  }

  if (msg.type === "probe") {
    if (msg.travelTimeSec !== null) {
      probePill.hidden = false;
      const mins = msg.travelTimeSec / 60;
      probeText.textContent = `${mins.toFixed(1)} min drive from origin`;
    } else {
      probePill.hidden = true;
    }
  }
};

// Map events
map.on("load", () => {
  mapLoaded = true;
  ensureIsochroneLayers();
  if (pendingGeojson) {
    applyGeojson(pendingGeojson);
    pendingGeojson = null;
  }
});

map.on("click", (e) => {
  clearActivePreset();
  requestIsochrone(e.lngLat.lat, e.lngLat.lng, true);
});

originMarker.on("drag", () => {
  clearActivePreset();
  const lngLat = originMarker.getLngLat();
  requestIsochrone(lngLat.lat, lngLat.lng, false);
});

originMarker.on("dragend", () => {
  const lngLat = originMarker.getLngLat();
  requestIsochrone(lngLat.lat, lngLat.lng, false);
});

map.on("mousemove", (e) => {
  if (!workerReady || inFlight) return;
  const now = performance.now();
  if (now - lastProbeSentMs < 40) return;
  lastProbeSentMs = now;
  postWorker({ type: "probe", lat: e.lngLat.lat, lon: e.lngLat.lng });
});

map.on("mouseout", () => {
  probePill.hidden = true;
});

// Preset city buttons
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
    if (isMobileViewport()) {
      setMobileSheetExpanded(false);
    }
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
  sheetSummaryEl.textContent = trafficEnabled
    ? `${meta.label} (${meta.window})`
    : "Free-Flow · Traffic Off";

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
  btn.title = `${profile.label} (${profile.window})`;
  btn.addEventListener("click", () => {
    selectedTimeProfile = profile.id;
    trafficEnabled = true;
    trafficToggle.checked = true;
    syncTrafficUi();
    requestIsochrone(currentOrigin.lat, currentOrigin.lon, false);
  });
  timePillsEl.appendChild(btn);
});

trafficToggle.addEventListener("change", () => {
  trafficEnabled = trafficToggle.checked;
  syncTrafficUi();
  requestIsochrone(currentOrigin.lat, currentOrigin.lon, false);
});

syncTrafficUi();

// Kick off graph load in Web Worker immediately
postWorker({ type: "init", graphUrl: GRAPH_URL });
