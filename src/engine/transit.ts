// transit.ts - Official Rejseplanen GTFS Bidirectional RAPTOR Transit Engine
// Computes exact weekday door-to-door commutes averaging:
//   - Morning rush (Home -> Work arriving 08:00, 08:15, 08:30 via Reverse RAPTOR)
//   - Afternoon rush (Work -> Home departing 16:05, 16:20, 16:35 via Forward RAPTOR)
// Supports both "Walk + Transit" and "Bike + Train" (bike to/from rail/metro/letbane stations),
// and tracks historical reliability tier per journey (3=Reliable Metro/S-tog, 2=Usually on time Bus/Letbane, 1=Delays common DSB Regional/IC).

import { snapToNearestNode, type RoadGraph } from "./format.ts";
import { ReachSolver, type ReachResult, type SourceSeed } from "./solver.ts";
import type { SchoolReachEngine } from "./schools.ts";

export const RTRN_MAGIC = 0x4e525452; // "RTRN"

export type CommuteMode = "car" | "transit" | "bike_transit";
export type TransitReliabilityTier = 0 | 1 | 2 | 3; // 0=n/a, 1=Delays common, 2=Usually on time, 3=Reliable

export interface TransitGraph {
  epochOffsetSec: number; // 21600 (06:00:00)
  stopCount: number;
  patternCount: number;
  patStopCount: number;
  tripCount: number;
  stopTimeCount: number;
  xferCount: number;
  stopPatCount: number;

  stopLat: Float32Array;
  stopLon: Float32Array;
  stopRoadNode: Uint32Array;
  stopFlags: Uint8Array; // bit 0 = rail / metro / letbane station

  xferHead: Uint32Array;
  xferTarget: Uint32Array;
  xferSec: Uint16Array;

  patStopHead: Uint32Array;
  patStops: Uint32Array;
  patTripHead: Uint32Array;
  patMode: Uint8Array;
  patRel: Uint8Array; // 1=Delays common, 2=Usually on time, 3=Reliable

  tripArr: Uint16Array; // seconds since 06:00
  tripDep: Uint16Array; // seconds since 06:00

  stopPatHead: Uint32Array;
  stopPatIdx: Uint32Array;
  stopPatPos: Uint16Array;

  /** Precomputed base offset in tripArr/tripDep for each pattern p */
  patTimeBase: Uint32Array;
}

export interface TransitSpreadResult {
  reach: ReachResult;
  /** Per-road-node worst reliability tier along the winning transit journey (1..3, 0 if walk-only/unreachable) */
  nodeRelTier: Uint8Array;
  raptorMs: number;
  lastMileMs: number;
  totalMs: number;
}

function align4(v: number): number {
  return (v + 3) & ~3;
}

