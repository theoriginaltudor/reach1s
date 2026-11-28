// disruptions.ts - Dynamic road closures, bridge outages, & disaster resilience impact engine
// Uses the RCH1 256x256 spatial grid to build blocked edge bitmasks in < 0.5 ms client-side.

import type { RoadGraph } from "./format.ts";
import type { BaselineResult } from "./optimizer.ts";

export interface DisruptionZone {
  id: string;
  label: string;
  lat: number;
  lon: number;
  radiusMeters: number;
  kind: "bridge" | "flood" | "roadblock";
}

export interface DisruptionPreset {
  id: string;
  shortLabel: string;
  label: string;
  description: string;
  focus: { lat: number; lon: number; zoom: number };
  zones: readonly DisruptionZone[];
}

export const DISRUPTION_PRESETS: readonly DisruptionPreset[] = [
  {
    id: "storebaelt",
    shortLabel: "Storebælt",
    label: "Storebælt Bridge Closed",
    description: "Great Belt Fixed Link shut down (severs Zealand ↔ Funen/Jutland)",
    focus: { lat: 55.34, lon: 10.97, zoom: 7.4 },
    zones: [
      { id: "storebaelt-1", label: "Storebælt Bridge", lat: 55.3420, lon: 10.9750, radiusMeters: 3500, kind: "bridge" },
    ],
  },
  {
    id: "cph-harbor",
    shortLabel: "CPH Harbor",
    label: "CPH Harbor Bridges Out",
    description: "Knippelsbro, Langebro, Sjællandsbroen & Kalvebod closed (isolates Amager)",
    focus: { lat: 55.658, lon: 12.575, zoom: 11.2 },
    zones: [
      { id: "cph-knippels", label: "Knippelsbro", lat: 55.6744, lon: 12.5868, radiusMeters: 320, kind: "bridge" },
      { id: "cph-langebro", label: "Langebro", lat: 55.6695, lon: 12.5795, radiusMeters: 350, kind: "bridge" },
      { id: "cph-sjaelland", label: "Sjællandsbroen", lat: 55.6430, lon: 12.5480, radiusMeters: 520, kind: "bridge" },
      { id: "cph-kalvebod", label: "Kalvebodbroerne (E20)", lat: 55.6115, lon: 12.5225, radiusMeters: 1200, kind: "bridge" },
    ],
  },
  {
    id: "limfjord",
    shortLabel: "Limfjord",
    label: "Limfjord Crossings Out",
    description: "Limfjordstunnelen (E45) & Limfjordsbroen closed in Aalborg",
    focus: { lat: 57.058, lon: 9.95, zoom: 10.2 },
    zones: [
      { id: "limfjord-bridge", label: "Limfjordsbroen", lat: 57.0558, lon: 9.9206, radiusMeters: 650, kind: "bridge" },
      { id: "limfjord-tunnel", label: "Limfjordstunnelen (E45)", lat: 57.0568, lon: 9.9922, radiusMeters: 950, kind: "bridge" },
    ],
  },
  {
    id: "little-belt",
    shortLabel: "Little Belt",
    label: "Little Belt Bridges Out",
    description: "New & Old Little Belt bridges closed (severs Funen ↔ Jutland)",
    focus: { lat: 55.517, lon: 9.74, zoom: 9.4 },
    zones: [
      { id: "lillebaelt-new", label: "Ny Lillebæltsbro (E20)", lat: 55.5186, lon: 9.7495, radiusMeters: 1200, kind: "bridge" },
      { id: "lillebaelt-old", label: "Den Gamle Lillebæltsbro", lat: 55.5170, lon: 9.7095, radiusMeters: 900, kind: "bridge" },
    ],
  },
  {
    id: "koge-flood",
    shortLabel: "Køge Flood",
    label: "Køge Bugt Storm Surge",
    description: "Coastal flooding along Køge Bugt Motorvejen (E20/E47)",
    focus: { lat: 55.565, lon: 12.31, zoom: 9.6 },
    zones: [
      { id: "koge-surge-1", label: "Greve / Ishøj Surge", lat: 55.5980, lon: 12.3450, radiusMeters: 3200, kind: "flood" },
      { id: "koge-surge-2", label: "Solrød / Karlslunde Surge", lat: 55.5350, lon: 12.2380, radiusMeters: 2800, kind: "flood" },
    ],
  },
];

