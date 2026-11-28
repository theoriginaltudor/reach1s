// reach.worker.ts - Client-side Web Worker running Milestones 1, 2, & 3:
//  - M1: RCH1 binary graph, historical traffic profiles, single-origin isochrones, hover probe
//  - M2: Multi-source facility baseline, sub-ms early-stopping candidate delta, national optimizer
//  - M3: Multimodal profiles (Car / Blue Lights / Bike / Walk) + dynamic road/bridge/flood closures

import {
  parseRchGraph,
  snapToNearestNode,
  ReachSolver,
  buildIsochroneContours,
  MultimodalCostModel,
  buildBlockedMask,
  computeDisruptionAccessLoss,
  parsePopulationBin,
  computeBaselineAccess,
  evaluateCandidateSite,
  findOptimalSites,
  FACILITY_LAYERS,
  type RoadGraph,
  type SnapResult,
  type IsochroneCollection,
  type TrafficProfileId,
  type TravelModeId,
  type DisruptionZone,
  type DisruptionAccessLoss,
  type FacilitiesDataset,
  type FacilityLayerId,
  type BaselineResult,
  type BaselineStats,
  type CandidateImpact,
  type RankedSite,
} from "../engine/index.ts";

export interface InitRequest {
  type: "init";
  graphUrl: string;
  popUrl: string;
  facilitiesUrl: string;
}

export interface QueryRequest {
  type: "query";
  requestId: number;
  lat: number;
  lon: number;
  thresholdsSec: number[];
  travelModeId: TravelModeId;
  trafficProfileId: TrafficProfileId;
  disruptions: DisruptionZone[];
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
  travelModeId: TravelModeId;
  trafficProfileId: TrafficProfileId;
  disruptions: DisruptionZone[];
}

export interface M2CandidateRequest {
  type: "m2-candidate";
  requestId: number;
  lat: number;
  lon: number;
  layerId: FacilityLayerId;
  travelModeId: TravelModeId;
  trafficProfileId: TrafficProfileId;
  disruptions: DisruptionZone[];
}

export interface M2OptimizeRequest {
  type: "m2-optimize";
  requestId: number;
  layerId: FacilityLayerId;
  travelModeId: TravelModeId;
  trafficProfileId: TrafficProfileId;
  disruptions: DisruptionZone[];
}

export type WorkerRequest =
  | InitRequest
  | QueryRequest
  | ProbeRequest
  | M2BaselineRequest
  | M2CandidateRequest
  | M2OptimizeRequest;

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
}

export interface ErrorResponse {
  type: "error";
  message: string;
}

export interface QueryResponse {
  type: "result";
  requestId: number;
  travelModeId: TravelModeId;
  trafficProfileId: TrafficProfileId;
  snap: SnapResult | null;
  geojson: IsochroneCollection | null;
  /** Undisrupted outer boundary (only present when active disruptions exist, for before/after visual comparison). */
  ghostGeojson: IsochroneCollection | null;
  zonesGeojson: GeoJSON.FeatureCollection;
  stats: {
    snapMs: number;
    maskMs: number;
    solveMs: number;
    contourMs: number;
    totalMs: number;
    settledNodes: number;
    undisruptedNodes: number | null;
    blockedEdges: number;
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
  travelModeId: TravelModeId;
  trafficProfileId: TrafficProfileId;
  stats: BaselineStats;
  baselineGeojson: IsochroneCollection;
  facilitiesGeojson: GeoJSON.FeatureCollection;
  zonesGeojson: GeoJSON.FeatureCollection;
  blockedEdges: number;
  disruptionLoss: DisruptionAccessLoss | null;
  totalMs: number;
}

export interface M2CandidateResponse {
  type: "m2-candidate";
  requestId: number;
  layerId: FacilityLayerId;
  travelModeId: TravelModeId;
  trafficProfileId: TrafficProfileId;
  snap: SnapResult | null;
  impact: CandidateImpact | null;
  totalMs: number;
}

export interface M2OptimizeResponse {
  type: "m2-optimize";
  requestId: number;
  layerId: FacilityLayerId;
  travelModeId: TravelModeId;
  trafficProfileId: TrafficProfileId;
  sites: RankedSite[];
  evaluatedCandidates: number;
  elapsedMs: number;
  topSiteImpact: CandidateImpact | null;
}

export type WorkerResponse =
  | ProgressResponse
  | InitResponse
  | ErrorResponse
  | QueryResponse
  | ProbeResponse
  | M2BaselineResponse
  | M2CandidateResponse
  | M2OptimizeResponse;

let graph: RoadGraph | null = null;
let solver: ReachSolver | null = null;
let modeModel: MultimodalCostModel | null = null;
let population: Float32Array | null = null;
let facilities: FacilitiesDataset | null = null;
let hasSolved = false;

// Cache normal (undisrupted) baselines by `${layerId}:${travelModeId}:${trafficProfileId}`
const normalBaselineCache = new Map<string, BaselineResult>();
const facilitiesGeojsonCache = new Map<FacilityLayerId, GeoJSON.FeatureCollection>();

// Cache the latest active (possibly disrupted) baseline for instant candidate delta evaluations
let activeBaselineKey = "";
let activeBaseline: BaselineResult | null = null;
let activeBlockedEdges: Uint8Array | undefined = undefined;

function disruptionKey(zones: readonly DisruptionZone[]): string {
  if (zones.length === 0) return "none";
  return zones
    .map((z) => `${z.id}@${z.lat.toFixed(4)},${z.lon.toFixed(4)},${Math.round(z.radiusMeters)}`)
    .sort()
    .join("|");
}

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
      geometry: { type: "Point", coordinates: [f.lon, f.lat] },
    })),
  };
  facilitiesGeojsonCache.set(layerId, fc);
  return fc;
}

