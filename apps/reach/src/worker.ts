import {
  DENMARK_METROS,
  HistoricalTrafficModel,
  ReachSolver,
  buildIsochroneContours,
  parseRchGraph,
  snapToNearestNode,
  type IsochroneCollection,
  type MetroCore,
  type RoadGraph,
  type SnapResult,
  type TrafficProfileId,
} from "@reach1s/core";

export interface InitRequest {
  type: "init";
  graphUrl: string;
  metros?: readonly MetroCore[];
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

export type WorkerRequest = InitRequest | QueryRequest | ProbeRequest;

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
  isDenmark: boolean;
  fetchMs: number;
  parseMs: number;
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
  };
}

export interface ProbeResponse {
  type: "probe";
  lat: number;
  lon: number;
  travelTimeSec: number | null;
  snapDistanceMeters: number | null;
}

export type WorkerResponse =
  | ProgressResponse
  | InitResponse
  | ErrorResponse
  | QueryResponse
  | ProbeResponse;

let graph: RoadGraph | null = null;
let solver: ReachSolver | null = null;
let trafficModel: HistoricalTrafficModel | null = null;
let hasSolved = false;

function looksLikeDenmark(bbox: readonly [number, number, number, number]): boolean {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  return minLon >= 7.0 && maxLon <= 16.5 && minLat >= 53.5 && maxLat <= 58.5;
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
      const graphBuf = await fetchWithProgress(msg.graphUrl);
      const fetchMs = performance.now() - tFetch0;

      const tParse0 = performance.now();
      graph = parseRchGraph(graphBuf);
      const isDenmark = looksLikeDenmark(graph.bbox);
      const metros = msg.metros ?? (isDenmark ? DENMARK_METROS : []);
      solver = new ReachSolver(graph);
      trafficModel = new HistoricalTrafficModel(graph, metros);
      hasSolved = false;
      const parseMs = performance.now() - tParse0;

      self.postMessage({
        type: "ready",
        nodeCount: graph.nodeCount,
        edgeCount: graph.edgeCount,
        byteLength: graph.byteLength,
        bbox: graph.bbox,
        isDenmark,
        fetchMs,
        parseMs,
      } satisfies InitResponse);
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
        self.postMessage({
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
          },
        } satisfies QueryResponse);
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

      self.postMessage({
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
          totalMs: performance.now() - tTotal0,
          settledNodes: reach.settledCount,
          algorithm: reach.algorithm,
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
      const t = snap ? solver.getTimeSec(snap.node) : Infinity;
      self.postMessage({
        type: "probe",
        lat: msg.lat,
        lon: msg.lon,
        travelTimeSec: snap && Number.isFinite(t) ? t : null,
        snapDistanceMeters: snap ? snap.distanceMeters : null,
      } satisfies ProbeResponse);
    }
  } catch (err) {
    self.postMessage({
      type: "error",
      message: err instanceof Error ? err.message : String(err),
    } satisfies ErrorResponse);
  }
};
