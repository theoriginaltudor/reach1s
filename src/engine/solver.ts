// solver.ts - High-performance multi-source & delta-capable Dijkstra engine
// Supports:
//  1) Intrusive Doubly-Linked Dial's Bucket Queue (exact O(1) push/decrease-key/pop for bounded horizons)
//  2) 4-ary Min-Heap (unbounded horizons, e.g. full-country queries > 2h)
//  3) Multi-source initialization & early-stopping baselineDist for Milestone 2 emergency access optimization

import type { RoadGraph } from "./format.ts";

export interface SourceSeed {
  node: number;
  /** Optional initial delay in seconds (e.g. dispatch/turnout time or snap walk penalty). */
  initialCostSec?: number;
}

export interface ReachQueryOptions {
  /** Max travel time horizon in seconds. Omit or pass Infinity for full-graph search. */
  maxTimeSec?: number;
  /**
   * Optional baseline distance array (in graph cost units, i.e. deciseconds) from an existing
   * multi-source solve. When provided, Dijkstra stops early whenever candidate distance >= baselineDist[v].
   * Designed for Milestone 2 real-time "new facility delta impact" evaluation.
   */
  baselineDist?: Uint32Array;
  /** Optional edge mask (1 = blocked road closure for Milestone 3). */
  blockedEdges?: Uint8Array;
  /** Optional override edge costs (e.g. historical time-of-day traffic profile). */
  edgeCost?: Uint16Array;
  /** Force a specific queue strategy (default: 'auto' chooses Dial's for <= 2h, 4-ary heap otherwise). */
  algorithm?: "auto" | "dial" | "heap";
}

export interface ReachResult {
  /** Number of settled nodes within maxTimeSec. */
  settledCount: number;
  /** Compact array of settled node IDs (valid indices: 0..settledCount-1), in non-decreasing cost order. */
  settledNodes: Uint32Array;
  /** Shared distance buffer in graph cost units (deciseconds). Valid for nodes where visitedGen[u] === generation. */
  dist: Uint32Array;
  /** Shared generation buffer. Node u was reached in this solve iff visitedGen[u] === generation. */
  visitedGen: Uint32Array;
  /** Generation ID of this solve. */
  generation: number;
  /** Graph cost units per second (10 = deciseconds). */
  costUnitScale: number;
  /** Algorithm used ('dial' | 'heap'). */
  algorithm: "dial" | "heap";
  /** Pure solver wall time in ms. */
  elapsedMs: number;
}

export interface NearestSourceOptions {
  maxTimeSec: number;
  edgeCost?: Uint16Array;
  blockedEdges?: Uint8Array;
}

export interface NearestSourceField {
  timeSec: Float32Array;
  sourceIdx: Int32Array;
}

const INF = 0xffffffff;
const UNREACHED_SEC = 1e9;
const MAX_DIAL_BUCKETS = 72_001; // Up to 7200.0 seconds (2 hours) at 0.1s resolution

export class ReachSolver {
  readonly graph: RoadGraph;

  // Persistent zero-allocation typed arrays
  private readonly dist: Uint32Array;
  private readonly visitedGen: Uint32Array;
  private readonly settledNodes: Uint32Array;
  private currentGen = 0;

  // Dial's intrusive doubly-linked bucket queue buffers
  private readonly bucketHead: Int32Array;
  private readonly prevNode: Int32Array;
  private readonly nextNode: Int32Array;

  // 4-ary min-heap buffers (lazy-allocated on first heap query to save memory if unused)
  private heapNode: Uint32Array | null = null;
  private heapDist: Uint32Array | null = null;
  private heapPos: Int32Array | null = null;

  constructor(graph: RoadGraph) {
    this.graph = graph;
    const n = graph.nodeCount;
    this.dist = new Uint32Array(n);
    this.visitedGen = new Uint32Array(n);
    this.settledNodes = new Uint32Array(n);

    this.bucketHead = new Int32Array(MAX_DIAL_BUCKETS);
    this.bucketHead.fill(-1);
    this.prevNode = new Int32Array(n);
    this.nextNode = new Int32Array(n);
  }

