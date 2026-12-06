---
type: object
cluster: apps
universe: live
status: stub
entity: apps/emergency/src/engine/optimizer.ts
description: Emergency Planner ("Milestone 2") facility coverage and best-site optimizer (port 5174). Not yet mapped in detail
---

# Emergency optimizer

`FacilityOptimizer`, the Emergency Planner, called "Milestone 2" or "M2" in code and scripts. Reads `denmark-car.bin`, `denmark-facilities.json` and the RPOP population vector `denmark-pop.bin`. Computes national coverage with one multi-source solve, then scores candidate sites with early-stopping delta solves (`baselineDist`).

## See

- Source: `apps/emergency/src/engine/optimizer.ts:191`
- Benchmark: `scripts/benchmark-m2.ts`
