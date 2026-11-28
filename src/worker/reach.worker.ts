// reach.worker.ts - Client-side Web Worker running:
//  - Milestone 1: RCH1 binary graph, historical traffic profiles, single-origin isochrones, hover probe
//  - Milestone 2: Multi-source facility baseline, early-stopping candidate delta, national site optimizer

import {
  parseRchGraph,
  snapToNearestNode,
  ReachSolver,
  buildIsochroneContours,
  HistoricalTrafficModel,
  parsePopulationBin,
  computeBaselineAccess,
  evaluateCandidateSite,
  findOptimalSites,
  FACILITY_LAYERS,
  SchoolReachEngine,
  type RoadGraph,
  type SnapResult,
  type IsochroneCollection,
  type TrafficProfileId,
  type FacilitiesDataset,
  type FacilityLayerId,
  type BaselineResult,
  type BaselineStats,
  type CandidateImpact,
  type RankedSite,
  type SchoolsDataset,
  type SchoolTravelMode,
  type SchoolTypeFilter,
  type SchoolRankMetric,
  type SchoolTierFilter,
  type ReachableSchool,
} from "../engine/index.ts";

export interface InitRequest {
  type: "init";
  graphUrl: string;
  popUrl: string;
  facilitiesUrl: string;
  schoolsUrl: string;
}

export interface QueryRequest {
  type: "query";
  requestId: number;
  lat: number;
  lon: number;
  thresholdsSec: number[];
  trafficProfileId: TrafficProfileId;
}

export interface ProbeRequest {
  type: "probe";
  lat: number;
  lon: number;
}

export interface M2BaselineRequest {
  type: "m2-baseline";
  requestId: number;
  layerId: FacilityLayerId;
  trafficProfileId: TrafficProfileId;
}

export interface M2CandidateRequest {
  type: "m2-candidate";
  requestId: number;
  lat: number;
  lon: number;
  layerId: FacilityLayerId;
  trafficProfileId: TrafficProfileId;
}

export interface M2OptimizeRequest {
  type: "m2-optimize";
  requestId: number;
  layerId: FacilityLayerId;
  trafficProfileId: TrafficProfileId;
}

export interface SchoolZonesRequest {
  type: "schools-zones";
  requestId: number;
  travelMode: SchoolTravelMode;
  maxTimeSec: number;
  schoolType: SchoolTypeFilter;
  rankBy: SchoolRankMetric;
  tier: SchoolTierFilter;
  clipBbox?: readonly [number, number, number, number];
}

export interface SchoolHomeRequest {
  type: "schools-home";
  requestId: number;
  lat: number;
  lon: number;
  travelMode: SchoolTravelMode;
  maxTimeSec: number;
  schoolType: SchoolTypeFilter;
  rankBy: SchoolRankMetric;
  tier: SchoolTierFilter;
}

export type WorkerRequest =
  | InitRequest
  | QueryRequest
  | ProbeRequest
  | M2BaselineRequest
  | M2CandidateRequest
  | M2OptimizeRequest
  | SchoolZonesRequest
  | SchoolHomeRequest;

export interface ProgressResponse {
  type: "progress";
  loadedBytes: number;
  totalBytes: number;
}

export interface InitResponse {
  type: "ready";
  nodeCount: number;
  edgeCount: number;
  byteLength: number;
  bbox: readonly [number, number, number, number];
  fetchMs: number;
  parseMs: number;
  m2Ready: boolean;
  facilityCounts: Record<FacilityLayerId, number>;
  schoolsReady: boolean;
  schoolsCount: number;
  schoolsSource: string;
}

export interface ErrorResponse {
  type: "error";
  message: string;
}

export interface QueryResponse {
  type: "result";
  requestId: number;
  trafficProfileId: TrafficProfileId;
  snap: SnapResult | null;
  geojson: IsochroneCollection | null;
  stats: {
    snapMs: number;
    trafficMs: number;
    solveMs: number;
    contourMs: number;
    totalMs: number;
    settledNodes: number;
    algorithm: "dial" | "heap";
    gridCols: number;
    gridRows: number;
    cellSizeMeters: number;
  };
}

