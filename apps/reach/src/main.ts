import "./style.css";
import { TRAFFIC_PROFILES, type TrafficProfileId } from "@reach1s/core";
import { ReachMapView, isMobileViewport } from "./map-view.ts";
import type { WorkerRequest, WorkerResponse } from "./worker.ts";

const DATA_BASE = (import.meta.env.VITE_DATA_BASE_URL ?? "/data").replace(/\/$/, "");
const GRAPH_URL = new URLSearchParams(window.location.search).get("graph") ?? `${DATA_BASE}/denmark-car.bin`;
const THRESHOLDS_SEC = [900, 1800, 2700, 3600];

const DENMARK_PRESETS = [
  { name: "Copenhagen", lat: 55.6761, lon: 12.5683, zoom: 8.8 },
  { name: "Roskilde", lat: 55.6415, lon: 12.0803, zoom: 8.8 },
  { name: "Odense", lat: 55.4038, lon: 10.4024, zoom: 8.8 },
  { name: "Aarhus", lat: 56.1572, lon: 10.2107, zoom: 8.8 },
  { name: "Aalborg", lat: 57.0488, lon: 9.9217, zoom: 8.8 },
  { name: "Esbjerg", lat: 55.4765, lon: 8.4594, zoom: 8.8 },
];

const loadingToastEl = document.getElementById("loading-toast")!;
const statusText = document.getElementById("status-text")!;
const spinner = document.getElementById("spinner")!;
const hudEl = document.getElementById("hud")!;
const hudSubtitleEl = document.getElementById("hud-subtitle")!;
const sheetToggleBtn = document.getElementById("sheet-toggle")!;
const sheetChevronEl = document.getElementById("sheet-chevron")!;
const mobileLatencyEl = document.getElementById("mobile-latency")!;
const probePill = document.getElementById("probe-pill")!;
const probeText = document.getElementById("probe-text")!;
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
const presetsWrapEl = document.getElementById("presets-wrap")!;
const presetButtonsEl = document.getElementById("preset-buttons")!;

function setMobileSheetExpanded(expanded: boolean): void {
  hudEl.classList.toggle("expanded", expanded);
  sheetToggleBtn.setAttribute("aria-expanded", String(expanded));
  sheetChevronEl.textContent = expanded ? "Map ▾" : "Controls ▴";
}

sheetToggleBtn.addEventListener("click", () => {
  setMobileSheetExpanded(!hudEl.classList.contains("expanded"));
});

const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
function postWorker(msg: WorkerRequest): void {
  worker.postMessage(msg);
}

let workerReady = false;
let requestSeq = 0;
let queryBusy = false;
let queuedOrigin: { lat: number; lon: number } | null = null;
let trafficEnabled = true;
let selectedTimeProfile: TrafficProfileId = "morning-peak";
let currentOrigin = { lat: DENMARK_PRESETS[0].lat, lon: DENMARK_PRESETS[0].lon };
let lastQueryStartMs = 0;
let lastProbeSentMs = 0;

function getEffectiveTrafficProfile(): TrafficProfileId {
  return trafficEnabled ? selectedTimeProfile : "free-flow";
}

function clearActivePreset(): void {
  presetButtonsEl.querySelectorAll(".preset-btn").forEach((el) => el.classList.remove("active"));
}

