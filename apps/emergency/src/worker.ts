import {
  HistoricalTrafficModel,
  ReachSolver,
  parseRchGraph,
  snapToNearestNode,
  type IsochroneCollection,
  type RoadGraph,
  type SnapResult,
  type TrafficProfileId,
} from "@reach1s/core";
import {
  FacilityOptimizer,
  parsePopulationBin,
  type BaselineStats,
  type CandidateImpact,
  type FacilitiesDataset,
  type FacilityLayerId,
  type OptimizationResult,
} from "./engine/optimizer.ts";

export interface InitRequest {
  type: "init";
  graphUrl: string;
  popUrl: string;
  facilitiesUrl: string;
}

export interface BaselineRequest {
  type: "m2-baseline";
  requestId: number;
  layerId: FacilityLayerId;
  trafficProfileId: TrafficProfileId;
}

export interface CandidateRequest {
  type: "m2-candidate";
  requestId: number;
  lat: number;
  lon: number;
  layerId: FacilityLayerId;
  trafficProfileId: TrafficProfileId;
}

export interface OptimizeRequest {
  type: "m2-optimize";
  requestId: number;
  layerId: FacilityLayerId;
  trafficProfileId: TrafficProfileId;
}

export type WorkerRequest = InitRequest | BaselineRequest | CandidateRequest | OptimizeRequest;

export interface ProgressResponse {
  type: "progress";
  loadedBytes: number;
  totalBytes: number;
}

export interface InitResponse {
  type: "ready";
  facilityCounts: Record<FacilityLayerId, number>;
  fetchMs: number;
  parseMs: number;
}

export interface ErrorResponse {
  type: "error";
  message: string;
}

export interface BaselineResponse {
  type: "m2-baseline";
  requestId: number;
  layerId: FacilityLayerId;
  trafficProfileId: TrafficProfileId;
  stats: BaselineStats;
  baselineGeojson: IsochroneCollection;
  facilitiesGeojson: GeoJSON.FeatureCollection;
  totalMs: number;
}

export interface CandidateResponse {
  type: "m2-candidate";
  requestId: number;
  layerId: FacilityLayerId;
  trafficProfileId: TrafficProfileId;
  snap: SnapResult | null;
  impact: CandidateImpact | null;
  totalMs: number;
}

export interface OptimizeResponse {
  type: "m2-optimize";
  requestId: number;
  layerId: FacilityLayerId;
  trafficProfileId: TrafficProfileId;
  result: OptimizationResult;
}

export type WorkerResponse =
  | ProgressResponse
  | InitResponse
  | ErrorResponse
  | BaselineResponse
  | CandidateResponse
  | OptimizeResponse;

let graph: RoadGraph | null = null;
let trafficModel: HistoricalTrafficModel | null = null;
let optimizer: FacilityOptimizer | null = null;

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
      const [graphBuf, popBuf, facRes] = await Promise.all([
        fetchWithProgress(msg.graphUrl),
        fetch(msg.popUrl).then((r) => {
          if (!r.ok) throw new Error(`Failed to fetch ${msg.popUrl} (${r.status})`);
          return r.arrayBuffer();
        }),
        fetch(msg.facilitiesUrl).then((r) => {
          if (!r.ok) throw new Error(`Failed to fetch ${msg.facilitiesUrl} (${r.status})`);
          return r.json() as Promise<FacilitiesDataset>;
        }),
      ]);
      const fetchMs = performance.now() - tFetch0;

      const tParse0 = performance.now();
      graph = parseRchGraph(graphBuf);
      const solver = new ReachSolver(graph);
      trafficModel = new HistoricalTrafficModel(graph);
      optimizer = new FacilityOptimizer(graph, solver, parsePopulationBin(popBuf, graph.nodeCount), facRes);
      const parseMs = performance.now() - tParse0;

      self.postMessage({
        type: "ready",
        facilityCounts: {
          hospitals: facRes.hospitals.length,
          fire_stations: facRes.fire_stations.length,
          ambulances: facRes.ambulances.length,
          aeds: facRes.aeds.length,
        },
        fetchMs,
        parseMs,
      } satisfies InitResponse);
      return;
    }

    if (msg.type === "m2-baseline") {
      if (!optimizer || !trafficModel) throw new Error("Emergency planner not initialized");
      const t0 = performance.now();
      const base = optimizer.getBaseline(msg.layerId, trafficModel.getEdgeCosts(msg.trafficProfileId));
      self.postMessage({
        type: "m2-baseline",
        requestId: msg.requestId,
        layerId: msg.layerId,
        trafficProfileId: msg.trafficProfileId,
        stats: base.stats,
        baselineGeojson: base.geojson,
        facilitiesGeojson: optimizer.getFacilitiesGeojson(msg.layerId),
        totalMs: performance.now() - t0,
      } satisfies BaselineResponse);
      return;
    }

    if (msg.type === "m2-candidate") {
      if (!graph || !optimizer || !trafficModel) throw new Error("Emergency planner not initialized");
      const t0 = performance.now();
      const snap = snapToNearestNode(graph, msg.lat, msg.lon, 15_000);
      const impact = snap
        ? optimizer.evaluateCandidateNode(
            snap.node,
            msg.layerId,
            trafficModel.getEdgeCosts(msg.trafficProfileId),
            true,
          )
        : null;
      self.postMessage({
        type: "m2-candidate",
        requestId: msg.requestId,
        layerId: msg.layerId,
        trafficProfileId: msg.trafficProfileId,
        snap,
        impact,
        totalMs: performance.now() - t0,
      } satisfies CandidateResponse);
      return;
    }

    if (msg.type === "m2-optimize") {
      if (!optimizer || !trafficModel) throw new Error("Emergency planner not initialized");
      const result = optimizer.findOptimalSites(
        msg.layerId,
        trafficModel.getEdgeCosts(msg.trafficProfileId),
      );
      self.postMessage({
        type: "m2-optimize",
        requestId: msg.requestId,
        layerId: msg.layerId,
        trafficProfileId: msg.trafficProfileId,
        result,
      } satisfies OptimizeResponse);
    }
  } catch (err) {
    self.postMessage({
      type: "error",
      message: err instanceof Error ? err.message : String(err),
    } satisfies ErrorResponse);
  }
};
