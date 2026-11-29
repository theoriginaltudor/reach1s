// contour.ts - Fast 2D scalar-field splatting + Chamfer off-road propagation + Marching Squares
// Generates clean, hole-preserving GeoJSON MultiPolygon isochrones in ~10-25ms.

import { EDGE_FLAG_FERRY, METERS_PER_DEG_LAT, type RoadGraph } from "./format.ts";
import type { ReachResult } from "./solver.ts";

export interface IsochroneOptions {
  /** Thresholds in seconds (e.g. [900, 1800, 2700, 3600]). */
  thresholdsSec: readonly number[];
  /** Maximum grid dimension per axis (default: 220). */
  maxGridDim?: number;
  /** Target cell resolution in meters (default: 500m). */
  targetCellMeters?: number;
  /** Maximum off-road distance to fill from nearest road in meters (default: 1200m). */
  maxOffRoadMeters?: number;
  /** Off-road access speed in km/h (default: 10 km/h). */
  offRoadSpeedKmh?: number;
  /** Number of Chaikin smoothing passes (default: 1). */
  smoothPasses?: number;
  /** Optional bounding box [minLon, minLat, maxLon, maxLat] to clip grid for high-res local views. */
  clipBbox?: readonly [number, number, number, number];
}

export interface IsochroneFeature {
  type: "Feature";
  properties: {
    thresholdSec: number;
    thresholdMin: number;
    ringCount: number;
  };
  geometry: {
    type: "MultiPolygon";
    coordinates: number[][][][];
  };
}

export interface IsochroneCollection {
  type: "FeatureCollection";
  features: IsochroneFeature[];
  meta: {
    gridCols: number;
    gridRows: number;
    cellSizeMeters: number;
    contourMs: number;
  };
}

const INF = 1e9;

// Reusable scratch buffers for zero-GC contouring in the worker
let scratchTimeGrid = new Float32Array(0);
let scratchOffRoad = new Float32Array(0);

function ensureGridScratch(size: number): void {
  if (scratchTimeGrid.length < size) {
    scratchTimeGrid = new Float32Array(size);
    scratchOffRoad = new Float32Array(size);
  }
}

