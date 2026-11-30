import { METERS_PER_DEG_LAT, type RoadGraph } from "./format.ts";

export interface ActiveMobilityAssets {
  graph: RoadGraph;
  bikeCost: Uint16Array;
  walkCost: Uint16Array;
  walkBlocked: Uint8Array;
}

const SINUOSITY = 1.04;

function bikeSpeedMps(rc: number): number {
  if (rc <= 2) return 0;
  if (rc <= 4) return 14.5 / 3.6;
  if (rc <= 8) return 17.0 / 3.6;
  if (rc <= 13) return 15.5 / 3.6;
  return 13.0 / 3.6;
}

function walkSpeedMps(rc: number): number {
  if (rc <= 4) return 0;
  return 4.8 / 3.6;
}

function edgeDeciseconds(distMeters: number, speedMps: number): number {
  if (speedMps <= 0) return 65_535;
  const ds = Math.round((distMeters / speedMps) * 10);
  return Math.max(1, Math.min(65_000, ds));
}

function hasEdge(
  headOffsets: Uint32Array,
  edgeTarget: Uint32Array,
  u: number,
  target: number,
): boolean {
  const s = headOffsets[u];
  const e = headOffsets[u + 1];
  for (let i = s; i < e; i++) {
    if (edgeTarget[i] === target) return true;
  }
  return false;
}

export function buildActiveMobilityGraph(carGraph: RoadGraph): ActiveMobilityAssets {
  const n = carGraph.nodeCount;
  const { nodeLat, nodeLon, headOffsets, edgeTarget, edgeClass } = carGraph;

  const deg = new Uint32Array(n);
  let totalEdges = 0;
  for (let u = 0; u < n; u++) {
    const s = headOffsets[u];
    const e = headOffsets[u + 1];
    for (let idx = s; idx < e; idx++) {
      const rc = edgeClass[idx];
      if (rc <= 2) continue;
      const v = edgeTarget[idx];
      deg[u]++;
      totalEdges++;
      if (!hasEdge(headOffsets, edgeTarget, v, u)) {
        deg[v]++;
        totalEdges++;
      }
    }
  }

  const newHead = new Uint32Array(n + 1);
  for (let u = 0; u < n; u++) {
    newHead[u + 1] = newHead[u] + deg[u];
  }

  const newTarget = new Uint32Array(totalEdges);
  const newClass = new Uint8Array(totalEdges);
  const bikeCost = new Uint16Array(totalEdges);
  const walkCost = new Uint16Array(totalEdges);
  const walkBlocked = new Uint8Array(totalEdges);
  const cursor = new Uint32Array(newHead.subarray(0, n));

  for (let u = 0; u < n; u++) {
    const latU = nodeLat[u];
    const lonU = nodeLon[u];
    const cosLat = Math.cos((latU * Math.PI) / 180);
    const mpdl = METERS_PER_DEG_LAT * cosLat;
    const s = headOffsets[u];
    const e = headOffsets[u + 1];
    for (let idx = s; idx < e; idx++) {
      const rc = edgeClass[idx];
      if (rc <= 2) continue;
      const v = edgeTarget[idx];
      const dy = (nodeLat[v] - latU) * METERS_PER_DEG_LAT;
      const dx = (nodeLon[v] - lonU) * mpdl;
      const distM = Math.hypot(dx, dy) * SINUOSITY;

      const bc = edgeDeciseconds(distM, bikeSpeedMps(rc));
      const wc = edgeDeciseconds(distM, walkSpeedMps(rc));
      const wBlk = rc <= 4 ? 1 : 0;

      const p1 = cursor[u]++;
      newTarget[p1] = v;
      newClass[p1] = rc;
      bikeCost[p1] = bc;
      walkCost[p1] = wc;
      walkBlocked[p1] = wBlk;

      if (!hasEdge(headOffsets, edgeTarget, v, u)) {
        const p2 = cursor[v]++;
        newTarget[p2] = u;
        newClass[p2] = rc;
        bikeCost[p2] = bc;
        walkCost[p2] = wc;
        walkBlocked[p2] = wBlk;
      }
    }
  }

  const graph: RoadGraph = {
    ...carGraph,
    edgeCount: totalEdges,
    headOffsets: newHead,
    edgeTarget: newTarget,
    edgeCost: bikeCost,
    edgeClass: newClass,
  };

  return { graph, bikeCost, walkCost, walkBlocked };
}

export class ActiveMobilityCache {
  private readonly carGraph: RoadGraph;
  private assets: ActiveMobilityAssets | null = null;

  constructor(carGraph: RoadGraph) {
    this.carGraph = carGraph;
  }

  getAssets(): ActiveMobilityAssets {
    if (!this.assets) {
      this.assets = buildActiveMobilityGraph(this.carGraph);
    }
    return this.assets;
  }
}
