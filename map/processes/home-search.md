---
type: process
status: verified
verified: 2026-12-07 @ 11b5269
description: From a pin drag or filter change to a repainted map and home list
consumes: [../objects/home-finder/livability-engine.md, ../objects/home-finder/worker-protocol.md]
produces: [../objects/home-finder/ui-shell.md]
---

# home-search

What happens between the user moving the work pin (or changing a filter) and the map and list updating.

## Input → Movement → Output

Input: the current `spotQuery` and the pin position. Movement: main thread → `livability-spread` request → `LivabilityEngine.computePerfectSpotSpread` in the worker → reply with raster, rings and homes. Output: score raster, commute rings, home dots, the home list, and the count copy in the top bar, sheet and list header.

## Why this shape

Pin drags fire continuously. The `PinGate` allows one request in flight and keeps only the latest queued position, so the worker never builds up a backlog. The raster's buffer is transferred to avoid a copy.

## Steps

1. A control or drag calls `requestSpotSpread` (or `setWorkLocation` for place changes). `apps/home-finder/src/main.ts:742`, `apps/home-finder/src/main.ts:712`
2. `spotGate` posts `livability-spread` with `savedIds`. `apps/home-finder/src/main.ts:567`
3. The worker passes the car edge costs for the chosen traffic profile to the engine. The engine routes transit and bike + train itself through `TransitEngine`. `apps/home-finder/src/worker.ts:245`, `apps/home-finder/src/engine/livability.ts:636`
4. `worker.onmessage` paints the raster, rings and dots, then calls the list render with counts and `relaxedNote`. `apps/home-finder/src/main.ts:894`
5. `describeResults` chooses the count copy and `renderHomeList` draws the rows. `apps/home-finder/src/ui/home-list.ts:45`, `apps/home-finder/src/ui/home-list.ts:207`
6. `spotGate.finish` sends any queued pin position.

## If you change this

- **Hits:** count copy if `dreamHouseCount` semantics change ([LivabilityEngine](../objects/home-finder/livability-engine.md)); the stale-reply guard if you add request types.
- **Does not hit:** the popup school list, which has its own `nearby-schools` request.

## Surfaces

| Surface | Role |
|---|---|
| work input, pin drag, every filter control | trigger |
| map + list + sheet summary | output |

## See

- Objects: [worker protocol](../objects/home-finder/worker-protocol.md), [UI shell](../objects/home-finder/ui-shell.md)
- Source: `apps/home-finder/src/main.ts`