export interface ProbeResponse {
  type: "probe";
  lat: number;
  lon: number;
  travelTimeSec: number | null;
  snapDistanceMeters: number | null;
}

export interface M2BaselineResponse {
  type: "m2-baseline";
  requestId: number;
  layerId: FacilityLayerId;
  trafficProfileId: TrafficProfileId;
  stats: BaselineStats;
  baselineGeojson: IsochroneCollection;
  facilitiesGeojson: GeoJSON.FeatureCollection;
  totalMs: number;
}

export interface M2CandidateResponse {
  type: "m2-candidate";
  requestId: number;
  layerId: FacilityLayerId;
  trafficProfileId: TrafficProfileId;
  snap: SnapResult | null;
  impact: CandidateImpact | null;
  totalMs: number;
}

export interface M2OptimizeResponse {
  type: "m2-optimize";
  requestId: number;
  layerId: FacilityLayerId;
  trafficProfileId: TrafficProfileId;
  sites: RankedSite[];
  evaluatedCandidates: number;
  elapsedMs: number;
  topSiteImpact: CandidateImpact | null;
}

export interface SchoolZonesResponse {
  type: "schools-zones";
  requestId: number;
  travelMode: SchoolTravelMode;
  maxTimeSec: number;
  qualifyingCount: number;
  totalTypedCount: number;
  totalSchoolsCount: number;
  tierSummary: string;
  zonesGeojson: IsochroneCollection;
  schoolsGeojson: GeoJSON.FeatureCollection;
  solveMs: number;
  contourMs: number;
  totalMs: number;
}

export interface SchoolHomeResponse {
  type: "schools-home";
  requestId: number;
  travelMode: SchoolTravelMode;
  maxTimeSec: number;
  snap: SnapResult | null;
  homeGeojson: IsochroneCollection | null;
  reachable: ReachableSchool[];
  qualifyingReachableCount: number;
  solveMs: number;
  contourMs: number;
  totalMs: number;
}

export type WorkerResponse =
  | ProgressResponse
  | InitResponse
  | ErrorResponse
  | QueryResponse
  | ProbeResponse
  | M2BaselineResponse
  | M2CandidateResponse
  | M2OptimizeResponse
  | SchoolZonesResponse
  | SchoolHomeResponse;

let graph: RoadGraph | null = null;
let solver: ReachSolver | null = null;
let trafficModel: HistoricalTrafficModel | null = null;
let population: Float32Array | null = null;
let facilities: FacilitiesDataset | null = null;
let schoolsData: SchoolsDataset | null = null;
let schoolEngine: SchoolReachEngine | null = null;
let hasSolved = false;

// Cache computed baselines by `${layerId}:${trafficProfileId}`
const baselineCache = new Map<string, BaselineResult>();
const facilitiesGeojsonCache = new Map<FacilityLayerId, GeoJSON.FeatureCollection>();

function getFacilitiesGeojson(layerId: FacilityLayerId): GeoJSON.FeatureCollection {
  const cached = facilitiesGeojsonCache.get(layerId);
  if (cached) return cached;
  const list = facilities ? facilities[layerId] : [];
  const fc: GeoJSON.FeatureCollection = {
    type: "FeatureCollection",
    features: list.map((f) => ({
      type: "Feature",
      properties: {
        name: f.n || FACILITY_LAYERS[layerId].label,
        emergency: f.e ?? 0,
      },
      geometry: {
        type: "Point",
        coordinates: [f.lon, f.lat],
      },
    })),
  };
  facilitiesGeojsonCache.set(layerId, fc);
  return fc;
}

