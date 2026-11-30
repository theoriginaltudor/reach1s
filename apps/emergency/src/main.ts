import "./style.css";
import { TRAFFIC_PROFILES, approxDistKm, type TrafficProfileId } from "@reach1s/core";
import {
  FACILITY_LAYERS,
  type CandidateImpact,
  type FacilityLayerId,
  type RankedSite,
} from "./engine/optimizer.ts";
import { EmergencyMapView, isMobileViewport } from "./map-view.ts";
import type { WorkerRequest, WorkerResponse } from "./worker.ts";

const DATA_BASE = (import.meta.env.VITE_DATA_BASE_URL ?? "/data").replace(/\/$/, "");
const DATA_URLS = {
  graphUrl: `${DATA_BASE}/denmark-car.bin`,
  popUrl: `${DATA_BASE}/denmark-pop.bin`,
  facilitiesUrl: `${DATA_BASE}/denmark-facilities.json`,
} as const;

const DANISH_PLACES: readonly [string, number, number][] = [
  ["Copenhagen", 55.6761, 12.5683],
  ["Roskilde", 55.6415, 12.0803],
  ["Hillerød", 55.9279, 12.3008],
  ["Helsingør", 56.0361, 12.6136],
  ["Frederikssund", 55.8396, 12.069],
  ["Køge", 55.458, 12.1821],
  ["Ringsted", 55.4426, 11.7901],
  ["Holbæk", 55.7175, 11.7128],
  ["Kalundborg", 55.6795, 11.0886],
  ["Slagelse", 55.4028, 11.3546],
  ["Næstved", 55.2299, 11.7609],
  ["Nykøbing Falster", 54.7691, 11.8743],
  ["Rønne (Bornholm)", 55.1009, 14.7066],
  ["Odense", 55.4038, 10.4024],
  ["Svendborg", 55.0598, 10.6068],
  ["Nyborg", 55.3127, 10.7896],
  ["Middelfart", 55.5059, 9.7305],
  ["Aarhus", 56.1572, 10.2107],
  ["Skanderborg", 56.0365, 9.9277],
  ["Silkeborg", 56.1697, 9.5451],
  ["Horsens", 55.8607, 9.8503],
  ["Vejle", 55.7093, 9.5357],
  ["Kolding", 55.4904, 9.4722],
  ["Fredericia", 55.5657, 9.7526],
  ["Esbjerg", 55.4765, 8.4594],
  ["Herning", 56.1393, 8.9738],
  ["Holstebro", 56.3601, 8.6161],
  ["Viborg", 56.4532, 9.402],
  ["Randers", 56.4607, 10.0364],
  ["Aalborg", 57.0488, 9.9217],
  ["Hjørring", 57.4642, 9.9823],
  ["Frederikshavn", 57.4407, 10.5366],
  ["Sønderborg", 54.909, 9.7922],
  ["Aabenraa", 55.0443, 9.4174],
  ["Haderslev", 55.2533, 9.4898],
];