export function parseTransitBin(buffer: ArrayBuffer): TransitGraph {
  const view = new DataView(buffer);
  const magic = view.getUint32(0, true);
  if (magic !== RTRN_MAGIC) {
    throw new Error(`Invalid RTRN magic: 0x${magic.toString(16)}`);
  }
  const epochOffsetSec = view.getUint32(8, true);
  const S = view.getUint32(12, true);
  const P = view.getUint32(16, true);
  const PS = view.getUint32(20, true);
  const T = view.getUint32(24, true);
  const ST = view.getUint32(28, true);
  const X = view.getUint32(32, true);
  const SP = view.getUint32(36, true);

  let off = 64;
  const stopLat = new Float32Array(buffer, off, S); off = align4(off + S * 4);
  const stopLon = new Float32Array(buffer, off, S); off = align4(off + S * 4);
  const stopRoadNode = new Uint32Array(buffer, off, S); off = align4(off + S * 4);
  const stopFlags = new Uint8Array(buffer, off, S); off = align4(off + S);

  const xferHead = new Uint32Array(buffer, off, S + 1); off = align4(off + (S + 1) * 4);
  const xferTarget = new Uint32Array(buffer, off, X); off = align4(off + X * 4);
  const xferSec = new Uint16Array(buffer, off, X); off = align4(off + X * 2);

  const patStopHead = new Uint32Array(buffer, off, P + 1); off = align4(off + (P + 1) * 4);
  const patStops = new Uint32Array(buffer, off, PS); off = align4(off + PS * 4);
  const patTripHead = new Uint32Array(buffer, off, P + 1); off = align4(off + (P + 1) * 4);
  const patMode = new Uint8Array(buffer, off, P); off = align4(off + P);
  const patRel = new Uint8Array(buffer, off, P); off = align4(off + P);

  const tripArr = new Uint16Array(buffer, off, ST); off = align4(off + ST * 2);
  const tripDep = new Uint16Array(buffer, off, ST); off = align4(off + ST * 2);

  const stopPatHead = new Uint32Array(buffer, off, S + 1); off = align4(off + (S + 1) * 4);
  const stopPatIdx = new Uint32Array(buffer, off, SP); off = align4(off + SP * 4);
  const stopPatPos = new Uint16Array(buffer, off, SP);

  const patTimeBase = new Uint32Array(P + 1);
  let base = 0;
  for (let p = 0; p < P; p++) {
    patTimeBase[p] = base;
    const nStops = patStopHead[p + 1] - patStopHead[p];
    const nTrips = patTripHead[p + 1] - patTripHead[p];
    base += nStops * nTrips;
  }
  patTimeBase[P] = base;

  return {
    epochOffsetSec,
    stopCount: S,
    patternCount: P,
    patStopCount: PS,
    tripCount: T,
    stopTimeCount: ST,
    xferCount: X,
    stopPatCount: SP,
    stopLat,
    stopLon,
    stopRoadNode,
    stopFlags,
    xferHead,
    xferTarget,
    xferSec,
    patStopHead,
    patStops,
    patTripHead,
    patMode,
    patRel,
    tripArr,
    tripDep,
    stopPatHead,
    stopPatIdx,
    stopPatPos,
    patTimeBase,
  };
}

const INF_TIME = 0x3fffffff;
// 5 evenly spaced rush-hour windows across a 20-minute peak span:
// Taking the best timed departure in each 20-min rush window matches how commuters
// time leaving home/work (and how Rejseplanen / Google Maps report door-to-door time),
// while preserving real transfer waits on legs 2-3 and penalizing infrequent (>20m headway) lines.
const PM_DEP_TIMES_REL = [
  16 * 3600 + 2 * 60 - 6 * 3600,  // 16:02
  16 * 3600 + 6 * 60 - 6 * 3600,  // 16:06
  16 * 3600 + 10 * 60 - 6 * 3600, // 16:10
  16 * 3600 + 14 * 60 - 6 * 3600, // 16:14
  16 * 3600 + 18 * 60 - 6 * 3600, // 16:18
];
const AM_ARR_TIMES_REL = [
  8 * 3600 + 2 * 60 - 6 * 3600,   // 08:02
  8 * 3600 + 6 * 60 - 6 * 3600,   // 08:06
  8 * 3600 + 10 * 60 - 6 * 3600,  // 08:10
  8 * 3600 + 14 * 60 - 6 * 3600,  // 08:14
  8 * 3600 + 18 * 60 - 6 * 3600,  // 08:18
];

export class TransitEngine {
  private readonly tg: TransitGraph;
  private readonly schoolEngine: SchoolReachEngine;
  private readonly nodeCount: number;
  private readonly costUnitScale: number;

  // Reusable zero-GC RAPTOR scratch buffers
  private readonly bestTime: Int32Array;
  private readonly prevRoundTime: Int32Array;
  private readonly bestRel: Uint8Array;
  private readonly prevRoundRel: Uint8Array;
  private readonly marked: Uint8Array;
  private readonly nextMarked: Uint8Array;
  private readonly markedList: Int32Array;
  private readonly qPatPos: Int32Array;
  private readonly qPatList: Int32Array;

