---
type: object
cluster: core
universe: live
status: verified
verified: 2026-12-07 @ 3b72c1d
entity: packages/core/src/active-mobility.ts
description: walk and bike graph derived from the car graph in the browser; powers school trips, parks and transit access legs
---

# Active-mobility graph

`buildActiveMobilityGraph` and `ActiveMobilityCache` in `@reach1s/core`: a walk and bike graph built in the browser from the car graph, with no separate data file.

## Why this shape

Shipping a second routable graph would double the download. Instead the car graph's edges are re-costed by road class: motorways (class ≤ 2) are dropped for bikes and class ≤ 4 for walking, bike speeds are 13–17 km/h by class, walking is 4.8 km/h, and distances get a 1.04 sinuosity factor. Missing reverse edges are added so one-way car streets work both ways on foot. `ActiveMobilityCache` builds it lazily, once.

## Shape

- `ActiveMobilityAssets`: `graph` (the derived RoadGraph), `bikeCost`, `walkCost`, `walkBlocked`.
- Node IDs are the same as the car graph's, so snapped datasets work unchanged.

Citations: `packages/core/src/active-mobility.ts:3`, `packages/core/src/active-mobility.ts:10`, `packages/core/src/active-mobility.ts:45`, `packages/core/src/active-mobility.ts:128`

## Connected to

- **owned-by:** `@reach1s/core`; derived from [RCH1 road graph](../formats/rch1-road-graph.md).
- **joins:** [ReachSolver](reach-solver.md); `SchoolReachEngine` (walk and bike to school); `TransitEngine` (access and egress legs).

## If you change this

- **Hits:** school travel times (the Home Finder school filter and the popup school list), park and playground walks, Transit and Bike + Train commutes, `scripts/benchmark-schools.ts`, `scripts/verify-transit.ts`.
- **Does not hit:** car times, the [green proximity file](../formats/rgrn-green-bin.md) (precomputed offline in C++ with its own rules).

## Surfaces

| Surface | Role |
|---|---|
| Home Finder worker, `SchoolReachEngine`, `TransitEngine` | read |

## See

- Source: `packages/core/src/active-mobility.ts`
