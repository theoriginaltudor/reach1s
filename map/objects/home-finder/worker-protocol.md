---
type: object
cluster: home-finder
universe: live
status: verified
verified: 2026-12-06 @ 5db924d
entity: apps/home-finder/src/worker.ts
description: The typed message contract between main.ts and the Home Finder web worker (init, schools-*, livability-*)
---

# Worker protocol

The `WorkerRequest` / `WorkerResponse` unions in `apps/home-finder/src/worker.ts`. All loading and computation runs in this worker, and the main thread only renders.

## Why this shape

The graph and engines take hundreds of MB and seconds to load, so they stay off the main thread. Every query is fire-and-forget with a `requestId`. The main thread drops replies that are no longer the latest (`latestSchoolZonesReqId`, `latestSchoolHomeReqId`, `latestInspectReqId`), and pin drags are coalesced by a `PinGate` so only one spread runs at a time. The score raster's `ArrayBuffer` is transferred, not copied.

## Shape

| Request | Response | Purpose |
|---|---|---|
| `init` (8 data URLs) | `progress`*, then `ready` or `error` | fetch and parse all datasets, build engines |
| `livability-spread` | `livability-spread` | full Home Finder result for the work pin |
| `livability-inspect` | `livability-inspect` | neighborhood snapshot for a map tap |
| `schools-zones` | `schools-zones` | school catchment polygons for the viewport |
| `schools-home` | `schools-home` | schools reachable from the home pin |

Citations: `apps/home-finder/src/worker.ts:33`, `apps/home-finder/src/worker.ts:80`, `apps/home-finder/src/worker.ts:139`, `apps/home-finder/src/worker.ts:195`, `apps/home-finder/src/worker.ts:292`, `apps/home-finder/src/worker.ts:311`, `apps/home-finder/src/pin-gate.ts:11`, `apps/home-finder/src/main.ts:678`, `apps/home-finder/src/main.ts:1072`

## Connected to

- **owns:** [LivabilityEngine](livability-engine.md), `SchoolReachEngine`, `TransitEngine` instances.
- **joins:** [serve-and-stage-data](../../processes/serve-and-stage-data.md) for the URLs it fetches.

## If you change this

- **Hits:** both sides in one change (`worker.ts` types and handlers, and `worker.onmessage` plus the `postWorker` calls in `main.ts`). A new request type also needs a stale-reply guard.
- **Does not hit:** engine internals, as long as the result types are unchanged.

## Surfaces

| Surface | Role |
|---|---|
| `apps/home-finder/src/main.ts` | sends requests, renders replies |
| `apps/home-finder/src/worker.ts` | handles requests |

## See

- Source: `apps/home-finder/src/worker.ts`
