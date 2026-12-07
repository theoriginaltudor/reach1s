---
type: object
cluster: core
universe: live
status: verified
verified: 2026-12-07 @ 11b5269
entity: packages/core/src/solver.ts
description: ReachSolver, the allocation-free multi-source Dijkstra behind every travel-time number in all three apps
---

# ReachSolver

`ReachSolver` in `@reach1s/core`: multi-source Dijkstra over an RCH1 graph, returning travel time to every node within a time limit.

## Why this shape

Queries rerun on every pin drag, so the solver allocates its typed arrays once per graph and reuses them. A generation counter (`visitedGen`) marks which entries belong to the current solve, so nothing is cleared between queries. Dial's bucket queue gives O(1) operations for limits up to 2 hours at 0.1 s resolution; longer or unbounded queries switch to a 4-ary heap. `baselineDist` lets the Emergency optimizer stop early when a candidate site can't beat existing coverage.

## Shape

- `solve(sources, {maxTimeSec, edgeCost, baselineDist, blockedEdges, algorithm})` returns `ReachResult`: `settledNodes` (sorted by cost), shared `dist` / `visitedGen` buffers, `generation`, `costUnitScale`.
- `solveNearestSource(...)` returns per-node time to, and index of, the nearest source.
- `snapshotBaseline()` copies the distance field out for delta queries.
- **Caveat:** `ReachResult.dist` and `visitedGen` are the solver's own buffers. The next `solve` on the same instance overwrites them. So an engine either keeps one solver per purpose or reads a result before its next solve, as `SchoolReachEngine.nearbySchools` does. `solveNearestSource` returns fresh arrays, so those are safe to cache.

Citations: `packages/core/src/solver.ts:15`, `packages/core/src/solver.ts:32`, `packages/core/src/solver.ts:63`, `packages/core/src/solver.ts:66`, `packages/core/src/solver.ts:120`, `packages/core/src/solver.ts:154`, `packages/core/src/solver.ts:171`

## Connected to

- **joins:** [RCH1 road graph](../formats/rch1-road-graph.md) (input), [traffic model](traffic-model.md) (supplies `edgeCost`), [active-mobility graph](active-mobility.md) (walk and bike graphs it also runs on), [isochrone contours](isochrone-contours.md) (consumes `ReachResult`).
- **owned-by:** `@reach1s/core`.

## If you change this

- **Hits:** every app worker, `LivabilityEngine`, `SchoolReachEngine`, `TransitEngine`, `FacilityOptimizer`, and `scripts/benchmark.ts` / `verify-accuracy.ts`. Changing the buffer-sharing contract breaks any engine that reads `dist` after starting another solve.
- **Does not hit:** data files or builders.

## Surfaces

| Surface | Role |
|---|---|
| all app engines and workers, benchmarks | read (call) |

## See

- Source: `packages/core/src/solver.ts`