  // Per-direction best duration + exact winning reliability tier across rush windows
  private readonly amBestDur: Int32Array;
  private readonly amBestRel: Uint8Array;
  private readonly pmBestDur: Int32Array;
  private readonly pmBestRel: Uint8Array;
  private readonly amSecondDur: Int32Array;
  private readonly pmSecondDur: Int32Array;

  // Reusable road-node output buffers + last-query cache
  private walkSolver: ReachSolver | null = null;
  private bikeSolver: ReachSolver | null = null;
  private readonly outDist: Uint32Array;
  private readonly outVisitedGen: Uint32Array;
  private readonly outSettled: Uint32Array;
  private readonly outRelTier: Uint8Array;
  private outGen = 0;
  private lastCacheKey = "";
  private lastCacheResult: TransitSpreadResult | null = null;

  constructor(carGraph: RoadGraph, schoolEngine: SchoolReachEngine, transitGraph: TransitGraph) {
    this.tg = transitGraph;
    this.schoolEngine = schoolEngine;
    this.nodeCount = carGraph.nodeCount;
    this.costUnitScale = carGraph.costUnitScale;

    const S = transitGraph.stopCount;
    const P = transitGraph.patternCount;
    this.bestTime = new Int32Array(S);
    this.prevRoundTime = new Int32Array(S);
    this.bestRel = new Uint8Array(S);
    this.prevRoundRel = new Uint8Array(S);
    this.marked = new Uint8Array(S);
    this.nextMarked = new Uint8Array(S);
    this.markedList = new Int32Array(S);
    this.qPatPos = new Int32Array(P);
    this.qPatPos.fill(-1);
    this.qPatList = new Int32Array(P);

    this.amBestDur = new Int32Array(S);
    this.amBestRel = new Uint8Array(S);
    this.pmBestDur = new Int32Array(S);
    this.pmBestRel = new Uint8Array(S);
    this.amSecondDur = new Int32Array(S);
    this.pmSecondDur = new Int32Array(S);

    this.outDist = new Uint32Array(this.nodeCount);
    this.outVisitedGen = new Uint32Array(this.nodeCount);
    this.outSettled = new Uint32Array(this.nodeCount);
    this.outRelTier = new Uint8Array(this.nodeCount);
  }

  private ensureSolvers() {
    if (!this.walkSolver) {
      const assets = this.schoolEngine.getActiveMobilityAssets();
      this.walkSolver = new ReachSolver(assets.graph);
      this.bikeSolver = new ReachSolver(assets.graph);
    }
  }