export function buildIsochroneContours(
  graph: RoadGraph,
  reach: ReachResult,
  options: IsochroneOptions,
): IsochroneCollection {
  const t0 = performance.now();
  const thresholds = [...options.thresholdsSec].sort((a, b) => b - a); // Largest first (60, 45, 30, 15) for painting order
  const maxThresholdSec = thresholds[0] ?? 3600;
  const maxGridDim = options.maxGridDim ?? 220;
  const targetCellMeters = options.targetCellMeters ?? 500;
  const maxOffRoadMeters = options.maxOffRoadMeters ?? 1250;
  const offRoadSpeedMps = (options.offRoadSpeedKmh ?? 10) / 3.6;
  const smoothPasses = options.smoothPasses ?? 1;

  const { settledCount, settledNodes, dist, visitedGen, generation, costUnitScale } = reach;
  const { nodeLat, nodeLon, headOffsets, edgeTarget, edgeClass } = graph;

  if (settledCount === 0) {
    return {
      type: "FeatureCollection",
      features: [],
      meta: { gridCols: 0, gridRows: 0, cellSizeMeters: 0, contourMs: performance.now() - t0 },
    };
  }

  // 1. Compute tight bounding box of settled nodes (or intersect with optional clipBbox)
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  const maxDs = Math.round(maxThresholdSec * costUnitScale);

  const clip = options.clipBbox;
  if (clip) {
    minLon = clip[0];
    minLat = clip[1];
    maxLon = clip[2];
    maxLat = clip[3];
  } else {
    for (let i = 0; i < settledCount; i++) {
      const u = settledNodes[i];
      if (dist[u] > maxDs) break;
      const la = nodeLat[u];
      const lo = nodeLon[u];
      if (la < minLat) minLat = la;
      if (la > maxLat) maxLat = la;
      if (lo < minLon) minLon = lo;
      if (lo > maxLon) maxLon = lo;
    }
  }

  if (!Number.isFinite(minLat) || minLat >= maxLat || minLon >= maxLon) {
    return {
      type: "FeatureCollection",
      features: [],
      meta: { gridCols: 0, gridRows: 0, cellSizeMeters: 0, contourMs: performance.now() - t0 },
    };
  }

  const midLat = 0.5 * (minLat + maxLat);
  const metersPerDegLon = METERS_PER_DEG_LAT * Math.cos((midLat * Math.PI) / 180);

  // Pad bbox by maxOffRoadMeters + 2 cells so contours never clip at grid boundary
  const padM = maxOffRoadMeters + targetCellMeters * 2;
  const padLat = padM / METERS_PER_DEG_LAT;
  const padLon = padM / metersPerDegLon;
  minLat -= padLat;
  maxLat += padLat;
  minLon -= padLon;
  maxLon += padLon;

  const widthM = Math.max(1000, (maxLon - minLon) * metersPerDegLon);
  const heightM = Math.max(1000, (maxLat - minLat) * METERS_PER_DEG_LAT);

  const cellSizeM = Math.max(
    targetCellMeters,
    widthM / (maxGridDim - 2),
    heightM / (maxGridDim - 2),
  );
  const cols = Math.min(maxGridDim, Math.max(16, Math.ceil(widthM / cellSizeM) + 2));
  const rows = Math.min(maxGridDim, Math.max(16, Math.ceil(heightM / cellSizeM) + 2));

  const dLon = (maxLon - minLon) / (cols - 1);
  const dLat = (maxLat - minLat) / (rows - 1);
  const invDLon = 1 / dLon;
  const invDLat = 1 / dLat;
  const stepXM = dLon * metersPerDegLon;
  const stepYM = dLat * METERS_PER_DEG_LAT;
  const stepDiagM = Math.hypot(stepXM, stepYM);

  const totalCells = cols * rows;
  ensureGridScratch(totalCells);
  const timeGrid = scratchTimeGrid;
  const offRoad = scratchOffRoad;
  timeGrid.fill(INF, 0, totalCells);
  offRoad.fill(INF, 0, totalCells);

  const invScale = 1 / costUnitScale;

  // 2. Splat settled nodes and interpolate long edges (bridges / motorways) onto grid
  for (let i = 0; i < settledCount; i++) {
    const u = settledNodes[i];
    const du = dist[u];
    if (du > maxDs) break;

    const tu = du * invScale;
    const uLat = nodeLat[u];
    const uLon = nodeLon[u];
    const gx = Math.round((uLon - minLon) * invDLon);
    const gy = Math.round((uLat - minLat) * invDLat);

    if (gx > 0 && gx < cols - 1 && gy > 0 && gy < rows - 1) {
      const idx = gy * cols + gx;
      if (tu < timeGrid[idx]) {
        timeGrid[idx] = tu;
        offRoad[idx] = 0;
      }
    }

    // Interpolate along long outgoing edges so bridges and rural highways stay continuous
    // (skip ferry sea lanes so they don't paint land corridors across open water)
    const eStart = headOffsets[u];
    const eEnd = headOffsets[u + 1];
    for (let e = eStart; e < eEnd; e++) {
      if ((edgeClass[e] & EDGE_FLAG_FERRY) !== 0) continue;
      const v = edgeTarget[e];
      if (visitedGen[v] !== generation) continue;
      const dv = dist[v];
      if (dv > maxDs) continue;
      // Avoid double-sampling bidirectional edges by only interpolating u < v (or when dv > du)
      if (v < u && dv <= du) continue;

      const vLat = nodeLat[v];
      const vLon = nodeLon[v];
      const dxCells = Math.abs(vLon - uLon) * invDLon;
      const dyCells = Math.abs(vLat - uLat) * invDLat;
      const maxDelta = Math.max(dxCells, dyCells);
      if (maxDelta <= 1.1) continue;

      const steps = Math.min(24, Math.ceil(maxDelta));
      const tv = dv * invScale;
      for (let s = 1; s < steps; s++) {
        const f = s / steps;
        const sLon = uLon + (vLon - uLon) * f;
        const sLat = uLat + (vLat - uLat) * f;
        const sTime = tu + (tv - tu) * f;
        const sx = Math.round((sLon - minLon) * invDLon);
        const sy = Math.round((sLat - minLat) * invDLat);
        if (sx > 0 && sx < cols - 1 && sy > 0 && sy < rows - 1) {
          const sIdx = sy * cols + sx;
          if (sTime < timeGrid[sIdx]) {
            timeGrid[sIdx] = sTime;
            offRoad[sIdx] = 0;
          }
        }
      }
    }
  }

  // 3. Two-pass Chamfer distance propagation (bounded by maxOffRoadMeters)
  const dtX = stepXM / offRoadSpeedMps;
  const dtY = stepYM / offRoadSpeedMps;
  const dtDiag = stepDiagM / offRoadSpeedMps;

  // Forward pass (top-left -> bottom-right)
  for (let y = 1; y < rows - 1; y++) {
    const rowOff = y * cols;
    const prevRow = rowOff - cols;
    for (let x = 1; x < cols - 1; x++) {
      const idx = rowOff + x;
      let bestT = timeGrid[idx];
      let bestOff = offRoad[idx];

      // Left (x-1, y)
      let n = idx - 1;
      let cOff = offRoad[n] + stepXM;
      if (cOff <= maxOffRoadMeters) {
        const cT = timeGrid[n] + dtX;
        if (cT < bestT) { bestT = cT; bestOff = cOff; }
      }
      // Top (x, y-1)
      n = prevRow + x;
      cOff = offRoad[n] + stepYM;
      if (cOff <= maxOffRoadMeters) {
        const cT = timeGrid[n] + dtY;
        if (cT < bestT) { bestT = cT; bestOff = cOff; }
      }
      // Top-left (x-1, y-1)
      n = prevRow + x - 1;
      cOff = offRoad[n] + stepDiagM;
      if (cOff <= maxOffRoadMeters) {
        const cT = timeGrid[n] + dtDiag;
        if (cT < bestT) { bestT = cT; bestOff = cOff; }
      }
      // Top-right (x+1, y-1)
      n = prevRow + x + 1;
      cOff = offRoad[n] + stepDiagM;
      if (cOff <= maxOffRoadMeters) {
        const cT = timeGrid[n] + dtDiag;
        if (cT < bestT) { bestT = cT; bestOff = cOff; }
      }

      timeGrid[idx] = bestT;
      offRoad[idx] = bestOff;
    }
  }

  // Backward pass (bottom-right -> top-left)
  for (let y = rows - 2; y >= 1; y--) {
    const rowOff = y * cols;
    const nextRow = rowOff + cols;
    for (let x = cols - 2; x >= 1; x--) {
      const idx = rowOff + x;
      let bestT = timeGrid[idx];
      let bestOff = offRoad[idx];

      // Right (x+1, y)
      let n = idx + 1;
      let cOff = offRoad[n] + stepXM;
      if (cOff <= maxOffRoadMeters) {
        const cT = timeGrid[n] + dtX;
        if (cT < bestT) { bestT = cT; bestOff = cOff; }
      }
      // Bottom (x, y+1)
      n = nextRow + x;
      cOff = offRoad[n] + stepYM;
      if (cOff <= maxOffRoadMeters) {
        const cT = timeGrid[n] + dtY;
        if (cT < bestT) { bestT = cT; bestOff = cOff; }
      }
      // Bottom-right (x+1, y+1)
      n = nextRow + x + 1;
      cOff = offRoad[n] + stepDiagM;
      if (cOff <= maxOffRoadMeters) {
        const cT = timeGrid[n] + dtDiag;
        if (cT < bestT) { bestT = cT; bestOff = cOff; }
      }
      // Bottom-left (x-1, y+1)
      n = nextRow + x - 1;
      cOff = offRoad[n] + stepDiagM;
      if (cOff <= maxOffRoadMeters) {
        const cT = timeGrid[n] + dtDiag;
        if (cT < bestT) { bestT = cT; bestOff = cOff; }
      }

      timeGrid[idx] = bestT;
      offRoad[idx] = bestOff;
    }
  }

  // 4. Marching Squares extraction for each threshold
  const features: IsochroneFeature[] = [];
  const minRingAreaDeg2 = dLon * dLat * 2.5; // drop tiny 1-cell noise specks

  for (const thresholdSec of thresholds) {
    const multiPoly = extractMarchingSquaresMultiPolygon(
      timeGrid,
      cols,
      rows,
      minLon,
      minLat,
      dLon,
      dLat,
      thresholdSec,
      minRingAreaDeg2,
      smoothPasses,
    );
    features.push({
      type: "Feature",
      properties: {
        thresholdSec,
        thresholdMin: Math.round(thresholdSec / 60),
        ringCount: multiPoly.length,
      },
      geometry: {
        type: "MultiPolygon",
        coordinates: multiPoly,
      },
    });
  }

  return {
    type: "FeatureCollection",
    features,
    meta: {
      gridCols: cols,
      gridRows: rows,
      cellSizeMeters: Math.round(cellSizeM),
      contourMs: performance.now() - t0,
    },
  };
}