  private nextGeneration(): number {
    this.currentGen = (this.currentGen + 1) >>> 0;
    if (this.currentGen === 0) {
      this.visitedGen.fill(0);
      this.currentGen = 1;
    }
    return this.currentGen;
  }

  private ensureHeapBuffers(): void {
    if (this.heapNode) return;
    const n = this.graph.nodeCount;
    this.heapNode = new Uint32Array(n);
    this.heapDist = new Uint32Array(n);
    this.heapPos = new Int32Array(n);
    this.heapPos.fill(-1);
  }

  /**
   * Compute shortest-path reachability from one or more source nodes.
   * Note: returned `dist`, `visitedGen`, and `settledNodes` are reused across calls for zero-GC speed.
   */
  solve(sources: readonly SourceSeed[], options: ReachQueryOptions = {}): ReachResult {
    const scale = this.graph.costUnitScale;
    const maxTimeSec = options.maxTimeSec ?? Infinity;
    const maxCost = Number.isFinite(maxTimeSec)
      ? Math.max(0, Math.round(maxTimeSec * scale))
      : INF - 1;

    const requested = options.algorithm ?? "auto";
    const useDial =
      requested === "dial"
        ? maxCost < MAX_DIAL_BUCKETS
        : requested === "auto" && maxCost < MAX_DIAL_BUCKETS;

    const edgeCost = options.edgeCost ?? this.graph.edgeCost;

    if (useDial) {
      return this.solveDial(sources, maxCost, edgeCost, options.baselineDist, options.blockedEdges);
    }
    return this.solveHeap(sources, maxCost, edgeCost, options.baselineDist, options.blockedEdges);
  }

  /**
   * Helper to read travel time in seconds for a specific target node after `solve()`.
   * Returns Infinity if unreachable within the query horizon.
   */
  getTimeSec(node: number): number {
    if (this.visitedGen[node] !== this.currentGen) return Infinity;
    const d = this.dist[node];
    return d === INF ? Infinity : d / this.graph.costUnitScale;
  }

  /**
   * Copy out the current distance field as a standalone baseline array (for Milestone 2 delta queries).
   */
  snapshotBaseline(): Uint32Array {
    const n = this.graph.nodeCount;
    const out = new Uint32Array(n);
    const gen = this.currentGen;
    const vgen = this.visitedGen;
    const dist = this.dist;
    for (let i = 0; i < n; i++) {
      out[i] = vgen[i] === gen ? dist[i] : INF;
    }
    return out;
  }

