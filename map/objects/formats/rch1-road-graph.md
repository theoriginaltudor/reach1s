---
type: object
cluster: formats
universe: live
status: verified
verified: 2026-12-06 @ 5db924d
entity: tools/osm2rch.cpp
description: denmark-car.bin, the CSR road graph every app, builder and benchmark loads; its node IDs key every other dataset
---

# RCH1 road graph

The road network as a binary CSR graph. File `data/denmark-car.bin` (~25 MB); TypeScript type `RoadGraph`; magic `"RCH1"` (`0x31484352`).

## Why this shape

The browser has to load all of Denmark and run Dijkstra in milliseconds. A 64-byte header followed by 4-byte-aligned typed arrays lets `parseRchGraph` create views over the fetched `ArrayBuffer` without copying or parsing. A 256×256 spatial grid makes snapping a click to a node O(1). Edge costs are `uint16` deciseconds (`costUnitScale = 10`), which keeps the edge arrays small.

## Shape

- Header (little-endian u32): magic, version 1, flags, nodeCount, edgeCount, costUnitScale, bbox as 4×f32 at byte 24, gridCols, gridRows at byte 40. Arrays start at byte 64.
- Arrays in order: `nodeLat` f32, `nodeLon` f32, `headOffsets` u32[n+1], `edgeTarget` u32, `edgeCost` u16, `edgeClass` u8 (low 4 bits = road class, bit 4 = ferry), `cellOffsets` u32[cells+1].
- Built with `--bbox 7.8,54.3,15.6,58.0`, which leaves out the Faroe Islands and long North Atlantic ferries.

Citations: `packages/core/src/format.ts:3`, `packages/core/src/format.ts:46`, `packages/core/src/format.ts:115`, `tools/osm2rch.cpp:31`, `tools/osm2rch.cpp:34`, `tools/osm2rch.cpp:1364`, `tools/rch.py:8`, `tools/build-denmark.sh:32`

## Connected to

- **owns:** node IDs. Everything else stores them: [node-keyed datasets](node-keyed-datasets.md), [green proximity](rgrn-green-bin.md), [transit timetable](rtrn-transit-bin.md).
- **owned-by:** [build-data](../../processes/build-data.md), step 1.
- **joins:** [ReachSolver](../core/reach-solver.md), [traffic model](../core/traffic-model.md), [active-mobility graph](../core/active-mobility.md).
- **looks-like-but-is-not:** `denmark-pop.bin` (RPOP), which is a per-node population vector for the Emergency app, not a graph.

## If you change this

- **Hits:** the three parsers (`packages/core/src/format.ts`, `tools/rch.py`, the header reads in `tools/osm2m2.cpp` and `tools/osm2green.cpp`). Re-running `osm2rch` with different OSM data or a different bbox renumbers nodes, so **every other `data/` output must be rebuilt** (`npm run data:denmark` rebuilds all of them in order).
- **Does not hit:** the map tiles (OpenFreeMap), `denmark-income.geojson` and `denmark-avoid-areas.json`, which are keyed by coordinates, not node IDs.

## Surfaces

| Surface | Role |
|---|---|
| `tools/osm2rch.cpp` | writes |
| all three app workers, every `scripts/*` benchmark, `tools/rch.py` users | read |

## See

- Source: `packages/core/src/format.ts`
