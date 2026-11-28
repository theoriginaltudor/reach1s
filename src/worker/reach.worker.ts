// reach.worker.ts - Client-side Web Worker running RCH1 graph loading, Dijkstra, & Marching Squares

import {
  parseRchGraph,
  snapToNearestNode,
  ReachSolver,
  buildIsochroneContours,
  HistoricalTrafficModel,
  type RoadGraph,
  type SnapResult,
  type IsochroneCollection,
  type TrafficProfileId,
} from "../engine/index.ts";

export interface InitRequest {
  type: "init";
  graphUrl: string;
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

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;

  try {
    if (msg.type === "init") {
      const tFetch0 = performance.now();
      const resp = await fetch(msg.graphUrl);
      if (!resp.ok) {
        throw new Error(`Failed to fetch graph (${resp.status} ${resp.statusText})`);
      }

      const contentLength = Number(resp.headers.get("Content-Length") ?? "0");
      let buffer: ArrayBuffer;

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
        buffer = merged.buffer;
      } else {
        buffer = await resp.arrayBuffer();
      }
      const fetchMs = performance.now() - tFetch0;

      const tParse0 = performance.now();
      graph = parseRchGraph(buffer);
      solver = new ReachSolver(graph);
      trafficModel = new HistoricalTrafficModel(graph);
      hasSolved = false;
      const parseMs = performance.now() - tParse0;

      const out: InitResponse = {
        type: "ready",
        nodeCount: graph.nodeCount,
        edgeCount: graph.edgeCount,
        byteLength: graph.byteLength,
        bbox: graph.bbox,
        fetchMs,
        parseMs,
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
        const out: ProbeResponse = {
          type: "probe",
          lat: msg.lat,
          lon: msg.lon,
          travelTimeSec: null,
          snapDistanceMeters: null,
        };
        self.postMessage(out);
        return;
      }
      const snap = snapToNearestNode(graph, msg.lat, msg.lon, 2500);
      if (!snap) {
        const out: ProbeResponse = {
          type: "probe",
          lat: msg.lat,
          lon: msg.lon,
          travelTimeSec: null,
          snapDistanceMeters: null,
        };
        self.postMessage(out);
        return;
      }
      const t = solver.getTimeSec(snap.node);
      const out: ProbeResponse = {
        type: "probe",
        lat: msg.lat,
        lon: msg.lon,
        travelTimeSec: Number.isFinite(t) ? t : null,
        snapDistanceMeters: snap.distanceMeters,
      };
      self.postMessage(out);
    }
  } catch (err) {
    const out: ErrorResponse = {
      type: "error",
      message: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(out);
  }
};