// ---------------- Topological Marching Squares ----------------
//
// Cell corners:
//   v3 (x, y+1) ----- top (edge 2) ----- v2 (x+1, y+1)
//       |                                    |
//   left (edge 3)                        right (edge 1)
//       |                                    |
//   v0 (x, y)   ----- bot (edge 0) ----- v1 (x+1, y)
//
// Inside = value <= threshold.
// Segments are emitted with the INSIDE region to the LEFT of the directed segment
// (standard GeoJSON CCW exterior with positive signedArea, CW holes with negative signedArea).

const MS_SEGMENTS: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  [],                 // 0:  0000
  [[0, 3]],           // 1:  0001 (v0 inside)
  [[1, 0]],           // 2:  0010 (v1 inside)
  [[1, 3]],           // 3:  0011 (v0, v1)
  [[2, 1]],           // 4:  0100 (v2 inside)
  [[2, 3], [0, 1]],   // 5:  0101 (v0, v2 saddle - resolved dynamically)
  [[2, 0]],           // 6:  0110 (v1, v2)
  [[2, 3]],           // 7:  0111 (v0, v1, v2)
  [[3, 2]],           // 8:  1000 (v3 inside)
  [[0, 2]],           // 9:  1001 (v0, v3)
  [[3, 0], [1, 2]],   // 10: 1010 (v1, v3 saddle - resolved dynamically)
  [[1, 2]],           // 11: 1011 (v0, v1, v3)
  [[3, 1]],           // 12: 1100 (v2, v3)
  [[0, 1]],           // 13: 1101 (v0, v2, v3)
  [[3, 0]],           // 14: 1110 (v1, v2, v3)
  [],                 // 15: 1111
];