function dispatchQuery(lat: number, lon: number): void {
  queryBusy = true;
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

function requestIsochrone(lat: number, lon: number, moveMarker = true): void {
  currentOrigin = { lat, lon };
  if (moveMarker) mapView.setOrigin(lat, lon);
  if (!workerReady || queryBusy) {
    queuedOrigin = { lat, lon };
    return;
  }
  queuedOrigin = null;
  dispatchQuery(lat, lon);
}

const mapView = new ReachMapView("map", currentOrigin, {
  onMapClick(lat, lon) {
    clearActivePreset();
    requestIsochrone(lat, lon, true);
  },
  onMapMouseMove(lat, lon) {
    if (!workerReady || queryBusy) return;
    const now = performance.now();
    if (now - lastProbeSentMs < 40) return;
    lastProbeSentMs = now;
    postWorker({ type: "probe", lat, lon });
  },
  onMapMouseOut() {
    probePill.hidden = true;
  },
  onOriginDrag(lat, lon, ended) {
    if (!ended) clearActivePreset();
    requestIsochrone(lat, lon, false);
  },
});

worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
  const msg = event.data;

  if (msg.type === "progress") {
    const pct = Math.min(100, Math.round((msg.loadedBytes / msg.totalBytes) * 100));
    statusText.textContent = `Loading road graph… ${pct}%`;
    mobileLatencyEl.textContent = `${pct}%`;
    return;
  }

  if (msg.type === "ready") {
    workerReady = true;
    spinner.hidden = true;
    loadingToastEl.hidden = true;
    metricGraph.textContent = `${(msg.nodeCount / 1000).toFixed(0)}k nodes`;
    metricsEl.hidden = false;
    presetsWrapEl.hidden = !msg.isDenmark;

    if (!msg.isDenmark) {
      const [minLon, minLat, maxLon, maxLat] = msg.bbox;
      const centerLat = (minLat + maxLat) * 0.5;
      const centerLon = (minLon + maxLon) * 0.5;
      hudSubtitleEl.textContent = "Drive Time Reach · Custom Region";
      mapView.easeTo(centerLon, centerLat, isMobileViewport() ? 8.2 : 8.8, 400);
      requestIsochrone(centerLat, centerLon, true);
    } else {
      hudSubtitleEl.textContent = "Drive Time Reach · Denmark";
      requestIsochrone(currentOrigin.lat, currentOrigin.lon, true);
    }
    return;
  }

  if (msg.type === "error") {
    queryBusy = false;
    queuedOrigin = null;
    spinner.hidden = true;
    loadingToastEl.hidden = false;
    loadingToastEl.classList.add("error");
    statusText.textContent = `Something went wrong: ${msg.message}`;
    return;
  }

  if (msg.type === "result") {
    const roundTripMs = performance.now() - lastQueryStartMs;
    if (msg.geojson && msg.snap) {
      mapView.setIsochrones(msg.geojson as unknown as GeoJSON.FeatureCollection);
      metricTotal.textContent = `${roundTripMs.toFixed(0)} ms`;
      metricSolve.textContent = `${msg.stats.solveMs.toFixed(1)} ms`;
      metricContour.textContent = `${msg.stats.contourMs.toFixed(1)} ms`;
      metricNodes.textContent = msg.stats.settledNodes.toLocaleString();
      mobileLatencyEl.textContent = `${roundTripMs.toFixed(0)} ms`;
    } else {
      mapView.setIsochrones(null);
    }
    queryBusy = false;
    if (queuedOrigin) {
      const next = queuedOrigin;
      queuedOrigin = null;
      dispatchQuery(next.lat, next.lon);
    }
    return;
  }

  if (msg.type === "probe") {
    if (msg.travelTimeSec !== null) {
      probePill.hidden = false;
      probeText.textContent = `${Math.round(msg.travelTimeSec / 60)} min drive from pin`;
    } else {
      probePill.hidden = true;
    }
  }
};

DENMARK_PRESETS.forEach((city, idx) => {
  const btn = document.createElement("button");
  btn.type = "button";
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

TRAFFIC_PROFILES.forEach((profile) => {
  const btn = document.createElement("button");
  btn.type = "button";
  const isPeak = profile.id === "morning-peak" || profile.id === "evening-peak";
  btn.className = isPeak ? "time-pill peak" : "time-pill";
  btn.dataset.profileId = profile.id;
  btn.textContent = profile.shortLabel;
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
postWorker({ type: "init", graphUrl: GRAPH_URL });
