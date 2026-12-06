---
type: object
cluster: formats
universe: live
status: verified
verified: 2026-12-06 @ 5db924d
entity: tools/gtfs2transit.py
description: denmark-transit.bin, a RAPTOR timetable of weekday rush-hour trips with stops snapped to RCH1 nodes
---

# Transit timetable (RTRN)

`data/denmark-transit.bin`, magic `"RTRN"`: a compact RAPTOR timetable compiled from Rejseplanen's GTFS feed. Read by `TransitEngine` for the Transit and Bike + Train commute modes.

## Why this shape

Full GTFS for Denmark is ~54 MB zipped. The commute question only needs weekday rush hours, so the builder keeps trips from 06:30–09:30 and 15:30–18:30, drops ferries and heritage lines, and stores times as `uint16` seconds since 06:00. Stops are snapped to RCH1 nodes so walk and bike legs can use the active-mobility graph.

## Shape

- Header written at `tools/gtfs2transit.py:341`: magic, version 1, epoch offset (21,600 s), then counts for stops, patterns, pattern stops, trips, stop times, transfers and stop-pattern links. Arrays follow.
- Reliability tier per route type (Metro / S-tog, bus / light rail, regional / IC) drives the "Reliable / Usually on time / Delays common" chips.

Citations: `tools/gtfs2transit.py:30`, `tools/gtfs2transit.py:34`, `tools/gtfs2transit.py:341`, `apps/home-finder/src/engine/transit.ts:17`, `apps/home-finder/src/engine/transit.ts:169`

## Connected to

- **joins:** [RCH1 road graph](rch1-road-graph.md) through stop nodes; [active-mobility graph](../core/active-mobility.md) for access and egress legs.
- **owned-by:** [build-data](../../processes/build-data.md); source `data/denmark-gtfs.zip`.

## If you change this

- **Hits:** the parser and RAPTOR loop in `apps/home-finder/src/engine/transit.ts`, `scripts/verify-transit.ts`, `scripts/benchmark-livability.ts`.
- **Does not hit:** Car commute mode, Reach, Emergency.

## Surfaces

| Surface | Role |
|---|---|
| `tools/gtfs2transit.py` | writes |
| Home Finder `TransitEngine`, `scripts/verify-transit.ts` | read |

## See

- Source: `apps/home-finder/src/engine/transit.ts`