function interp(a: number, b: number, t: number): number {
  if (a >= INF * 0.5 && b >= INF * 0.5) return 0.5;
  if (a >= INF * 0.5) return 0.85;
  if (b >= INF * 0.5) return 0.15;
  const denom = b - a;
  if (Math.abs(denom) < 1e-6) return 0.5;
  const f = (t - a) / denom;
  return f < 0.02 ? 0.02 : f > 0.98 ? 0.98 : f;
}

function extractMarchingSquaresMultiPolygon(
  grid: Float32Array,
  cols: number,
  rows: number,
  minLon: number,
  minLat: number,
  dLon: number,
  dLat: number,
  threshold: number,
  minRingAreaDeg2: number,
  smoothPasses: number,
): number[][][][] {
  // Unique integer ID per grid edge:
  // Horizontal edge (x, y) connecting (x, y)-(x+1, y): id = 2 * (y * cols + x)
  // Vertical edge   (x, y) connecting (x, y)-(x, y+1): id = 2 * (y * cols + x) + 1
  const nextEdge = new Map<number, number>();
  const edgeX = new Map<number, number>();
  const edgeY = new Map<number, number>();

  const edgeId = (x: number, y: number, side: number): number => {
    switch (side) {
      case 0: return 2 * (y * cols + x);           // bottom horizontal
      case 1: return 2 * (y * cols + (x + 1)) + 1; // right vertical
      case 2: return 2 * ((y + 1) * cols + x);     // top horizontal
      default: return 2 * (y * cols + x) + 1;      // left vertical
    }
  };

  const edgeCoord = (
    x: number,
    y: number,
    side: number,
    v0: number,
    v1: number,
    v2: number,
    v3: number,
  ): [number, number] => {
    switch (side) {
      case 0: {
        const f = interp(v0, v1, threshold);
        return [minLon + (x + f) * dLon, minLat + y * dLat];
      }
      case 1: {
        const f = interp(v1, v2, threshold);
        return [minLon + (x + 1) * dLon, minLat + (y + f) * dLat];
      }
      case 2: {
        const f = interp(v3, v2, threshold);
        return [minLon + (x + f) * dLon, minLat + (y + 1) * dLat];
      }
      default: {
        const f = interp(v0, v3, threshold);
        return [minLon + x * dLon, minLat + (y + f) * dLat];
      }
    }
  };

  for (let y = 0; y < rows - 1; y++) {
    const r0 = y * cols;
    const r1 = r0 + cols;
    for (let x = 0; x < cols - 1; x++) {
      const v0 = grid[r0 + x];
      const v1 = grid[r0 + x + 1];
      const v2 = grid[r1 + x + 1];
      const v3 = grid[r1 + x];

      const mask =
        (v0 <= threshold ? 1 : 0) |
        (v1 <= threshold ? 2 : 0) |
        (v2 <= threshold ? 4 : 0) |
        (v3 <= threshold ? 8 : 0);

      if (mask === 0 || mask === 15) continue;

      let segs: ReadonlyArray<readonly [number, number]>;
      if (mask === 5) {
        const centerInside = 0.25 * (v0 + v1 + v2 + v3) <= threshold;
        segs = centerInside ? [[2, 3], [0, 1]] : [[0, 3], [2, 1]];
      } else if (mask === 10) {
        const centerInside = 0.25 * (v0 + v1 + v2 + v3) <= threshold;
        segs = centerInside ? [[3, 0], [1, 2]] : [[1, 0], [3, 2]];
      } else {
        segs = MS_SEGMENTS[mask];
      }

      for (let s = 0; s < segs.length; s++) {
        const aSide = segs[s][0];
        const bSide = segs[s][1];
        const aId = edgeId(x, y, aSide);
        const bId = edgeId(x, y, bSide);
        nextEdge.set(aId, bId);
        if (!edgeX.has(aId)) {
          const [ax, ay] = edgeCoord(x, y, aSide, v0, v1, v2, v3);
          edgeX.set(aId, ax);
          edgeY.set(aId, ay);
        }
        if (!edgeX.has(bId)) {
          const [bx, by] = edgeCoord(x, y, bSide, v0, v1, v2, v3);
          edgeX.set(bId, bx);
          edgeY.set(bId, by);
        }
      }
    }
  }

  // Trace closed rings
  const visited = new Set<number>();
  const exteriors: { ring: number[][]; area: number; bbox: [number, number, number, number] }[] = [];
  const holes: { ring: number[][]; area: number }[] = [];

  for (const startId of nextEdge.keys()) {
    if (visited.has(startId)) continue;
    const rawPts: number[][] = [];
    let cur: number | undefined = startId;
    let closed = false;

    while (cur !== undefined && !visited.has(cur)) {
      visited.add(cur);
      rawPts.push([edgeX.get(cur)!, edgeY.get(cur)!]);
      cur = nextEdge.get(cur);
      if (cur === startId) {
        closed = true;
        break;
      }
    }

    if (!closed || rawPts.length < 3) continue;

    // Optional Chaikin smoothing
    let ring = rawPts;
    for (let p = 0; p < smoothPasses; p++) {
      ring = chaikinClosed(ring);
    }

    // Simplify slightly to keep GeoJSON compact while preserving crisp curves
    ring = simplifyRing(ring, Math.min(dLon, dLat) * 0.12);
    if (ring.length < 3) continue;

    const area = signedArea(ring);
    if (Math.abs(area) < minRingAreaDeg2) continue;

    // Close GeoJSON ring (first === last)
    ring.push([ring[0][0], ring[0][1]]);

    if (area > 0) {
      exteriors.push({ ring, area, bbox: ringBbox(ring) });
    } else {
      holes.push({ ring, area });
    }
  }

  // Sort exteriors largest-first so nested island-inside-hole-inside-exterior matches tightest container
  exteriors.sort((a, b) => a.area - b.area);
  const polygons: number[][][][] = exteriors.map((e) => [e.ring]);

  for (const hole of holes) {
    const sample = hole.ring[0];
    for (let i = 0; i < exteriors.length; i++) {
      const ext = exteriors[i];
      if (
        sample[0] >= ext.bbox[0] &&
        sample[0] <= ext.bbox[2] &&
        sample[1] >= ext.bbox[1] &&
        sample[1] <= ext.bbox[3] &&
        pointInRing(sample[0], sample[1], ext.ring)
      ) {
        polygons[i].push(hole.ring);
        break;
      }
    }
  }

  return polygons;
}