export interface BlockedMaskResult {
  blockedEdges?: Uint8Array;
  blockedEdgeCount: number;
  blockedNodeCount: number;
  elapsedMs: number;
  zonesGeojson: GeoJSON.FeatureCollection;
}

export interface DisruptionAccessLoss {
  lostSlaPop: number;
  strandedPop: number;
  degradedPop: number;
  avgAddedDelayMin: number;
  normalCoveragePct: number;
  disruptedCoveragePct: number;
  lostPointsGeojson: GeoJSON.FeatureCollection;
}

const INF = 0xffffffff;
const METERS_PER_DEG_LAT = 111_320;

/**
 * Generates a GeoJSON circle polygon for rendering a disruption zone on MapLibre.
 */
export function disruptionZonesToGeojson(zones: readonly DisruptionZone[]): GeoJSON.FeatureCollection {
  const steps = 36;
  return {
    type: "FeatureCollection",
    features: zones.map((z) => {
      const cosLat = Math.cos((z.lat * Math.PI) / 180);
      const dLat = z.radiusMeters / METERS_PER_DEG_LAT;
      const dLon = z.radiusMeters / (METERS_PER_DEG_LAT * cosLat);
      const ring: number[][] = [];
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        ring.push([z.lon + Math.cos(a) * dLon, z.lat + Math.sin(a) * dLat]);
      }
      return {
        type: "Feature",
        properties: { id: z.id, label: z.label, kind: z.kind, radiusMeters: z.radiusMeters },
        geometry: { type: "Polygon", coordinates: [ring] },
      };
    }),
  };
}

function pointToSegDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return (px - ax) * (px - ax) + (py - ay) * (py - ay);
  let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return (px - cx) * (px - cx) + (py - cy) * (py - cy);
}

/**
 * Builds an edge-blocking bitmask from active disruption zones (merged with any mode-blocked mask).
 * Scans ONLY spatial grid cells overlapping each zone (+500m margin for long bridge edges) -> < 0.5 ms!
 */
export function buildBlockedMask(
  graph: RoadGraph,
  zones: readonly DisruptionZone[],
  modeBlocked?: Uint8Array,
): BlockedMaskResult {
  const t0 = performance.now();
  const zonesGeojson = disruptionZonesToGeojson(zones);

  if (zones.length === 0) {
    return {
      blockedEdges: modeBlocked,
      blockedEdgeCount: 0,
      blockedNodeCount: 0,
      elapsedMs: performance.now() - t0,
      zonesGeojson,
    };
  }

  const mask = modeBlocked ? new Uint8Array(modeBlocked) : new Uint8Array(graph.edgeCount);
  const [minLon, minLat, maxLon, maxLat] = graph.bbox;
  const lonSpan = Math.max(1e-5, maxLon - minLon);
  const latSpan = Math.max(1e-5, maxLat - minLat);
  const { gridCols, gridRows, cellOffsets, nodeLat, nodeLon, headOffsets, edgeTarget } = graph;

  let blockedEdgeCount = 0;
  let blockedNodeCount = 0;

  for (const z of zones) {
    const cosLat = Math.cos((z.lat * Math.PI) / 180);
    const metersPerDegLon = METERS_PER_DEG_LAT * cosLat;
    const scanRadiusM = z.radiusMeters + 500; // Margin to catch bridge spans crossing the circle
    const dLat = scanRadiusM / METERS_PER_DEG_LAT;
    const dLon = scanRadiusM / metersPerDegLon;
    const rSq = z.radiusMeters * z.radiusMeters;

    const cMin = Math.max(0, Math.floor(((z.lon - dLon - minLon) / lonSpan) * gridCols));
    const cMax = Math.min(gridCols - 1, Math.floor(((z.lon + dLon - minLon) / lonSpan) * gridCols));
    const rMin = Math.max(0, Math.floor(((z.lat - dLat - minLat) / latSpan) * gridRows));
    const rMax = Math.min(gridRows - 1, Math.floor(((z.lat + dLat - minLat) / latSpan) * gridRows));

    for (let r = rMin; r <= rMax; r++) {
      for (let c = cMin; c <= cMax; c++) {
        const cid = r * gridCols + c;
        const uStart = cellOffsets[cid];
        const uEnd = cellOffsets[cid + 1];

        for (let u = uStart; u < uEnd; u++) {
          const ux = (nodeLon[u] - z.lon) * metersPerDegLon;
          const uy = (nodeLat[u] - z.lat) * METERS_PER_DEG_LAT;
          const uInside = ux * ux + uy * uy <= rSq;
          if (uInside) blockedNodeCount++;

          const eStart = headOffsets[u];
          const eEnd = headOffsets[u + 1];
          for (let e = eStart; e < eEnd; e++) {
            if (mask[e] !== 0) continue;
            if (uInside) {
              mask[e] = 1;
              blockedEdgeCount++;
              continue;
            }
            const v = edgeTarget[e];
            const vx = (nodeLon[v] - z.lon) * metersPerDegLon;
            const vy = (nodeLat[v] - z.lat) * METERS_PER_DEG_LAT;
            if (vx * vx + vy * vy <= rSq || pointToSegDistSq(0, 0, ux, uy, vx, vy) <= rSq) {
              mask[e] = 1;
              blockedEdgeCount++;
            }
          }
        }
      }
    }
  }

  return {
    blockedEdges: mask,
    blockedEdgeCount,
    blockedNodeCount,
    elapsedMs: performance.now() - t0,
    zonesGeojson,
  };
}