  /**
   * Forward RAPTOR (PM Work -> Home): depart Work at `depTimeRel` (seconds since 06:00).
   */
  private runForwardRaptor(
    accessStops: readonly number[],
    accessWalkSec: readonly number[],
    depTimeRel: number,
    maxDurSec: number,
    bestDur: Int32Array,
    secondDur: Int32Array,
    bestRelOut: Uint8Array,
  ): void {
    const {
      stopCount: S,
      xferHead,
      xferTarget,
      xferSec,
      patStopHead,
      patStops,
      patTripHead,
      patRel,
      tripArr,
      tripDep,
      stopPatHead,
      stopPatIdx,
      stopPatPos,
      patTimeBase,
    } = this.tg;

    const best = this.bestTime;
    const prev = this.prevRoundTime;
    const rel = this.bestRel;
    const prevRel = this.prevRoundRel;
    const marked = this.marked;
    const nextMarked = this.nextMarked;
    const mList = this.markedList;
    const qPos = this.qPatPos;
    const qList = this.qPatList;

    const maxArrRel = depTimeRel + maxDurSec;
    best.fill(INF_TIME);
    rel.fill(0);
    marked.fill(0);

    let mCount = 0;
    for (let i = 0; i < accessStops.length; i++) {
      const s = accessStops[i];
      const arr = depTimeRel + accessWalkSec[i];
      if (arr < best[s] && arr <= maxArrRel) {
        best[s] = arr;
        rel[s] = 3; // Walk access starts fully reliable
        if (!marked[s]) {
          marked[s] = 1;
          mList[mCount++] = s;
        }
      }
    }

    // Up to 3 transit legs (2 transfers)
    for (let round = 0; round < 3 && mCount > 0; round++) {
      prev.set(best);
      prevRel.set(rel);

      // Collect reachable patterns and earliest marked stop position on each pattern
      let qCount = 0;
      for (let i = 0; i < mCount; i++) {
        const s = mList[i];
        const spStart = stopPatHead[s];
        const spEnd = stopPatHead[s + 1];
        for (let k = spStart; k < spEnd; k++) {
          const p = stopPatIdx[k];
          const pos = stopPatPos[k];
          if (qPos[p] === -1) {
            qPos[p] = pos;
            qList[qCount++] = p;
          } else if (pos < qPos[p]) {
            qPos[p] = pos;
          }
        }
      }

      nextMarked.fill(0);
      let nextMCount = 0;

      // Scan each queued pattern once
      for (let qi = 0; qi < qCount; qi++) {
        const p = qList[qi];
        const startPos = qPos[p];
        qPos[p] = -1;

        const pStopStart = patStopHead[p];
        const nStops = patStopHead[p + 1] - pStopStart;
        const nTrips = patTripHead[p + 1] - patTripHead[p];
        if (nTrips === 0) continue;

        const base = patTimeBase[p];
        const pRelTier = patRel[p];

        let curTrip = -1;
        let curRel = 3;

        for (let pos = startPos; pos < nStops; pos++) {
          const stop = patStops[pStopStart + pos];

          // Alight from current trip if it improves best arrival
          if (curTrip !== -1) {
            const arr = tripArr[base + curTrip * nStops + pos];
            if (arr < best[stop] && arr <= maxArrRel) {
              best[stop] = arr;
              rel[stop] = curRel;
              if (!nextMarked[stop]) {
                nextMarked[stop] = 1;
                mList[nextMCount++] = stop;
              }
            }
          }

          // Check if we can board an earlier trip at this stop
          const prevArr = prev[stop];
          if (prevArr < INF_TIME) {
            const needDep = prevArr + (round === 0 ? 30 : 120); // 30s boarding on first leg, 2m realistic platform transfer on later legs
            // Binary search earliest trip departing >= needDep at pos (strictly < curTrip if already boarded)
            let lo = 0;
            let hi = curTrip === -1 ? nTrips - 1 : curTrip - 1;
            let found = -1;
            while (lo <= hi) {
              const mid = (lo + hi) >>> 1;
              const d = tripDep[base + mid * nStops + pos];
              if (d >= needDep) {
                found = mid;
                hi = mid - 1;
              } else {
                lo = mid + 1;
              }
            }
            if (found !== -1) {
              const foundDep = tripDep[base + found * nStops + pos];
              if (foundDep <= maxArrRel) {
                curTrip = found;
                const incomingRel = prevRel[stop] || 3;
                curRel = incomingRel < pRelTier ? incomingRel : pRelTier;
              }
            }
          }
        }
      }

      // Relax footpaths / transfers from newly improved stops
      const preXferCount = nextMCount;
      for (let i = 0; i < preXferCount; i++) {
        const s = mList[i];
        const tS = best[s];
        const rS = rel[s];
        const xs = xferHead[s];
        const xe = xferHead[s + 1];
        for (let x = xs; x < xe; x++) {
          const nb = xferTarget[x];
          const na = tS + xferSec[x];
          if (na < best[nb] && na <= maxArrRel) {
            best[nb] = na;
            rel[nb] = rS;
            if (!nextMarked[nb]) {
              nextMarked[nb] = 1;
              mList[nextMCount++] = nb;
            }
          }
        }
      }

      mCount = nextMCount;
    }

    for (let s = 0; s < S; s++) {
      const a = best[s];
      if (a <= maxArrRel) {
        const dur = a - depTimeRel;
        const r = rel[s] || 2;
        if (dur < bestDur[s]) {
          secondDur[s] = bestDur[s];
          // Keep higher reliability tier if a reliable option (e.g. Metro/S-tog) was within 2.5 min
          if (bestRelOut[s] > r && bestDur[s] <= dur + 150) {
            // keep existing higher reliability tier
          } else {
            bestRelOut[s] = r;
          }
          bestDur[s] = dur;
        } else {
          if (dur < secondDur[s]) {
            secondDur[s] = dur;
          }
          // If this window found a higher reliability option within 2.5 min of the fastest, prefer it!
          if (r > bestRelOut[s] && dur <= bestDur[s] + 150) {
            bestRelOut[s] = r;
          }
        }
      }
    }
  }

