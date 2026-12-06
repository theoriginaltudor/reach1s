---
type: object
cluster: core
universe: live
status: verified
verified: 2026-12-06 @ 5db924d
entity: packages/core/src/contour.ts
description: buildIsochroneContours turns a solve result into GeoJSON travel-time polygons
---

# Isochrone contours

`buildIsochroneContours(graph, reach, options)` in `@reach1s/core`: turns a `ReachResult` into nested GeoJSON polygons, one per time threshold.

## Why this shape

Drawing raw settled nodes looks spotty. The function splats node times onto a grid (default 500 m cells, at most 220 per axis), fills up to 1.2 km off-road at 10 km/h with a chamfer pass, runs marching squares, then smooths with Chaikin. Largest threshold first, so smaller rings paint on top. `clipBbox` gives higher resolution for local views. About 10–25 ms per call.

## Shape

- Options: `thresholdsSec`, `maxGridDim`, `targetCellMeters`, `maxOffRoadMeters`, `offRoadSpeedKmh`, `smoothPasses`, `clipBbox`.
- Returns `IsochroneCollection`, a GeoJSON FeatureCollection of `IsochroneFeature`.

Citations: `packages/core/src/contour.ts:7`, `packages/core/src/contour.ts:24`, `packages/core/src/contour.ts:61`

## Connected to

- **joins:** [ReachSolver](reach-solver.md), whose result is the input.

## If you change this

- **Hits:** Reach app rings, Home Finder commute rings and school zones (`LivabilityEngine`, `SchoolReachEngine`), Emergency coverage layers, `scripts/benchmark.ts`.
- **Does not hit:** the Home Finder score raster, which `LivabilityEngine` paints itself.

## Surfaces

| Surface | Role |
|---|---|
| Reach worker, Emergency optimizer, Home Finder engines | read |

## See

- Source: `packages/core/src/contour.ts`