  /**
   * Compute dense per-node travel time (seconds) and originating source index across all nodes
   * within maxTimeSec. Equal-distance ties break toward the lower index in sourceNodes.
   * Reuses Dial's queue scratch buffers without disturbing the last solve() distance field.
   */
  solveNearestSource(
    sourceNodes: readonly number[],
    options: NearestSourceOptions,
  ): NearestSourceField {
    const n = this.graph.nodeCount;
    const scale = this.graph.costUnitScale;
    const maxCost = Math.max(1, Math.round(options.maxTimeSec * scale));
    if (maxCost >= MAX_DIAL_BUCKETS) {
      throw new Error(`solveNearestSource maxTimeSec (${options.maxTimeSec}s) exceeds Dial bucket limit`);
    }

    const timeSec = new Float32Array(n);
    const sourceIdx = new Int32Array(n);
    timeSec.fill(UNREACHED_SEC);
    sourceIdx.fill(-1);

    if (sourceNodes.length === 0) {
      return { timeSec, sourceIdx };
    }

    const edgeCost = options.edgeCost ?? this.graph.edgeCost;
    const blockedEdges = options.blockedEdges;
    const { headOffsets, edgeTarget } = this.graph;
    const bucketHead = this.bucketHead;
    const prev = this.prevNode;
    const next = this.nextNode;
    const dist = new Uint32Array(n);
    dist.fill(INF);

    let queued = 0;
    let maxTouchedBucket = 0;
    for (let i = 0; i < sourceNodes.length; i++) {
      const u = sourceNodes[i];
      if (dist[u] === 0) continue;
      dist[u] = 0;
      sourceIdx[u] = i;
      const h = bucketHead[0];
      prev[u] = -1;
      next[u] = h;
      if (h !== -1) prev[h] = u;
      bucketHead[0] = u;
      queued++;
    }

    const invScale = 1 / scale;
    for (let b = 0; b <= maxCost && queued > 0; b++) {
      let u = bucketHead[b];
      if (u === -1) continue;
      bucketHead[b] = -1;
      while (u !== -1) {
        const nextU = next[u];
        queued--;
        timeSec[u] = b * invScale;
        const srcIdx = sourceIdx[u];

        const s = headOffsets[u];
        const e = headOffsets[u + 1];
        for (let ei = s; ei < e; ei++) {
          if (blockedEdges && blockedEdges[ei] !== 0) continue;
          const v = edgeTarget[ei];
          const nd = b + edgeCost[ei];
          if (nd > maxCost) continue;
          const oldD = dist[v];
          if (nd < oldD) {
            if (oldD !== INF) {
              const p = prev[v];
              const nx = next[v];
              if (p !== -1) next[p] = nx;
              else bucketHead[oldD] = nx;
              if (nx !== -1) prev[nx] = p;
              queued--;
            }
            dist[v] = nd;
            sourceIdx[v] = srcIdx;
            const h = bucketHead[nd];
            prev[v] = -1;
            next[v] = h;
            if (h !== -1) prev[h] = v;
            bucketHead[nd] = v;
            queued++;
            if (nd > maxTouchedBucket) maxTouchedBucket = nd;
          } else if (nd === oldD && srcIdx < sourceIdx[v]) {
            sourceIdx[v] = srcIdx;
          }
        }
        u = nextU;
      }
    }

    if (queued > 0) {
      bucketHead.fill(-1, 0, maxTouchedBucket + 1);
    }

    return { timeSec, sourceIdx };
  }

