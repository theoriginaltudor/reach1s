---
type: object
cluster: core
universe: live
status: verified
verified: 2026-12-06 @ 5db924d
entity: packages/core/src/traffic.ts
description: HistoricalTrafficModel and TRAFFIC_PROFILES, which slow car edge costs by time of day around Danish metro areas
---

# Traffic model

`HistoricalTrafficModel` and `TRAFFIC_PROFILES` in `@reach1s/core`: car edge costs adjusted for the time of day, computed in the browser from the static graph. The UI shows these as "08:00 rush", "Midday", "16:30 rush", "No traffic".

## Why this shape

There is no live traffic feed. The model weights each node by Gaussian distance to the metro cores in `DENMARK_METROS` (urban core and commuter belt), with a different direction per peak: inbound in the morning, outbound in the evening. It produces a full `Uint16Array` of edge costs per profile, which is passed to `ReachSolver` as `edgeCost`.

## Shape

- Profile IDs (`TrafficProfileId`): `free-flow`, `morning-peak`, `midday`, `evening-peak`, `evening`.
- `new HistoricalTrafficModel(graph, metros = DENMARK_METROS)` then `getEdgeCosts(profileId)`.
- Passing `metros = []` gives generic rural and arterial scaling for countries other than Denmark.

Citations: `packages/core/src/traffic.ts:23`, `packages/core/src/traffic.ts:73`, `packages/core/src/traffic.ts:146`, `packages/core/src/traffic.ts:208`

## Connected to

- **joins:** [ReachSolver](reach-solver.md) through `edgeCost`; [RCH1 road graph](../formats/rch1-road-graph.md).
- **looks-like-but-is-not:** transit reliability tiers, which come from the [transit timetable](../formats/rtrn-transit-bin.md), not from this model.

## If you change this

- **Hits:** car times in all three apps, `scripts/verify-accuracy.ts` (compares against Google, OSRM and Valhalla), the traffic segmented controls and their labels in Reach, Emergency and Home Finder, and persisted `trafficProfile` values in Home Finder `localStorage` if an ID is renamed.
- **Does not hit:** walk, bike or transit times.

## Surfaces

| Surface | Role |
|---|---|
| app workers (Reach, Emergency, Home Finder) | read |
| app UIs | read `TRAFFIC_PROFILES` for labels |

## See

- Source: `packages/core/src/traffic.ts`
