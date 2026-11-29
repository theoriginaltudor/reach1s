import { parseRchGraph, snapToNearestNode, type RoadGraph, type SnapResult } from "../engine/format.ts";
import { ReachSolver } from "../engine/solver.ts";
import { buildIsochroneContours, type IsochroneCollection } from "../engine/contour.ts";
import { HistoricalTrafficModel, type TrafficProfileId } from "../engine/traffic.ts";
import {
  FacilityOptimizer,
  parsePopulationBin,
  type BaselineStats,
  type CandidateImpact,
  type FacilitiesDataset,
  type FacilityLayerId,
  type OptimizationResult,
} from "../engine/optimizer.ts";
import {
  SchoolReachEngine,
  type HomeSchoolsResult,
  type SchoolFilterOptions,
  type SchoolsDataset,
  type SchoolTravelMode,
  type SchoolZonesResult,
} from "../engine/schools.ts";
import { parseTransitBin, TransitEngine } from "../engine/transit.ts";
import {
  LivabilityEngine,
  parseGreenBin,
  type AvoidAreasDataset,
  type HousesDataset,
  type IncomeDataset,
  type LivabilityQuery,
  type LivabilityResult,
  type NeighborhoodSnapshot,
} from "../engine/livability.ts";

export interface InitRequest {
  type: "init";
  graphUrl: string;
  popUrl: string;
  facilitiesUrl: string;
  schoolsUrl: string;
  incomeUrl: string;
  avoidUrl: string;
  housesUrl: string;
  greenUrl: string;
  transitUrl: string;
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
  filter: SchoolFilterOptions;
  clipBbox?: readonly [number, number, number, number];
}

export interface SchoolHomeRequest {
  type: "schools-home";
  requestId: number;
  lat: number;
  lon: number;
  travelMode: SchoolTravelMode;
  maxTimeSec: number;
  filter: SchoolFilterOptions;
}

export interface LivabilitySpreadRequest {
  type: "livability-spread";
  requestId: number;
  query: LivabilityQuery;
  trafficProfileId: TrafficProfileId;
}

export interface LivabilityInspectRequest {
  type: "livability-inspect";
  lat: number;
  lon: number;
  query: LivabilityQuery;
  trafficProfileId: TrafficProfileId;
}

export type WorkerRequest =
  | InitRequest
  | QueryRequest
  | ProbeRequest
  | M2BaselineRequest
  | M2CandidateRequest
  | M2OptimizeRequest
  | SchoolZonesRequest
  | SchoolHomeRequest
  | LivabilitySpreadRequest
  | LivabilityInspectRequest;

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
  livabilityReady: boolean;
  transitReady: boolean;
  housesCount: number;
  avoidCount: number;
  incomeGeojson: IncomeDataset | null;
  avoidAreas: AvoidAreasDataset | null;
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
  result: OptimizationResult;
}

export interface SchoolZonesResponse {
  type: "schools-zones";
  requestId: number;
  travelMode: SchoolTravelMode;
  maxTimeSec: number;
  result: SchoolZonesResult;
  totalMs: number;
}

export interface SchoolHomeResponse {
  type: "schools-home";
  requestId: number;
  travelMode: SchoolTravelMode;
  maxTimeSec: number;
  result: HomeSchoolsResult;
  totalMs: number;
}

export interface LivabilitySpreadResponse {
  type: "livability-spread";
  requestId: number;
  result: LivabilityResult;
}

