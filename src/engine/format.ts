// format.ts - Zero-copy RCH1 binary CSR road graph loader & O(1) spatial grid snapping

const RCH_MAGIC = 0x31484352;
const RCH_VERSION = 1;

export const EDGE_FLAG_FERRY = 1 << 4;
export const EDGE_CLASS_MASK = 0x0f;
export const METERS_PER_DEG_LAT = 111_320;
export const KM_PER_DEG_LAT = 111.32;

export function approxDistKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const cosLat = Math.cos(((lat1 + lat2) * 0.5 * Math.PI) / 180);
  return Math.hypot((lat2 - lat1) * KM_PER_DEG_LAT, (lon2 - lon1) * KM_PER_DEG_LAT * cosLat);
}

export interface RoadGraph {
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly costUnitScale: number; // units per second (10 = deciseconds)
  readonly flags: number;
  readonly bbox: readonly [number, number, number, number]; // [minLon, minLat, maxLon, maxLat]
  readonly gridCols: number;
  readonly gridRows: number;
  readonly byteLength: number;

  readonly nodeLat: Float32Array;
  readonly nodeLon: Float32Array;
  readonly headOffsets: Uint32Array;
  readonly edgeTarget: Uint32Array;
  readonly edgeCost: Uint16Array;
  readonly edgeClass: Uint8Array;
  readonly cellOffsets: Uint32Array;
}

export interface SnapResult {
  node: number;
  lat: number;
  lon: number;
  distanceMeters: number;
}

function align4(offset: number): number {
  return (offset + 3) & ~3;
}

export function parseRchGraph(buffer: ArrayBuffer): RoadGraph {
  if (buffer.byteLength < 64) {
    throw new Error(`Invalid RCH1 buffer: too small (${buffer.byteLength} bytes)`);
  }
  const view = new DataView(buffer);
  const magic = view.getUint32(0, true);
  if (magic !== RCH_MAGIC) {
    throw new Error(`Invalid RCH1 magic: 0x${magic.toString(16)}`);
  }
  const version = view.getUint32(4, true);
  if (version !== RCH_VERSION) {
    throw new Error(`Unsupported RCH version: ${version}`);
  }
  const flags = view.getUint32(8, true);
  const nodeCount = view.getUint32(12, true);
  const edgeCount = view.getUint32(16, true);
  const costUnitScale = view.getUint32(20, true);
  const minLon = view.getFloat32(24, true);
  const minLat = view.getFloat32(28, true);
  const maxLon = view.getFloat32(32, true);
  const maxLat = view.getFloat32(36, true);
  const gridCols = view.getUint32(40, true);
  const gridRows = view.getUint32(44, true);

  let offset = 64;
  const nodeLat = new Float32Array(buffer, offset, nodeCount);
  offset = align4(offset + nodeCount * 4);

  const nodeLon = new Float32Array(buffer, offset, nodeCount);
  offset = align4(offset + nodeCount * 4);

  const headOffsets = new Uint32Array(buffer, offset, nodeCount + 1);
  offset = align4(offset + (nodeCount + 1) * 4);

  const edgeTarget = new Uint32Array(buffer, offset, edgeCount);
  offset = align4(offset + edgeCount * 4);

  const edgeCost = new Uint16Array(buffer, offset, edgeCount);
  offset = align4(offset + edgeCount * 2);

  const edgeClass = new Uint8Array(buffer, offset, edgeCount);
  offset = align4(offset + edgeCount);

  const cellCount = gridCols * gridRows;
  const cellOffsets = new Uint32Array(buffer, offset, cellCount + 1);

  return {
    nodeCount,
    edgeCount,
    costUnitScale,
    flags,
    bbox: [minLon, minLat, maxLon, maxLat],
    gridCols,
    gridRows,
    byteLength: buffer.byteLength,
    nodeLat,
    nodeLon,
    headOffsets,
    edgeTarget,
    edgeCost,
    edgeClass,
    cellOffsets,
  };
}

/**
 * Snap a geographic coordinate (lat, lon) to the nearest road graph node
 * using the precomputed spatial grid index in O(1) typical time.
 */
export function snapToNearestNode(
  graph: RoadGraph,
  lat: number,
  lon: number,
  maxSnapMeters = 10_000,
): SnapResult | null {
  const [minLon, minLat, maxLon, maxLat] = graph.bbox;
  const cols = graph.gridCols;
  const rows = graph.gridRows;
  const lonSpan = Math.max(1e-5, maxLon - minLon);
  const latSpan = Math.max(1e-5, maxLat - minLat);

  const cosLat = Math.cos((lat * Math.PI) / 180);
  const metersPerDegLon = METERS_PER_DEG_LAT * cosLat;
  const cellWidthM = (lonSpan / cols) * metersPerDegLon;
  const cellHeightM = (latSpan / rows) * METERS_PER_DEG_LAT;
  const minCellStepM = Math.min(cellWidthM, cellHeightM);

  const rawCol = Math.floor(((lon - minLon) / lonSpan) * cols);
  const rawRow = Math.floor(((lat - minLat) / latSpan) * rows);
  const centerCol = Math.max(0, Math.min(cols - 1, rawCol));
  const centerRow = Math.max(0, Math.min(rows - 1, rawRow));

  const maxRing = Math.min(Math.max(cols, rows), Math.ceil(maxSnapMeters / Math.max(1, minCellStepM)) + 2);
  let bestNode = -1;
  let bestDistSq = maxSnapMeters * maxSnapMeters;

  const { nodeLat, nodeLon, cellOffsets } = graph;

  const scanCell = (c: number, r: number) => {
    const cellId = r * cols + c;
    const start = cellOffsets[cellId];
    const end = cellOffsets[cellId + 1];
    for (let u = start; u < end; u++) {
      const dy = (nodeLat[u] - lat) * METERS_PER_DEG_LAT;
      const dx = (nodeLon[u] - lon) * metersPerDegLon;
      const dSq = dx * dx + dy * dy;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestNode = u;
      }
    }
  };

  for (let ring = 0; ring <= maxRing; ring++) {
    if (ring === 0) {
      scanCell(centerCol, centerRow);
    } else {
      const rMin = Math.max(0, centerRow - ring);
      const rMax = Math.min(rows - 1, centerRow + ring);
      const cMin = Math.max(0, centerCol - ring);
      const cMax = Math.min(cols - 1, centerCol + ring);

      for (let c = cMin; c <= cMax; c++) {
        if (centerRow - ring >= 0) scanCell(c, centerRow - ring);
        if (centerRow + ring < rows) scanCell(c, centerRow + ring);
      }
      for (let r = rMin + 1; r <= rMax - 1; r++) {
        if (centerCol - ring >= 0) scanCell(centerCol - ring, r);
        if (centerCol + ring < cols) scanCell(centerCol + ring, r);
      }
    }

    if (bestNode !== -1) {
      // Conservative lower bound on distance to any cell in ring + 1
      const nextRingMinM = Math.max(0, ring) * minCellStepM;
      if (nextRingMinM * nextRingMinM > bestDistSq) {
        break;
      }
    }
  }

  if (bestNode === -1) return null;
  return {
    node: bestNode,
    lat: nodeLat[bestNode],
    lon: nodeLon[bestNode],
    distanceMeters: Math.sqrt(bestDistSq),
  };
}