  private solveDial(
    sources: readonly SourceSeed[],
    maxCost: number,
    edgeCost: Uint16Array,
    baselineDist?: Uint32Array,
    blockedEdges?: Uint8Array,
  ): ReachResult {
    const t0 = performance.now();
    const gen = this.nextGeneration();
    const scale = this.graph.costUnitScale;

    const { headOffsets, edgeTarget } = this.graph;
    const dist = this.dist;
    const visitedGen = this.visitedGen;
    const settledNodes = this.settledNodes;
    const bucketHead = this.bucketHead;
    const prevNode = this.prevNode;
    const nextNode = this.nextNode;

    let minBucket = maxCost + 1;
    let maxTouchedBucket = -1;
    let queuedCount = 0;

    // Seed sources
    for (let i = 0; i < sources.length; i++) {
      const s = sources[i];
      const u = s.node;
      const initCost = s.initialCostSec ? Math.max(0, Math.round(s.initialCostSec * scale)) : 0;
      if (initCost > maxCost) continue;
      if (baselineDist && initCost >= baselineDist[u]) continue;

      if (visitedGen[u] === gen) {
        if (initCost >= dist[u]) continue;
        // Unlink from old bucket
        const oldB = dist[u];
        const p = prevNode[u];
        const nx = nextNode[u];
        if (p !== -1) nextNode[p] = nx;
        else bucketHead[oldB] = nx;
        if (nx !== -1) prevNode[nx] = p;
        queuedCount--;
      } else {
        visitedGen[u] = gen;
      }

      dist[u] = initCost;
      const head = bucketHead[initCost];
      prevNode[u] = -1;
      nextNode[u] = head;
      if (head !== -1) prevNode[head] = u;
      bucketHead[initCost] = u;
      queuedCount++;
      if (initCost < minBucket) minBucket = initCost;
      if (initCost > maxTouchedBucket) maxTouchedBucket = initCost;
    }

    let settledCount = 0;

    if (blockedEdges === undefined && baselineDist === undefined) {
      // Hot fast path (Milestone 1 & standard multi-source): zero branch overhead for optional hooks
      for (let b = minBucket; b <= maxCost && queuedCount > 0; b++) {
        let u = bucketHead[b];
        if (u === -1) continue;
        bucketHead[b] = -1;

        while (u !== -1) {
          const nextU = nextNode[u];
          queuedCount--;
          settledNodes[settledCount++] = u;

          const start = headOffsets[u];
          const end = headOffsets[u + 1];
          for (let e = start; e < end; e++) {
            const v = edgeTarget[e];
            const nd = b + edgeCost[e];
            if (nd > maxCost) continue;

            if (visitedGen[v] !== gen) {
              visitedGen[v] = gen;
              dist[v] = nd;
              const h = bucketHead[nd];
              prevNode[v] = -1;
              nextNode[v] = h;
              if (h !== -1) prevNode[h] = v;
              bucketHead[nd] = v;
              queuedCount++;
              if (nd > maxTouchedBucket) maxTouchedBucket = nd;
            } else if (nd < dist[v]) {
              // Unlink v from its old bucket (guaranteed oldB > b since edgeCost >= 1)
              const oldB = dist[v];
              const p = prevNode[v];
              const nx = nextNode[v];
              if (p !== -1) nextNode[p] = nx;
              else bucketHead[oldB] = nx;
              if (nx !== -1) prevNode[nx] = p;

              dist[v] = nd;
              const h = bucketHead[nd];
              prevNode[v] = -1;
              nextNode[v] = h;
              if (h !== -1) prevNode[h] = v;
              bucketHead[nd] = v;
            }
          }
          u = nextU;
        }
      }
    } else {
      // Delta / disruption path (Milestone 2 baseline early-stop & Milestone 3 blocked edges)
      for (let b = minBucket; b <= maxCost && queuedCount > 0; b++) {
        let u = bucketHead[b];
        if (u === -1) continue;
        bucketHead[b] = -1;

        while (u !== -1) {
          const nextU = nextNode[u];
          queuedCount--;
          settledNodes[settledCount++] = u;

          const start = headOffsets[u];
          const end = headOffsets[u + 1];
          for (let e = start; e < end; e++) {
            if (blockedEdges && blockedEdges[e] !== 0) continue;
            const v = edgeTarget[e];
            const nd = b + edgeCost[e];
            if (nd > maxCost) continue;
            if (baselineDist && nd >= baselineDist[v]) continue;

            if (visitedGen[v] !== gen) {
              visitedGen[v] = gen;
              dist[v] = nd;
              const h = bucketHead[nd];
              prevNode[v] = -1;
              nextNode[v] = h;
              if (h !== -1) prevNode[h] = v;
              bucketHead[nd] = v;
              queuedCount++;
              if (nd > maxTouchedBucket) maxTouchedBucket = nd;
            } else if (nd < dist[v]) {
              const oldB = dist[v];
              const p = prevNode[v];
              const nx = nextNode[v];
              if (p !== -1) nextNode[p] = nx;
              else bucketHead[oldB] = nx;
              if (nx !== -1) prevNode[nx] = p;

              dist[v] = nd;
              const h = bucketHead[nd];
              prevNode[v] = -1;
              nextNode[v] = h;
              if (h !== -1) prevNode[h] = v;
              bucketHead[nd] = v;
            }
          }
          u = nextU;
        }
      }
    }

    // Ensure no residual buckets remain if we exited early
    if (queuedCount > 0 && maxTouchedBucket >= 0) {
      bucketHead.fill(-1, 0, maxTouchedBucket + 1);
    }

    return {
      settledCount,
      settledNodes,
      dist,
      visitedGen,
      generation: gen,
      costUnitScale: scale,
      algorithm: "dial",
      elapsedMs: performance.now() - t0,
    };
  }