export interface LivabilityInspectResponse {
  type: "livability-inspect";
  snapshot: NeighborhoodSnapshot | null;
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
  | SchoolHomeResponse
  | LivabilitySpreadResponse
  | LivabilityInspectResponse;

let graph: RoadGraph | null = null;
let solver: ReachSolver | null = null;
let trafficModel: HistoricalTrafficModel | null = null;
let optimizer: FacilityOptimizer | null = null;
let schoolsData: SchoolsDataset | null = null;
let schoolEngine: SchoolReachEngine | null = null;
let livabilityEngine: LivabilityEngine | null = null;
let hasSolved = false;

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
      const [graphBuf, popRes, facRes, schRes, incRes, avRes, hRes, greenRes, transitRes] =
        await Promise.all([
          fetchWithProgress(msg.graphUrl),
          fetch(msg.popUrl).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null),
          fetch(msg.facilitiesUrl).then((r) => (r.ok ? (r.json() as Promise<FacilitiesDataset>) : null)).catch(() => null),
          fetch(msg.schoolsUrl).then((r) => (r.ok ? (r.json() as Promise<SchoolsDataset>) : null)).catch(() => null),
          fetch(msg.incomeUrl).then((r) => (r.ok ? (r.json() as Promise<IncomeDataset>) : null)).catch(() => null),
          fetch(msg.avoidUrl).then((r) => (r.ok ? (r.json() as Promise<AvoidAreasDataset>) : null)).catch(() => null),
          fetch(msg.housesUrl).then((r) => (r.ok ? (r.json() as Promise<HousesDataset>) : null)).catch(() => null),
          fetch(msg.greenUrl).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null),
          fetch(msg.transitUrl).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null),
        ]);
      const fetchMs = performance.now() - tFetch0;

      const tParse0 = performance.now();
      graph = parseRchGraph(graphBuf);
      solver = new ReachSolver(graph);
      trafficModel = new HistoricalTrafficModel(graph);
      schoolEngine = new SchoolReachEngine(graph);
      hasSolved = false;

      optimizer =
        popRes && facRes
          ? new FacilityOptimizer(graph, solver, parsePopulationBin(popRes, graph.nodeCount), facRes)
          : null;
      schoolsData = schRes;
      const greenData = greenRes ? parseGreenBin(greenRes, graph.nodeCount) : null;
      const transitGraph = transitRes ? parseTransitBin(transitRes) : null;
      const transitEngine = transitGraph ? new TransitEngine(graph, schoolEngine, transitGraph) : null;

      livabilityEngine =
        schoolsData && hRes && avRes
          ? new LivabilityEngine(
              graph,
              schoolEngine,
              schoolsData.schools,
              hRes.houses,
              avRes.areas,
              incRes,
              facRes?.hospitals ?? [],
              greenData,
              transitEngine,
            )
          : null;
      const parseMs = performance.now() - tParse0;

      const out: InitResponse = {
        type: "ready",
        nodeCount: graph.nodeCount,
        edgeCount: graph.edgeCount,
        byteLength: graph.byteLength,
        bbox: graph.bbox,
        fetchMs,
        parseMs,
        m2Ready: optimizer !== null,
        facilityCounts: {
          hospitals: facRes?.hospitals.length ?? 0,
          fire_stations: facRes?.fire_stations.length ?? 0,
          ambulances: facRes?.ambulances.length ?? 0,
          aeds: facRes?.aeds.length ?? 0,
        },
        schoolsReady: Boolean(schoolsData && schoolsData.schools.length > 0),
        schoolsCount: schoolsData?.schools.length ?? 0,
        schoolsSource: schoolsData?.source ?? "",
        livabilityReady: livabilityEngine !== null,
        transitReady: transitEngine !== null,
        housesCount: hRes?.houses.length ?? 0,
        avoidCount: avRes?.areas.length ?? 0,
        incomeGeojson: incRes,
        avoidAreas: avRes,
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
            gridCols: 0,
            gridRows: 0,
            cellSizeMeters: 0,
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
      const t = snap ? solver.getTimeSec(snap.node) : Infinity;
      self.postMessage({
        type: "probe",
        lat: msg.lat,
        lon: msg.lon,
        travelTimeSec: snap && Number.isFinite(t) ? t : null,
        snapDistanceMeters: snap ? snap.distanceMeters : null,
      } satisfies ProbeResponse);
      return;
    }

    if (msg.type === "m2-baseline") {
      if (!optimizer || !trafficModel) {
        throw new Error("Milestone 2 data not initialized");
      }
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
      } satisfies M2BaselineResponse);
      return;
    }

    if (msg.type === "m2-candidate") {
      if (!graph || !optimizer || !trafficModel) {
        throw new Error("Milestone 2 data not initialized");
      }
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
      } satisfies M2CandidateResponse);
      return;
    }

    if (msg.type === "m2-optimize") {
      if (!optimizer || !trafficModel) {
        throw new Error("Milestone 2 data not initialized");
      }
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
      } satisfies M2OptimizeResponse);
      return;
    }

    if (msg.type === "schools-zones") {
      if (!schoolEngine || !schoolsData) {
        throw new Error("Schools dataset not initialized");
      }
      const t0 = performance.now();
      const result = schoolEngine.computeSweetSpotZones(
        schoolsData.schools,
        msg.filter,
        msg.travelMode,
        msg.maxTimeSec,
        msg.clipBbox,
      );
      self.postMessage({
        type: "schools-zones",
        requestId: msg.requestId,
        travelMode: msg.travelMode,
        maxTimeSec: msg.maxTimeSec,
        result,
        totalMs: performance.now() - t0,
      } satisfies SchoolZonesResponse);
      return;
    }

    if (msg.type === "schools-home") {
      if (!schoolEngine || !schoolsData) {
        throw new Error("Schools dataset not initialized");
      }
      const t0 = performance.now();
      const result = schoolEngine.queryHomeSchools(
        schoolsData.schools,
        msg.filter,
        msg.lat,
        msg.lon,
        msg.travelMode,
        msg.maxTimeSec,
      );
      self.postMessage({
        type: "schools-home",
        requestId: msg.requestId,
        travelMode: msg.travelMode,
        maxTimeSec: msg.maxTimeSec,
        result,
        totalMs: performance.now() - t0,
      } satisfies SchoolHomeResponse);
      return;
    }

    if (msg.type === "livability-spread") {
      if (!livabilityEngine || !trafficModel) {
        throw new Error("Spot Finder data not initialized");
      }
      const result = livabilityEngine.computePerfectSpotSpread(
        msg.query,
        trafficModel.getEdgeCosts(msg.trafficProfileId),
      );
      const out: LivabilitySpreadResponse = {
        type: "livability-spread",
        requestId: msg.requestId,
        result,
      };
      if (result.raster) {
        (self as unknown as Worker).postMessage(out, [result.raster.rgba.buffer]);
      } else {
        self.postMessage(out);
      }
      return;
    }

    if (msg.type === "livability-inspect") {
      if (!livabilityEngine || !trafficModel) {
        self.postMessage({ type: "livability-inspect", snapshot: null } satisfies LivabilityInspectResponse);
        return;
      }
      const snapshot = livabilityEngine.inspectLocation(
        msg.lat,
        msg.lon,
        msg.query,
        trafficModel.getEdgeCosts(msg.trafficProfileId),
      );
      self.postMessage({ type: "livability-inspect", snapshot } satisfies LivabilityInspectResponse);
      return;
    }
  } catch (err) {
    self.postMessage({
      type: "error",
      message: err instanceof Error ? err.message : String(err),
    } satisfies ErrorResponse);
  }
};