  /**
   * Reverse RAPTOR (AM Home -> Work): arrive at Work by `arrTimeRel` (seconds since 06:00).
   * Walks trips backward in time to find the latest departure from every stop across Denmark.
   */
  private runReverseRaptor(
    egressStops: readonly number[],
    egressWalkSec: readonly number[],
    arrTimeRel: number,
    maxDurSec: number,
    bestDur: Int32Array,
    secondDur: Int32Array,
    bestRelOut: Uint8Array,
  ): void {
    const {
      stopCount: S,
      xferHead,
      xferTarget,
      xferSec,
      patStopHead,
      patStops,
      patTripHead,
      patRel,
      tripArr,
      tripDep,
      stopPatHead,
      stopPatIdx,
      stopPatPos,
      patTimeBase,
    } = this.tg;

    const latest = this.bestTime; // latest departure time from stop to reach Work by arrTimeRel
    const prev = this.prevRoundTime;
    const rel = this.bestRel;
    const prevRel = this.prevRoundRel;
    const marked = this.marked;
    const nextMarked = this.nextMarked;
    const mList = this.markedList;
    const qPos = this.qPatPos;
    const qList = this.qPatList;

    const minDepRel = Math.max(0, arrTimeRel - maxDurSec);
    latest.fill(-1);
    rel.fill(0);
    marked.fill(0);

    let mCount = 0;
    for (let i = 0; i < egressStops.length; i++) {
      const s = egressStops[i];
      const dep = arrTimeRel - egressWalkSec[i];
      if (dep > latest[s] && dep >= minDepRel) {
        latest[s] = dep;
        rel[s] = 3;
        if (!marked[s]) {
          marked[s] = 1;
          mList[mCount++] = s;
        }
      }
    }

    for (let round = 0; round < 3 && mCount > 0; round++) {
      prev.set(latest);
      prevRel.set(rel);

      // Collect reachable patterns and LATEST marked stop position on each pattern
      let qCount = 0;
      for (let i = 0; i < mCount; i++) {
        const s = mList[i];
        const spStart = stopPatHead[s];
        const spEnd = stopPatHead[s + 1];
        for (let k = spStart; k < spEnd; k++) {
          const p = stopPatIdx[k];
          const pos = stopPatPos[k];
          if (qPos[p] === -1) {
            qPos[p] = pos;
            qList[qCount++] = p;
          } else if (pos > qPos[p]) {
            qPos[p] = pos;
          }
        }
      }

      nextMarked.fill(0);
      let nextMCount = 0;

      for (let qi = 0; qi < qCount; qi++) {
        const p = qList[qi];
        const endPos = qPos[p];
        qPos[p] = -1;

        const pStopStart = patStopHead[p];
        const nStops = patStopHead[p + 1] - pStopStart;
        const nTrips = patTripHead[p + 1] - patTripHead[p];
        if (nTrips === 0) continue;

        const base = patTimeBase[p];
        const pRelTier = patRel[p];

        let curTrip = -1;
        let curRel = 3;

        for (let pos = endPos; pos >= 0; pos--) {
          const stop = patStops[pStopStart + pos];

          // Board earlier stop on curTrip (walking backward -> improves latest departure!)
          if (curTrip !== -1) {
            const dep = tripDep[base + curTrip * nStops + pos] - 30;
            if (dep > latest[stop] && dep >= minDepRel) {
              latest[stop] = dep;
              rel[stop] = curRel;
              if (!nextMarked[stop]) {
                nextMarked[stop] = 1;
                mList[nextMCount++] = stop;
              }
            }
          }

          // Check if we can alight from a LATER trip at this stop (arr <= prev[stop] - transferMargin)
          const prevLatest = prev[stop] - (round === 0 ? 0 : 90);
          if (prevLatest >= minDepRel) {
            let lo = curTrip === -1 ? 0 : curTrip + 1;
            let hi = nTrips - 1;
            let found = -1;
            while (lo <= hi) {
              const mid = (lo + hi) >>> 1;
              const a = tripArr[base + mid * nStops + pos];
              if (a <= prevLatest) {
                found = mid;
                lo = mid + 1;
              } else {
                hi = mid - 1;
              }
            }
            if (found !== -1) {
              const foundArr = tripArr[base + found * nStops + pos];
              if (foundArr >= minDepRel) {
                curTrip = found;
                const incomingRel = prevRel[stop] || 3;
                curRel = incomingRel < pRelTier ? incomingRel : pRelTier;
              }
            }
          }
        }
      }

      // Relax reverse transfers
      const preXferCount = nextMCount;
      for (let i = 0; i < preXferCount; i++) {
        const s = mList[i];
        const tS = latest[s];
        const rS = rel[s];
        const xs = xferHead[s];
        const xe = xferHead[s + 1];
        for (let x = xs; x < xe; x++) {
          const nb = xferTarget[x];
          const nd = tS - xferSec[x];
          if (nd > latest[nb] && nd >= minDepRel) {
            latest[nb] = nd;
            rel[nb] = rS;
            if (!nextMarked[nb]) {
              nextMarked[nb] = 1;
              mList[nextMCount++] = nb;
            }
          }
        }
      }

      mCount = nextMCount;
    }

    for (let s = 0; s < S; s++) {
      const l = latest[s];
      if (l >= minDepRel) {
        const dur = arrTimeRel - l;
        const r = rel[s] || 2;
        if (dur < bestDur[s]) {
          secondDur[s] = bestDur[s];
          if (bestRelOut[s] > r && bestDur[s] <= dur + 150) {
            // keep existing higher reliability tier
          } else {
            bestRelOut[s] = r;
          }
          bestDur[s] = dur;
        } else {
          if (dur < secondDur[s]) {
            secondDur[s] = dur;
          }
          if (r > bestRelOut[s] && dur <= bestDur[s] + 150) {
            bestRelOut[s] = r;
          }
        }
      }
    }
  }