function chaikinClosed(pts: number[][]): number[][] {
  const n = pts.length;
  const out: number[][] = new Array(n * 2);
  for (let i = 0; i < n; i++) {
    const p0 = pts[i];
    const p1 = pts[(i + 1) % n];
    out[i * 2] = [0.75 * p0[0] + 0.25 * p1[0], 0.75 * p0[1] + 0.25 * p1[1]];
    out[i * 2 + 1] = [0.25 * p0[0] + 0.75 * p1[0], 0.25 * p0[1] + 0.75 * p1[1]];
  }
  return out;
}

function simplifyRing(pts: number[][], eps: number): number[][] {
  if (pts.length <= 4) return pts;
  const epsSq = eps * eps;
  const out: number[][] = [pts[0]];
  let prev = pts[0];
  for (let i = 1; i < pts.length; i++) {
    const cur = pts[i];
    const next = pts[(i + 1) % pts.length];
    const dx = next[0] - prev[0];
    const dy = next[1] - prev[1];
    const lenSq = dx * dx + dy * dy;
    let distSq: number;
    if (lenSq < 1e-18) {
      distSq = (cur[0] - prev[0]) ** 2 + (cur[1] - prev[1]) ** 2;
    } else {
      const cross = (cur[0] - prev[0]) * dy - (cur[1] - prev[1]) * dx;
      distSq = (cross * cross) / lenSq;
    }
    if (distSq > epsSq) {
      out.push(cur);
      prev = cur;
    }
  }
  return out;
}

function signedArea(ring: number[][]): number {
  let sum = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return 0.5 * sum;
}

function ringBbox(ring: number[][]): [number, number, number, number] {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const x = ring[i][0];
    const y = ring[i][1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX, maxY];
}

function pointInRing(x: number, y: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}