/**
 * Compares normal vs disrupted multi-source facility baselines to quantify population
 * losing SLA access, stranded residents, and spatial hotspots of access loss.
 */
export function computeDisruptionAccessLoss(
  graph: RoadGraph,
  normal: BaselineResult,
  disrupted: BaselineResult,
  population: Float32Array,
  targetSec: number,
  capSec: number,
): DisruptionAccessLoss {
  const scale = graph.costUnitScale;
  const targetDs = Math.round(targetSec * scale);
  const capDs = Math.round(capSec * scale);
  const minDelayDs = Math.round(60 * scale); // >= 1 min added delay

  const nDist = normal.baselineDist;
  const dDist = disrupted.baselineDist;
  const n = graph.nodeCount;

  let lostSlaPop = 0;
  let strandedPop = 0;
  let degradedPop = 0;
  let addedPersonDs = 0;

  // Aggregate lost-access population onto a coarse 90x90 grid (~4km cells) for crisp crimson hotspot rendering
  const [minLon, minLat, maxLon, maxLat] = graph.bbox;
  const lonSpan = Math.max(1e-5, maxLon - minLon);
  const latSpan = Math.max(1e-5, maxLat - minLat);
  const gCols = 90;
  const gRows = 90;
  const cellLost = new Float64Array(gCols * gRows);
  const cellSumLat = new Float64Array(gCols * gRows);
  const cellSumLon = new Float64Array(gCols * gRows);
  const { nodeLat, nodeLon } = graph;

  for (let u = 0; u < n; u++) {
    const pop = population[u];
    if (pop <= 0) continue;
    const nd = nDist[u];
    const dd = dDist[u];
    if (dd <= nd) continue;

    if (nd < INF && dd === INF) {
      strandedPop += pop;
    }

    const oldCapped = nd === INF ? capDs : Math.min(nd, capDs);
    const newCapped = dd === INF ? capDs : Math.min(dd, capDs);
    const addedDs = Math.max(0, newCapped - oldCapped);

    if (addedDs >= minDelayDs) {
      degradedPop += pop;
      addedPersonDs += pop * addedDs;
    }

    if (nd <= targetDs && dd > targetDs) {
      lostSlaPop += pop;
      const c = Math.max(0, Math.min(gCols - 1, Math.floor(((nodeLon[u] - minLon) / lonSpan) * gCols)));
      const r = Math.max(0, Math.min(gRows - 1, Math.floor(((nodeLat[u] - minLat) / latSpan) * gRows)));
      const cid = r * gCols + c;
      cellLost[cid] += pop;
      cellSumLat[cid] += nodeLat[u] * pop;
      cellSumLon[cid] += nodeLon[u] * pop;
    }
  }

  const features: GeoJSON.Feature[] = [];
  for (let cid = 0; cid < gCols * gRows; cid++) {
    const lost = cellLost[cid];
    if (lost < 25) continue;
    features.push({
      type: "Feature",
      properties: { lostPop: Math.round(lost) },
      geometry: {
        type: "Point",
        coordinates: [cellSumLon[cid] / lost, cellSumLat[cid] / lost],
      },
    });
  }

  return {
    lostSlaPop,
    strandedPop,
    degradedPop,
    avgAddedDelayMin: degradedPop > 0 ? addedPersonDs / (degradedPop * scale * 60) : 0,
    normalCoveragePct: normal.stats.coveragePct,
    disruptedCoveragePct: disrupted.stats.coveragePct,
    lostPointsGeojson: { type: "FeatureCollection", features },
  };
}