function getOrComputeNormalBaseline(
  layerId: FacilityLayerId,
  travelModeId: TravelModeId,
  trafficProfileId: TrafficProfileId,
): BaselineResult {
  if (!graph || !solver || !modeModel || !population || !facilities) {
    throw new Error("Milestone 2 data not initialized");
  }
  const key = `${layerId}:${travelModeId}:${travelModeId === "car" ? trafficProfileId : "na"}`;
  const cached = normalBaselineCache.get(key);
  if (cached) return cached;

  const bundle = modeModel.getModeBundle(travelModeId, trafficProfileId);
  const res = computeBaselineAccess(
    graph,
    solver,
    facilities[layerId],
    population,
    layerId,
    bundle.edgeCost,
    true,
    bundle.modeBlocked,
  );
  if (normalBaselineCache.size >= 8) {
    const firstKey = normalBaselineCache.keys().next().value;
    if (firstKey !== undefined) normalBaselineCache.delete(firstKey);
  }
  normalBaselineCache.set(key, res);
  return res;
}

function getActiveBaseline(
  layerId: FacilityLayerId,
  travelModeId: TravelModeId,
  trafficProfileId: TrafficProfileId,
  disruptions: readonly DisruptionZone[],
): {
  baseline: BaselineResult;
  normal: BaselineResult;
  blockedEdges?: Uint8Array;
  blockedCount: number;
  zonesGeojson: GeoJSON.FeatureCollection;
} {
  if (!graph || !solver || !modeModel || !population || !facilities) {
    throw new Error("Milestone 2 data not initialized");
  }
  const bundle = modeModel.getModeBundle(travelModeId, trafficProfileId);
  const normal = getOrComputeNormalBaseline(layerId, travelModeId, trafficProfileId);
  const dKey = disruptionKey(disruptions);
  const fullKey = `${layerId}:${travelModeId}:${travelModeId === "car" ? trafficProfileId : "na"}:${dKey}`;

  if (disruptions.length === 0) {
    activeBaselineKey = fullKey;
    activeBaseline = normal;
    activeBlockedEdges = bundle.modeBlocked;
    return {
      baseline: normal,
      normal,
      blockedEdges: bundle.modeBlocked,
      blockedCount: 0,
      zonesGeojson: { type: "FeatureCollection", features: [] },
    };
  }

  const maskRes = buildBlockedMask(graph, disruptions, bundle.modeBlocked);
  if (activeBaselineKey === fullKey && activeBaseline) {
    return {
      baseline: activeBaseline,
      normal,
      blockedEdges: activeBlockedEdges,
      blockedCount: maskRes.blockedEdgeCount,
      zonesGeojson: maskRes.zonesGeojson,
    };
  }

  const disrupted = computeBaselineAccess(
    graph,
    solver,
    facilities[layerId],
    population,
    layerId,
    bundle.edgeCost,
    true,
    maskRes.blockedEdges,
  );
  activeBaselineKey = fullKey;
  activeBaseline = disrupted;
  activeBlockedEdges = maskRes.blockedEdges;

  return {
    baseline: disrupted,
    normal,
    blockedEdges: maskRes.blockedEdges,
    blockedCount: maskRes.blockedEdgeCount,
    zonesGeojson: maskRes.zonesGeojson,
  };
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
        self.postMessage({
          type: "progress",
          loadedBytes: Math.min(totalLoaded, contentLength),
          totalBytes: contentLength,
        } satisfies ProgressResponse);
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
      const [graphBuf, popRes, facRes] = await Promise.all([
        fetchWithProgress(msg.graphUrl),
        fetch(msg.popUrl).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null),
        fetch(msg.facilitiesUrl).then((r) => (r.ok ? (r.json() as Promise<FacilitiesDataset>) : null)).catch(() => null),
      ]);
      const fetchMs = performance.now() - tFetch0;

      const tParse0 = performance.now();
      graph = parseRchGraph(graphBuf);
      solver = new ReachSolver(graph);
      modeModel = new MultimodalCostModel(graph);
      hasSolved = false;
      normalBaselineCache.clear();
      facilitiesGeojsonCache.clear();
      activeBaselineKey = "";
      activeBaseline = null;

      let m2Ready = false;
      if (popRes && facRes) {
        population = parsePopulationBin(popRes, graph.nodeCount);
        facilities = facRes;
        m2Ready = true;
      }
      const parseMs = performance.now() - tParse0;

      self.postMessage({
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
      } satisfies InitResponse);
      return;
    }

    if (msg.type === "query") {
      if (!graph || !solver || !modeModel) {
        throw new Error("Graph not initialized");
      }
      const tTotal0 = performance.now();
      const tSnap0 = performance.now();
      const snap = snapToNearestNode(graph, msg.lat, msg.lon, 15_000);
      const snapMs = performance.now() - tSnap0;

      const bundle = modeModel.getModeBundle(msg.travelModeId, msg.trafficProfileId);
      const maskRes = buildBlockedMask(graph, msg.disruptions, bundle.modeBlocked);

      if (!snap) {
        self.postMessage({
          type: "result",
          requestId: msg.requestId,
          travelModeId: msg.travelModeId,
          trafficProfileId: msg.trafficProfileId,
          snap: null,
          geojson: null,
          ghostGeojson: null,
          zonesGeojson: maskRes.zonesGeojson,
          stats: {
            snapMs,
            maskMs: maskRes.elapsedMs,
            solveMs: 0,
            contourMs: 0,
            totalMs: performance.now() - tTotal0,
            settledNodes: 0,
            undisruptedNodes: null,
            blockedEdges: maskRes.blockedEdgeCount,
            algorithm: "dial",
            gridCols: 0,
            gridRows: 0,
            cellSizeMeters: 0,
          },
        } satisfies QueryResponse);
        return;
      }

      const maxTimeSec = Math.max(...msg.thresholdsSec, 2700);
      let ghostGeojson: IsochroneCollection | null = null;
      let undisruptedNodes: number | null = null;

      // When closures are active, compute undisrupted outer contour first so user sees exact contraction!
      if (msg.disruptions.length > 0) {
        const normalReach = solver.solve([{ node: snap.node }], {
          maxTimeSec,
          edgeCost: bundle.edgeCost,
          blockedEdges: bundle.modeBlocked,
        });
        undisruptedNodes = normalReach.settledCount;
        ghostGeojson = buildIsochroneContours(graph, normalReach, {
          thresholdsSec: [maxTimeSec],
          maxGridDim: 160,
          targetCellMeters: msg.travelModeId === "walk" ? 120 : msg.travelModeId === "bike" ? 250 : 550,
          maxOffRoadMeters: msg.travelModeId === "walk" ? 220 : msg.travelModeId === "bike" ? 550 : 1250,
        });
      }

      const reach = solver.solve([{ node: snap.node }], {
        maxTimeSec,
        edgeCost: bundle.edgeCost,
        blockedEdges: maskRes.blockedEdges,
      });
      hasSolved = true;

      const geojson = buildIsochroneContours(graph, reach, {
        thresholdsSec: msg.thresholdsSec,
        targetCellMeters: msg.travelModeId === "walk" ? 100 : msg.travelModeId === "bike" ? 220 : 500,
        maxOffRoadMeters: msg.travelModeId === "walk" ? 220 : msg.travelModeId === "bike" ? 550 : 1250,
      });

      self.postMessage({
        type: "result",
        requestId: msg.requestId,
        travelModeId: msg.travelModeId,
        trafficProfileId: msg.trafficProfileId,
        snap,
        geojson,
        ghostGeojson,
        zonesGeojson: maskRes.zonesGeojson,
        stats: {
          snapMs,
          maskMs: maskRes.elapsedMs,
          solveMs: reach.elapsedMs,
          contourMs: geojson.meta.contourMs,
          totalMs: performance.now() - tTotal0,
          settledNodes: reach.settledCount,
          undisruptedNodes,
          blockedEdges: maskRes.blockedEdgeCount,
          algorithm: reach.algorithm,
          gridCols: geojson.meta.gridCols,
          gridRows: geojson.meta.gridRows,
          cellSizeMeters: geojson.meta.cellSizeMeters,
        },
      } satisfies QueryResponse);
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
      if (!graph || !population) throw new Error("Milestone 2 data not initialized");
      const t0 = performance.now();
      const { baseline, normal, blockedCount, zonesGeojson } = getActiveBaseline(
        msg.layerId,
        msg.travelModeId,
        msg.trafficProfileId,
        msg.disruptions,
      );
      const cfg = FACILITY_LAYERS[msg.layerId];
      const disruptionLoss =
        msg.disruptions.length > 0
          ? computeDisruptionAccessLoss(
              graph,
              normal,
              baseline,
              population,
              cfg.targetSec,
              cfg.baselineMaxSec,
            )
          : null;

      self.postMessage({
        type: "m2-baseline",
        requestId: msg.requestId,
        layerId: msg.layerId,
        travelModeId: msg.travelModeId,
        trafficProfileId: msg.trafficProfileId,
        stats: baseline.stats,
        baselineGeojson: baseline.geojson,
        facilitiesGeojson: getFacilitiesGeojson(msg.layerId),
        zonesGeojson,
        blockedEdges: blockedCount,
        disruptionLoss,
        totalMs: performance.now() - t0,
      } satisfies M2BaselineResponse);
      return;
    }

    if (msg.type === "m2-candidate") {
      if (!graph || !solver || !modeModel || !population) {
        throw new Error("Milestone 2 data not initialized");
      }
      const t0 = performance.now();
      const { baseline, blockedEdges } = getActiveBaseline(
        msg.layerId,
        msg.travelModeId,
        msg.trafficProfileId,
        msg.disruptions,
      );
      const snap = snapToNearestNode(graph, msg.lat, msg.lon, 15_000);
      if (!snap) {
        self.postMessage({
          type: "m2-candidate",
          requestId: msg.requestId,
          layerId: msg.layerId,
          travelModeId: msg.travelModeId,
          trafficProfileId: msg.trafficProfileId,
          snap: null,
          impact: null,
          totalMs: performance.now() - t0,
        } satisfies M2CandidateResponse);
        return;
      }

      const bundle = modeModel.getModeBundle(msg.travelModeId, msg.trafficProfileId);
      const impact = evaluateCandidateSite(
        graph,
        solver,
        baseline,
        population,
        snap.node,
        msg.layerId,
        bundle.edgeCost,
        true,
        blockedEdges,
      );
      self.postMessage({
        type: "m2-candidate",
        requestId: msg.requestId,
        layerId: msg.layerId,
        travelModeId: msg.travelModeId,
        trafficProfileId: msg.trafficProfileId,
        snap,
        impact,
        totalMs: performance.now() - t0,
      } satisfies M2CandidateResponse);
      return;
    }

    if (msg.type === "m2-optimize") {
      if (!graph || !solver || !modeModel || !population) {
        throw new Error("Milestone 2 data not initialized");
      }
      const { baseline, blockedEdges } = getActiveBaseline(
        msg.layerId,
        msg.travelModeId,
        msg.trafficProfileId,
        msg.disruptions,
      );
      const bundle = modeModel.getModeBundle(msg.travelModeId, msg.trafficProfileId);
      const opt = findOptimalSites(
        graph,
        solver,
        baseline,
        population,
        msg.layerId,
        bundle.edgeCost,
        5,
        48,
        blockedEdges,
      );
      const topSiteImpact = opt.sites[0]
        ? evaluateCandidateSite(
            graph,
            solver,
            baseline,
            population,
            opt.sites[0].node,
            msg.layerId,
            bundle.edgeCost,
            true,
            blockedEdges,
          )
        : null;

      self.postMessage({
        type: "m2-optimize",
        requestId: msg.requestId,
        layerId: msg.layerId,
        travelModeId: msg.travelModeId,
        trafficProfileId: msg.trafficProfileId,
        sites: opt.sites,
        evaluatedCandidates: opt.evaluatedCandidates,
        elapsedMs: opt.elapsedMs,
        topSiteImpact,
      } satisfies M2OptimizeResponse);
      return;
    }
  } catch (err) {
    self.postMessage({
      type: "error",
      message: err instanceof Error ? err.message : String(err),
    } satisfies ErrorResponse);
  }
};
