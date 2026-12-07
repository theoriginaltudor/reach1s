---
type: object
cluster: formats
universe: live
status: verified
verified: 2026-12-07 @ 11b5269
entity: tools/osm2green.cpp
description: denmark-green.bin, per-node walking distance to the nearest playground and park
---

# Green proximity (RGRN)

`data/denmark-green.bin`, magic `"RGRN"`: for every RCH1 node, walking distance to the nearest playground and to the nearest park or green area.

## Why this shape

Scoring needs "minutes to a park" for 15k houses and for every cell of the score raster. Precomputing one byte per node per category (distance in 10 m steps, capped at 2,550 m) turns that into an array lookup.

## Shape

- Header u32×4: magic, version 1, nodeCount, playground count; then `uint8[N]` playground distance ÷ 10 m, then `uint8[N]` park distance ÷ 10 m.
- `nodeCount` must equal the RCH1 graph's; `parseGreenBin` checks this.

Citations: `tools/osm2green.cpp:3`, `tools/osm2green.cpp:452`, `apps/home-finder/src/engine/livability.ts:44`, `apps/home-finder/src/engine/livability.ts:53`

## Connected to

- **joins:** [RCH1 road graph](rch1-road-graph.md), indexed by node.
- **owned-by:** [build-data](../../processes/build-data.md).

## If you change this

- **Hits:** `parseGreenBin` and the green score in `LivabilityEngine`, plus the playground and park chips on home cards and popups.
- **Does not hit:** the popup school list or Emergency.

## Surfaces

| Surface | Role |
|---|---|
| `tools/osm2green.cpp` | writes |
| Home Finder worker (`LivabilityEngine`), `scripts/benchmark-livability.ts` | read |

## See

- Source: `tools/osm2green.cpp`