function nearestDanishPlace(lat: number, lon: number): string {
  let best = "Denmark";
  let bestDist = Infinity;
  for (const [name, la, lo] of DANISH_PLACES) {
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

const loadingToastEl = document.getElementById("loading-toast")!;
const statusText = document.getElementById("status-text")!;
const spinner = document.getElementById("spinner")!;
const hudEl = document.getElementById("hud")!;
const sheetToggleBtn = document.getElementById("sheet-toggle")!;
const sheetSummaryEl = document.getElementById("sheet-summary")!;
const sheetChevronEl = document.getElementById("sheet-chevron")!;
const mobileLatencyEl = document.getElementById("mobile-latency")!;
const mobileLegendEl = document.getElementById("mobile-legend")!;
const trafficToggle = document.getElementById("traffic-toggle") as HTMLInputElement;
const trafficToggleLabel = document.getElementById("traffic-toggle-label")!;
const timePillsEl = document.getElementById("time-pills")!;
const trafficNoteEl = document.getElementById("traffic-note")!;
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
let trafficEnabled = true;
let selectedTimeProfile: TrafficProfileId = "morning-peak";
let selectedLayer: FacilityLayerId = "hospitals";
let currentCandidate: { lat: number; lon: number } | null = null;
let candidateBusy = false;
let queuedCandidate: { lat: number; lon: number } | null = null;
let lastQueryStartMs = 0;
let facilityCounts: Record<FacilityLayerId, number> = {
  hospitals: 0,
  fire_stations: 0,
  ambulances: 0,
  aeds: 0,
};

function getEffectiveTrafficProfile(): TrafficProfileId {
  return trafficEnabled ? selectedTimeProfile : "free-flow";
}

function dispatchCandidate(lat: number, lon: number): void {
  candidateBusy = true;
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

function requestBaseline(): void {
  if (!workerReady) return;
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

function requestCandidate(lat: number, lon: number, moveMarker = true): void {
  currentCandidate = { lat, lon };
  if (moveMarker) mapView.setCandidate(lat, lon);
  if (!workerReady || candidateBusy) {
    queuedCandidate = { lat, lon };
    return;
  }
  queuedCandidate = null;
  dispatchCandidate(lat, lon);
}

const mapView = new EmergencyMapView("map", {
  onMapClick(lat, lon) {
    m2RankedListEl.querySelectorAll(".ranked-item").forEach((el) => el.classList.remove("active"));
    requestCandidate(lat, lon, true);
  },
  onCandidateDrag(lat, lon) {
    requestCandidate(lat, lon, false);
  },
});

function syncMobileLegend(): void {
  const cfg = FACILITY_LAYERS[selectedLayer];
  mobileLegendEl.innerHTML = `<span><i class="swatch" style="background:${cfg.color}"></i>Existing</span><span><i class="swatch s15"></i>Gain</span>`;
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

function selectRankedSite(site: RankedSite): void {
  m2RankedListEl.querySelectorAll<HTMLButtonElement>(".ranked-item").forEach((el) => {
    el.classList.toggle("active", el.dataset.rank === String(site.rank));
  });
  mapView.easeTo(site.lon, site.lat, 9.2, 450, true);
  requestCandidate(site.lat, site.lon, true);
  if (isMobileViewport()) setMobileSheetExpanded(false);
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
      mapView.clearCandidate();
      mapView.setGeoJson("m2-gain", null);
      m2ImpactCardEl.hidden = true;
      renderRankedSites([]);
      renderLayerPills();
      mapView.syncLayerStyle(selectedLayer);
      syncMobileLegend();
      requestBaseline();
    });
    layerPillsEl.appendChild(btn);
  }
}

worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
  const msg = event.data;

  if (msg.type === "progress") {
    const pct = Math.min(100, Math.round((msg.loadedBytes / msg.totalBytes) * 100));
    statusText.textContent = `Loading Denmark emergency data… ${pct}%`;
    mobileLatencyEl.textContent = `${pct}%`;
    return;
  }

  if (msg.type === "ready") {
    workerReady = true;
    facilityCounts = msg.facilityCounts;
    spinner.hidden = true;
    loadingToastEl.hidden = true;
    renderLayerPills();
    mapView.syncLayerStyle(selectedLayer);
    syncMobileLegend();
    requestBaseline();
    return;
  }

  if (msg.type === "error") {
    candidateBusy = false;
    queuedCandidate = null;
    m2FindBestBtn.disabled = false;
    spinner.hidden = true;
    loadingToastEl.hidden = false;
    loadingToastEl.classList.add("error");
    statusText.textContent = `Something went wrong: ${msg.message}`;
    return;
  }

  if (msg.type === "m2-baseline") {
    const s = msg.stats;
    mapView.setGeoJson("m2-baseline", msg.baselineGeojson as unknown as GeoJSON.FeatureCollection);
    mapView.setGeoJson("m2-facilities", msg.facilitiesGeojson);
    mapView.syncLayerStyle(s.layerId);
    m2CoverageTitleEl.textContent = `${FACILITY_LAYERS[s.layerId].label} (≤ ${s.targetMin} min)`;
    m2CoveragePctEl.textContent = `${s.coveragePct.toFixed(1)}%`;
    m2CoverageBarEl.style.width = `${Math.min(100, s.coveragePct).toFixed(1)}%`;
    m2CoverageMetaEl.textContent = `${fmtPop(s.coveredPopulation)} / ${fmtPop(s.totalPopulation)} residents · avg ${s.avgAccessMin.toFixed(1)} min`;
    mobileLatencyEl.textContent = `${s.coveragePct.toFixed(1)}%`;
    sheetSummaryEl.textContent = `${FACILITY_LAYERS[s.layerId].label} · ${s.coveragePct.toFixed(1)}% covered`;
    if (currentCandidate) requestCandidate(currentCandidate.lat, currentCandidate.lon, false);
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
    candidateBusy = false;
    if (queuedCandidate) {
      const next = queuedCandidate;
      queuedCandidate = null;
      dispatchCandidate(next.lat, next.lon);
    }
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
      mapView.setCandidate(top.lat, top.lon);
      renderImpactCard(top, opt.elapsedMs);
      mapView.easeTo(top.lon, top.lat, 9.0, 550);
    }
  }
};

m2FindBestBtn.addEventListener("click", () => {
  if (!workerReady) return;
  m2FindBestBtn.disabled = true;
  m2OptMsEl.textContent = "Searching…";
  postWorker({
    type: "m2-optimize",
    requestId: ++requestSeq,
    layerId: selectedLayer,
    trafficProfileId: getEffectiveTrafficProfile(),
  });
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
    renderRankedSites([]);
    requestBaseline();
  });
  timePillsEl.appendChild(btn);
});

trafficToggle.addEventListener("change", () => {
  trafficEnabled = trafficToggle.checked;
  syncTrafficUi();
  renderRankedSites([]);
  requestBaseline();
});

renderLayerPills();
syncTrafficUi();
postWorker({ type: "init", ...DATA_URLS });
