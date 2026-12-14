import {
  ActiveMobilityCache,
  HistoricalTrafficModel,
  parseRchGraph,
  type RoadGraph,
  type TrafficProfileId,
} from "@reach1s/core";
import {
  SchoolReachEngine,
  type ReachableSchool,
  type SchoolFilterOptions,
  type SchoolsDataset,
  type SchoolTravelMode,
} from "./engine/schools.ts";
import { parseTransitBin, TransitEngine } from "./engine/transit.ts";
import {
  LivabilityEngine,
  parseGreenBin,
  type AvoidAreasDataset,
  type HospitalPoint,
  type HousesDataset,
  type IncomeDataset,
  type LivabilityQuery,
  type LivabilityResult,
  type NeighborhoodSnapshot,
} from "./engine/livability.ts";

interface HospitalsFile {
  hospitals?: HospitalPoint[];
}

export interface InitRequest {
  type: "init";
  graphUrl: string;
  facilitiesUrl: string;
  schoolsUrl: string;
  incomeUrl: string;
  avoidUrl: string;
  housesUrl: string;
  greenUrl: string;
  transitUrl: string;
}

/** Schools within reach of a home or tapped point, for its popup. */
export interface NearbySchoolsRequest {
  type: "nearby-schools";
  requestId: number;
  /** RCH1 node of the house (`HouseRecord.u`) or the tapped spot (`NeighborhoodSnapshot.node`). */
  node: number;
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
  requestId: number;
  lat: number;
  lon: number;
  query: LivabilityQuery;
  trafficProfileId: TrafficProfileId;
}

export type WorkerRequest =
  | InitRequest
  | NearbySchoolsRequest
  | LivabilitySpreadRequest
  | LivabilityInspectRequest;

export interface ProgressResponse {
  type: "progress";
  loadedBytes: number;
  totalBytes: number;
}

export interface InitResponse {
  type: "ready";
  schoolsReady: boolean;
  livabilityReady: boolean;
  /** False when the listings file is missing, empty or switched off; the map still works. */
  listingsReady: boolean;
  transitReady: boolean;
  incomeGeojson: IncomeDataset | null;
  avoidAreas: AvoidAreasDataset | null;
  fetchMs: number;
  parseMs: number;
}

export interface ErrorResponse {
  type: "error";
  message: string;
}

export interface NearbySchoolsResponse {
  type: "nearby-schools";
  requestId: number;
  schools: ReachableSchool[];
}

export interface LivabilitySpreadResponse {
  type: "livability-spread";
  requestId: number;
  result: LivabilityResult;
}

export interface LivabilityInspectResponse {
  type: "livability-inspect";
  requestId: number;
  snapshot: NeighborhoodSnapshot | null;
}

export type WorkerResponse =
  | ProgressResponse
  | InitResponse
  | ErrorResponse
  | NearbySchoolsResponse
  | LivabilitySpreadResponse
  | LivabilityInspectResponse;

let graph: RoadGraph | null = null;
let trafficModel: HistoricalTrafficModel | null = null;
let schoolsData: SchoolsDataset | null = null;
let schoolEngine: SchoolReachEngine | null = null;
let livabilityEngine: LivabilityEngine | null = null;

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
      const [graphBuf, facRes, schRes, incRes, avRes, hRes, greenRes, transitRes] = await Promise.all([
        fetchWithProgress(msg.graphUrl),
        fetch(msg.facilitiesUrl).then((r) => (r.ok ? (r.json() as Promise<HospitalsFile>) : null)).catch(() => null),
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
      trafficModel = new HistoricalTrafficModel(graph);
      const activeMobility = new ActiveMobilityCache(graph);
      schoolEngine = new SchoolReachEngine(graph, activeMobility);
      schoolsData = schRes;

      const greenData = greenRes ? parseGreenBin(greenRes, graph.nodeCount) : null;
      const transitGraph = transitRes ? parseTransitBin(transitRes) : null;
      const transitEngine = transitGraph ? new TransitEngine(graph, activeMobility, transitGraph) : null;

      // Listings are optional: without them the engine still scores the map and taps.
      const houses = hRes && !hRes.disabled ? hRes.houses : [];
      livabilityEngine =
        schoolsData && avRes
          ? new LivabilityEngine(
              graph,
              schoolEngine,
              schoolsData.schools,
              houses,
              avRes.areas,
              incRes,
              facRes?.hospitals ?? [],
              greenData,
              transitEngine,
            )
          : null;
      const parseMs = performance.now() - tParse0;

      self.postMessage({
        type: "ready",
        schoolsReady: Boolean(schoolsData && schoolsData.schools.length > 0),
        livabilityReady: livabilityEngine !== null,
        listingsReady: houses.length > 0,
        transitReady: transitEngine !== null,
        incomeGeojson: incRes,
        avoidAreas: avRes,
        fetchMs,
        parseMs,
      } satisfies InitResponse);
      return;
    }

    if (msg.type === "nearby-schools") {
      const schools =
        schoolEngine && schoolsData
          ? schoolEngine.nearbySchools(
              schoolsData.schools,
              msg.filter,
              msg.node,
              msg.travelMode,
              msg.maxTimeSec,
            )
          : [];
      self.postMessage({
        type: "nearby-schools",
        requestId: msg.requestId,
        schools,
      } satisfies NearbySchoolsResponse);
      return;
    }

    if (msg.type === "livability-spread") {
      if (!livabilityEngine || !trafficModel) throw new Error("Home Finder data not initialized");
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
        self.postMessage({
          type: "livability-inspect",
          requestId: msg.requestId,
          snapshot: null,
        } satisfies LivabilityInspectResponse);
        return;
      }
      const snapshot = livabilityEngine.inspectLocation(
        msg.lat,
        msg.lon,
        msg.query,
        trafficModel.getEdgeCosts(msg.trafficProfileId),
      );
      self.postMessage({
        type: "livability-inspect",
        requestId: msg.requestId,
        snapshot,
      } satisfies LivabilityInspectResponse);
    }
  } catch (err) {
    self.postMessage({
      type: "error",
      message: err instanceof Error ? err.message : String(err),
    } satisfies ErrorResponse);
  }
};