  private solveHeap(
    sources: readonly SourceSeed[],
    maxCost: number,
    edgeCost: Uint16Array,
    baselineDist?: Uint32Array,
    blockedEdges?: Uint8Array,
  ): ReachResult {
    const t0 = performance.now();
    this.ensureHeapBuffers();
    const gen = this.nextGeneration();
    const scale = this.graph.costUnitScale;

    const { headOffsets, edgeTarget } = this.graph;
    const dist = this.dist;
    const visitedGen = this.visitedGen;
    const settledNodes = this.settledNodes;
    const heapNode = this.heapNode!;
    const heapDist = this.heapDist!;
    const heapPos = this.heapPos!;

    let heapSize = 0;

    const siftUp = (idx: number, node: number, d: number) => {
      while (idx > 0) {
        const parent = (idx - 1) >>> 2; // 4-ary heap parent
        const pd = heapDist[parent];
        if (d >= pd) break;
        const pn = heapNode[parent];
        heapNode[idx] = pn;
        heapDist[idx] = pd;
        heapPos[pn] = idx;
        idx = parent;
      }
      heapNode[idx] = node;
      heapDist[idx] = d;
      heapPos[node] = idx;
    };

    const pushOrDecrease = (node: number, d: number) => {
      if (visitedGen[node] !== gen) {
        visitedGen[node] = gen;
        dist[node] = d;
        const idx = heapSize++;
        siftUp(idx, node, d);
      } else if (d < dist[node]) {
        dist[node] = d;
        const idx = heapPos[node];
        if (idx >= 0) {
          siftUp(idx, node, d);
        }
      }
    };

    for (let i = 0; i < sources.length; i++) {
      const s = sources[i];
      const initCost = s.initialCostSec ? Math.max(0, Math.round(s.initialCostSec * scale)) : 0;
      if (initCost > maxCost) continue;
      if (baselineDist && initCost >= baselineDist[s.node]) continue;
      pushOrDecrease(s.node, initCost);
    }

    let settledCount = 0;

    while (heapSize > 0) {
      const u = heapNode[0];
      const du = heapDist[0];
      heapPos[u] = -1;
      heapSize--;

      if (heapSize > 0) {
        const lastNode = heapNode[heapSize];
        const lastDist = heapDist[heapSize];
        let idx = 0;
        while (true) {
          const c0 = (idx << 2) + 1;
          if (c0 >= heapSize) break;
          let minC = c0;
          let minD = heapDist[c0];
          const cEnd = Math.min(heapSize, c0 + 4);
          for (let c = c0 + 1; c < cEnd; c++) {
            const cd = heapDist[c];
            if (cd < minD) {
              minD = cd;
              minC = c;
            }
          }
          if (lastDist <= minD) break;
          const mn = heapNode[minC];
          heapNode[idx] = mn;
          heapDist[idx] = minD;
          heapPos[mn] = idx;
          idx = minC;
        }
        heapNode[idx] = lastNode;
        heapDist[idx] = lastDist;
        heapPos[lastNode] = idx;
      }

      if (du > maxCost) break;
      settledNodes[settledCount++] = u;

      const start = headOffsets[u];
      const end = headOffsets[u + 1];
      for (let e = start; e < end; e++) {
        if (blockedEdges && blockedEdges[e] !== 0) continue;
        const v = edgeTarget[e];
        const nd = du + edgeCost[e];
        if (nd > maxCost) continue;
        if (baselineDist && nd >= baselineDist[v]) continue;
        pushOrDecrease(v, nd);
      }
    }

    // Clear heapPos for any remaining nodes if early exit
    for (let i = 0; i < heapSize; i++) {
      heapPos[heapNode[i]] = -1;
    }

    return {
      settledCount,
      settledNodes,
      dist,
      visitedGen,
      generation: gen,
      costUnitScale: scale,
      algorithm: "heap",
      elapsedMs: performance.now() - t0,
    };
  }
}