function getOrComputeBaseline(
  layerId: FacilityLayerId,
  trafficProfileId: TrafficProfileId,
): BaselineResult {
  if (!graph || !solver || !trafficModel || !population || !facilities) {
    throw new Error("Milestone 2 data not initialized");
  }
  const key = `${layerId}:${trafficProfileId}`;
  const cached = baselineCache.get(key);
  if (cached) return cached;

  const edgeCost = trafficModel.getEdgeCosts(trafficProfileId);
  const res = computeBaselineAccess(
    graph,
    solver,
    facilities[layerId],
    population,
    layerId,
    edgeCost,
    true,
  );
  // Keep cache bounded (max 8 baselines) to conserve mobile RAM
  if (baselineCache.size >= 8) {
    const firstKey = baselineCache.keys().next().value;
    if (firstKey !== undefined) baselineCache.delete(firstKey);
  }
  baselineCache.set(key, res);
  return res;
}

async function fetchWithProgress(url: string): Promise<ArrayBuffer> {
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`Failed to fetch ${url} (${resp.status} ${resp.statusText})`);
  }
  const contentLength = Number(resp.headers.get("Content-Length") ?? "0");
  if (resp.body && contentLength > 0) {
    const reader = resp.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalLoaded = 0;
    let lastEmit = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      totalLoaded += value.byteLength;
      const now = performance.now();
      if (now - lastEmit > 80 || totalLoaded >= contentLength) {
        lastEmit = now;
        const prog: ProgressResponse = {
          type: "progress",
          loadedBytes: Math.min(totalLoaded, contentLength),
          totalBytes: contentLength,
        };
        self.postMessage(prog);
      }
    }
    const merged = new Uint8Array(totalLoaded);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    return merged.buffer;
  }
  return resp.arrayBuffer();
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;

  try {
    if (msg.type === "init") {
      const tFetch0 = performance.now();
      // Fetch road graph (with progress) + Milestone 2 pop & facilities + official 2026 schools in parallel
      const [graphBuf, popRes, facRes, schRes] = await Promise.all([
        fetchWithProgress(msg.graphUrl),
        fetch(msg.popUrl).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null),
        fetch(msg.facilitiesUrl).then((r) => (r.ok ? (r.json() as Promise<FacilitiesDataset>) : null)).catch(() => null),
        fetch(msg.schoolsUrl).then((r) => (r.ok ? (r.json() as Promise<SchoolsDataset>) : null)).catch(() => null),
      ]);
      const fetchMs = performance.now() - tFetch0;

      const tParse0 = performance.now();
      graph = parseRchGraph(graphBuf);
      solver = new ReachSolver(graph);
      trafficModel = new HistoricalTrafficModel(graph);
      schoolEngine = new SchoolReachEngine(graph);
      hasSolved = false;
      baselineCache.clear();
      facilitiesGeojsonCache.clear();

      let m2Ready = false;
      if (popRes && facRes) {
        population = parsePopulationBin(popRes, graph.nodeCount);
        facilities = facRes;
        m2Ready = true;
      }
      schoolsData = schRes;
      const parseMs = performance.now() - tParse0;

      const out: InitResponse = {
        type: "ready",
        nodeCount: graph.nodeCount,
        edgeCount: graph.edgeCount,
        byteLength: graph.byteLength,
        bbox: graph.bbox,
        fetchMs,
        parseMs,
        m2Ready,
        facilityCounts: {
          hospitals: facilities?.hospitals.length ?? 0,
          fire_stations: facilities?.fire_stations.length ?? 0,
          ambulances: facilities?.ambulances.length ?? 0,
          aeds: facilities?.aeds.length ?? 0,
        },
        schoolsReady: Boolean(schoolsData && schoolsData.schools.length > 0),
        schoolsCount: schoolsData?.schools.length ?? 0,
        schoolsSource: schoolsData?.source ?? "",
      };
      self.postMessage(out);
      return;
    }

    if (msg.type === "query") {
      if (!graph || !solver || !trafficModel) {
        throw new Error("Graph not initialized");
      }
      const tTotal0 = performance.now();
      const tSnap0 = performance.now();
      const snap = snapToNearestNode(graph, msg.lat, msg.lon, 15_000);
      const snapMs = performance.now() - tSnap0;

      if (!snap) {
        const out: QueryResponse = {
          type: "result",
          requestId: msg.requestId,
          trafficProfileId: msg.trafficProfileId,
          snap: null,
          geojson: null,
          stats: {
            snapMs,
            trafficMs: 0,
            solveMs: 0,
            contourMs: 0,
            totalMs: performance.now() - tTotal0,
            settledNodes: 0,
            algorithm: "dial",
            gridCols: 0,
            gridRows: 0,
            cellSizeMeters: 0,
          },
        };
        self.postMessage(out);
        return;
      }

      const tTraffic0 = performance.now();
      const edgeCost = trafficModel.getEdgeCosts(msg.trafficProfileId);
      const trafficMs = performance.now() - tTraffic0;

      const maxTimeSec = Math.max(...msg.thresholdsSec, 3600);
      const reach = solver.solve([{ node: snap.node }], { maxTimeSec, edgeCost });
      hasSolved = true;

      const geojson = buildIsochroneContours(graph, reach, {
        thresholdsSec: msg.thresholdsSec,
      });

      const totalMs = performance.now() - tTotal0;
      const out: QueryResponse = {
        type: "result",
        requestId: msg.requestId,
        trafficProfileId: msg.trafficProfileId,
        snap,
        geojson,
        stats: {
          snapMs,
          trafficMs,
          solveMs: reach.elapsedMs,
          contourMs: geojson.meta.contourMs,
          totalMs,
          settledNodes: reach.settledCount,
          algorithm: reach.algorithm,
          gridCols: geojson.meta.gridCols,
          gridRows: geojson.meta.gridRows,
          cellSizeMeters: geojson.meta.cellSizeMeters,
        },
      };
      self.postMessage(out);
      return;
    }

    if (msg.type === "probe") {
      if (!graph || !solver || !hasSolved) {
        self.postMessage({
          type: "probe",
          lat: msg.lat,
          lon: msg.lon,
          travelTimeSec: null,
          snapDistanceMeters: null,
        } satisfies ProbeResponse);
        return;
      }
      const snap = snapToNearestNode(graph, msg.lat, msg.lon, 2500);
      if (!snap) {
        self.postMessage({
          type: "probe",
          lat: msg.lat,
          lon: msg.lon,
          travelTimeSec: null,
          snapDistanceMeters: null,
        } satisfies ProbeResponse);
        return;
      }
      const t = solver.getTimeSec(snap.node);
      self.postMessage({
        type: "probe",
        lat: msg.lat,
        lon: msg.lon,
        travelTimeSec: Number.isFinite(t) ? t : null,
        snapDistanceMeters: snap.distanceMeters,
      } satisfies ProbeResponse);
      return;
    }

    if (msg.type === "m2-baseline") {
      const t0 = performance.now();
      const base = getOrComputeBaseline(msg.layerId, msg.trafficProfileId);
      const out: M2BaselineResponse = {
        type: "m2-baseline",
        requestId: msg.requestId,
        layerId: msg.layerId,
        trafficProfileId: msg.trafficProfileId,
        stats: base.stats,
        baselineGeojson: base.geojson,
        facilitiesGeojson: getFacilitiesGeojson(msg.layerId),
        totalMs: performance.now() - t0,
      };
      self.postMessage(out);
      return;
    }

    if (msg.type === "m2-candidate") {
      if (!graph || !solver || !trafficModel || !population) {
        throw new Error("Milestone 2 data not initialized");
      }
      const t0 = performance.now();
      const base = getOrComputeBaseline(msg.layerId, msg.trafficProfileId);
      const snap = snapToNearestNode(graph, msg.lat, msg.lon, 15_000);
      if (!snap) {
        self.postMessage({
          type: "m2-candidate",
          requestId: msg.requestId,
          layerId: msg.layerId,
          trafficProfileId: msg.trafficProfileId,
          snap: null,
          impact: null,
          totalMs: performance.now() - t0,
        } satisfies M2CandidateResponse);
        return;
      }

      const edgeCost = trafficModel.getEdgeCosts(msg.trafficProfileId);
      const impact = evaluateCandidateSite(
        graph,
        solver,
        base,
        population,
        snap.node,
        msg.layerId,
        edgeCost,
        true,
      );
      const out: M2CandidateResponse = {
        type: "m2-candidate",
        requestId: msg.requestId,
        layerId: msg.layerId,
        trafficProfileId: msg.trafficProfileId,
        snap,
        impact,
        totalMs: performance.now() - t0,
      };
      self.postMessage(out);
      return;
    }

    if (msg.type === "m2-optimize") {
      if (!graph || !solver || !trafficModel || !population) {
        throw new Error("Milestone 2 data not initialized");
      }
      const base = getOrComputeBaseline(msg.layerId, msg.trafficProfileId);
      const edgeCost = trafficModel.getEdgeCosts(msg.trafficProfileId);
      const opt = findOptimalSites(graph, solver, base, population, msg.layerId, edgeCost, 5, 48);
      const topSiteImpact = opt.sites[0]
        ? evaluateCandidateSite(
            graph,
            solver,
            base,
            population,
            opt.sites[0].node,
            msg.layerId,
            edgeCost,
            true,
          )
        : null;

      const out: M2OptimizeResponse = {
        type: "m2-optimize",
        requestId: msg.requestId,
        layerId: msg.layerId,
        trafficProfileId: msg.trafficProfileId,
        sites: opt.sites,
        evaluatedCandidates: opt.evaluatedCandidates,
        elapsedMs: opt.elapsedMs,
        topSiteImpact,
      };
      self.postMessage(out);
      return;
    }

    if (msg.type === "schools-zones") {
      if (!schoolEngine || !schoolsData) {
        throw new Error("Schools dataset not initialized");
      }
      const t0 = performance.now();
      const res = schoolEngine.computeSweetSpotZones(
        schoolsData.schools,
        { schoolType: msg.schoolType, rankBy: msg.rankBy, tier: msg.tier },
        msg.travelMode,
        msg.maxTimeSec,
        msg.clipBbox,
      );
      const out: SchoolZonesResponse = {
        type: "schools-zones",
        requestId: msg.requestId,
        travelMode: msg.travelMode,
        maxTimeSec: msg.maxTimeSec,
        qualifyingCount: res.qualifyingCount,
        totalTypedCount: res.totalTypedCount,
        totalSchoolsCount: res.totalSchoolsCount,
        tierSummary: res.tierSummary,
        zonesGeojson: res.zonesGeojson,
        schoolsGeojson: res.schoolsGeojson,
        solveMs: res.solveMs,
        contourMs: res.contourMs,
        totalMs: performance.now() - t0,
      };
      self.postMessage(out);
      return;
    }

    if (msg.type === "schools-home") {
      if (!schoolEngine || !schoolsData) {
        throw new Error("Schools dataset not initialized");
      }
      const t0 = performance.now();
      const res = schoolEngine.queryHomeSchools(
        schoolsData.schools,
        { schoolType: msg.schoolType, rankBy: msg.rankBy, tier: msg.tier },
        msg.lat,
        msg.lon,
        msg.travelMode,
        msg.maxTimeSec,
      );
      const out: SchoolHomeResponse = {
        type: "schools-home",
        requestId: msg.requestId,
        travelMode: msg.travelMode,
        maxTimeSec: msg.maxTimeSec,
        snap: res.snap,
        homeGeojson: res.homeGeojson,
        reachable: res.reachable,
        qualifyingReachableCount: res.qualifyingReachableCount,
        solveMs: res.solveMs,
        contourMs: res.contourMs,
        totalMs: performance.now() - t0,
      };
      self.postMessage(out);
      return;
    }
  } catch (err) {
    const out: ErrorResponse = {
      type: "error",
      message: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(out);
  }
};
