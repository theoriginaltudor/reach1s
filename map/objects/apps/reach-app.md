---
type: object
cluster: apps
universe: live
status: stub
entity: apps/reach/src/worker.ts
description: Drive-time reach map for any RCH1 graph (port 5173). Not yet mapped in detail
---

# Reach app

Point-in-time drive reach map. Loads one RCH1 graph (default `denmark-car.bin`, or `?graph=` for another region), runs [ReachSolver](../core/reach-solver.md) with the [traffic model](../core/traffic-model.md), and draws [isochrone contours](../core/isochrone-contours.md).

## See

- Source: `apps/reach/src/worker.ts`, `apps/reach/src/main.ts`