  /**
   * Compute full-Denmark weekday AM+PM averaged door-to-door transit reachability from a Work Pin.
   * Returns a ReachResult-compatible distance field + per-node reliability tier!
   */
  solveCommuteSpread(
    workLat: number,
    workLon: number,
    maxTimeSec: number,
    mode: "transit" | "bike_transit",
  ): TransitSpreadResult | null {
    const cacheKey = `${workLat.toFixed(4)}:${workLon.toFixed(4)}:${maxTimeSec}:${mode}`;
    if (cacheKey === this.lastCacheKey && this.lastCacheResult) {
      return this.lastCacheResult;
    }

    const t0 = performance.now();
    this.ensureSolvers();
    const assets = this.schoolEngine.getActiveMobilityAssets();
    const snap = snapToNearestNode(assets.graph, workLat, workLon, 3000);
    if (!snap) return null;

    // 1. Walk from Work Pin to all nearby transit stops (max 15 min street walk, < 0.3 ms!)
    const walkAccessCap = Math.min(maxTimeSec, 900);
    this.walkSolver!.solve([{ node: snap.node }], {
      maxTimeSec: walkAccessCap,
      edgeCost: assets.walkCost,
      blockedEdges: assets.walkBlocked,
    });

    const { stopCount: S, stopRoadNode, stopFlags } = this.tg;
    const accessStops: number[] = [];
    const accessWalkSec: number[] = [];
    for (let s = 0; s < S; s++) {
      const t = this.walkSolver!.getTimeSec(stopRoadNode[s]);
      if (t <= walkAccessCap) {
        accessStops.push(s);
        accessWalkSec.push(Math.round(t));
      }
    }

    // 2. Run 5 PM (Work->Home) + 5 AM (Home->Work) exact RAPTOR timetable passes
    const tRaptor0 = performance.now();
    this.amBestDur.fill(INF_TIME);
    this.amSecondDur.fill(INF_TIME);
    this.amBestRel.fill(0);
    this.pmBestDur.fill(INF_TIME);
    this.pmSecondDur.fill(INF_TIME);
    this.pmBestRel.fill(0);

    if (accessStops.length > 0) {
      for (let i = 0; i < PM_DEP_TIMES_REL.length; i++) {
        this.runForwardRaptor(
          accessStops,
          accessWalkSec,
          PM_DEP_TIMES_REL[i],
          maxTimeSec,
          this.pmBestDur,
          this.pmSecondDur,
          this.pmBestRel,
        );
      }
      for (let i = 0; i < AM_ARR_TIMES_REL.length; i++) {
        this.runReverseRaptor(
          accessStops,
          accessWalkSec,
          AM_ARR_TIMES_REL[i],
          maxTimeSec,
          this.amBestDur,
          this.amSecondDur,
          this.amBestRel,
        );
      }
    }
    const raptorMs = performance.now() - tRaptor0;

    // 3. Combine AM + PM timed-departure rush durations per stop & run last-mile Walk (or Bike+Rail)
    const tLast0 = performance.now();
    const walkSeeds: SourceSeed[] = [{ node: snap.node, initialCostSec: 0 }];
    const bikeSeeds: SourceSeed[] = [];
    const stopNodeRel = new Map<number, number>(); // roadNode -> relTier for reached stops
    stopNodeRel.set(snap.node, 3); // Direct walk around Work is always Reliable

    for (let s = 0; s < S; s++) {
      const pm1 = this.pmBestDur[s];
      const pm2 = this.pmSecondDur[s];
      const am1 = this.amBestDur[s];
      const am2 = this.amSecondDur[s];

      // 80% best timed departure + 20% next-best departure gently accounts for boarding buffer & frequency
      const pmSec = pm1 < INF_TIME ? (pm2 < INF_TIME ? Math.round(0.8 * pm1 + 0.2 * pm2) : pm1 + 120) : INF_TIME;
      const amSec = am1 < INF_TIME ? (am2 < INF_TIME ? Math.round(0.8 * am1 + 0.2 * am2) : am1 + 120) : INF_TIME;

      let avgSec = INF_TIME;
      let rTier = 2;
      if (pmSec < INF_TIME && amSec < INF_TIME) {
        avgSec = Math.round(0.5 * (pmSec + amSec));
        const rA = this.amBestRel[s] || 2;
        const rP = this.pmBestRel[s] || 2;
        rTier = rA < rP ? rA : rP;
      } else if (pmSec < INF_TIME) {
        avgSec = pmSec;
        rTier = this.pmBestRel[s] || 2;
      } else if (amSec < INF_TIME) {
        avgSec = amSec;
        rTier = this.amBestRel[s] || 2;
      }
      if (avgSec >= maxTimeSec) continue;

      const rn = stopRoadNode[s];
      const existingRel = stopNodeRel.get(rn);
      if (existingRel === undefined || rTier > existingRel) {
        stopNodeRel.set(rn, rTier);
      }

      walkSeeds.push({ node: rn, initialCostSec: avgSec });
      if (mode === "bike_transit" && (stopFlags[s] & 1) !== 0) {
        // Bike from home to rail/metro/letbane station (+ 2 min bike parking/locking time)
        const withLock = avgSec + 120;
        if (withLock < maxTimeSec) {
          bikeSeeds.push({ node: rn, initialCostSec: withLock });
        }
      }
    }

    // Last-mile Walk from all reached transit stops (plus direct walk from Work!)
    const walkReach = this.walkSolver!.solve(walkSeeds, {
      maxTimeSec,
      edgeCost: assets.walkCost,
      blockedEdges: assets.walkBlocked,
    });

    // Optional Bike last-mile from all reached Rail / Metro / Letbane stations
    const bikeReach =
      mode === "bike_transit" && bikeSeeds.length > 0
        ? this.bikeSolver!.solve(bikeSeeds, {
            maxTimeSec,
            edgeCost: assets.bikeCost,
          })
        : null;

    // Merge walkReach (+ bikeReach) into a clean ReachResult + per-node reliability tier
    this.outGen = (this.outGen + 1) >>> 0;
    if (this.outGen === 0) {
      this.outVisitedGen.fill(0);
      this.outGen = 1;
    }
    const gen = this.outGen;
    const outDist = this.outDist;
    const outVis = this.outVisitedGen;
    const outSettled = this.outSettled;
    const outRel = this.outRelTier;
    let settledCount = 0;

    for (let i = 0; i < walkReach.settledCount; i++) {
      const u = walkReach.settledNodes[i];
      outVis[u] = gen;
      outDist[u] = walkReach.dist[u];
      outSettled[settledCount++] = u;
      outRel[u] = stopNodeRel.get(u) ?? 0;
    }

    if (bikeReach) {
      for (let i = 0; i < bikeReach.settledCount; i++) {
        const u = bikeReach.settledNodes[i];
        const bd = bikeReach.dist[u];
        if (outVis[u] !== gen) {
          outVis[u] = gen;
          outDist[u] = bd;
          outSettled[settledCount++] = u;
          outRel[u] = stopNodeRel.get(u) ?? 0;
        } else if (bd < outDist[u]) {
          outDist[u] = bd;
          const sr = stopNodeRel.get(u);
          if (sr !== undefined) outRel[u] = sr;
        }
      }
    }

    // Propagate stop reliability tiers along settled edges (in non-decreasing dist order!)
    if (bikeReach) {
      const sub = outSettled.subarray(0, settledCount);
      sub.sort((a, b) => outDist[a] - outDist[b]);
    }
    const { headOffsets, edgeTarget } = assets.graph;
    for (let pass = 0; pass < 6; pass++) {
      for (let i = 0; i < settledCount; i++) {
        const u = outSettled[i];
        const r = outRel[u];
        if (r === 0) continue;
        const du = outDist[u];
        const s = headOffsets[u];
        const e = headOffsets[u + 1];
        for (let ei = s; ei < e; ei++) {
          const v = edgeTarget[ei];
          if (outVis[v] === gen && outRel[v] === 0 && outDist[v] >= du) {
            outRel[v] = r;
          }
        }
      }
    }
    for (let i = 0; i < settledCount; i++) {
      const u = outSettled[i];
      if (outRel[u] === 0) outRel[u] = 2; // Fallback neutral "Usually on time"
    }

    const lastMileMs = performance.now() - tLast0;
    const totalMs = performance.now() - t0;

    const result: TransitSpreadResult = {
      reach: {
        settledCount,
        settledNodes: outSettled,
        dist: outDist,
        visitedGen: outVis,
        generation: gen,
        costUnitScale: this.costUnitScale,
        algorithm: "dial",
        elapsedMs: totalMs,
      },
      nodeRelTier: outRel,
      raptorMs,
      lastMileMs,
      totalMs,
    };
    this.lastCacheKey = cacheKey;
    this.lastCacheResult = result;
    return result;
  }
}
