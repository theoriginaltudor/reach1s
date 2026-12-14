---
type: object
cluster: formats
universe: live
status: verified
verified: 2026-12-07 @ 11b5269
entity: tools/build-livability.py
description: facilities, schools and houses JSON. Points with lat/lon plus a pre-snapped RCH1 node id `u`
---

# Node-keyed point datasets

Three JSON files of points, each carrying a pre-snapped RCH1 node ID so the browser never has to snap thousands of points on load.

## Why this shape

Snapping 15k houses and 1.2k schools in the worker at startup would add seconds. The builders do it once, offline (`tools/rch.py` `RchSnapper` for the Python builders, C++ in `osm2m2`), and write the node into field `u`. Short one-letter keys keep the files small enough to fetch on a phone.

## Shape

| File | Builder | Top-level keys | Record type |
|---|---|---|---|
| `data/denmark-facilities.json` | `tools/osm2m2.cpp` | `hospitals`, `fire_stations`, `ambulances`, `aeds` | `{n, lat, lon, u, e?}` (`HospitalPoint`; `e: 1` = has an ER) |
| `data/denmark-schools.json` | `tools/build-schools.py` | `source`, `totalDaySchools`, `steinerCount`, `schools` (1,242) | `SchoolRecord`: STIL id, name `n`, public/private `t`, Steiner `st`, GPA `g`, expected `e`, value-add `ue`, ranks, `u` |
| `data/denmark-houses.json` | `tools/build-livability.py` | `source`, `totalCount`, `houses` (15,912) | `HouseRecord`: Boligsiden slug `id`, price `p`, `m2`, rooms `r`, type `t` (0 house, 1 townhouse, 2 apartment), address `a`, municipality `k`, `u` |

Citations: `apps/home-finder/src/engine/livability.ts:36`, `apps/home-finder/src/engine/livability.ts:108`, `apps/home-finder/src/engine/schools.ts:17`, `tools/rch.py:8`, `tools/build-livability.py:1`, `tools/build-schools.py:1`

## Connected to

- **owned-by:** [build-data](../../processes/build-data.md).
- **joins:** [RCH1 road graph](rch1-road-graph.md) through `u`.
- **looks-like-but-is-not:** `denmark-avoid-areas.json` and `denmark-income.geojson` (also written by `build-livability.py`). Those have coordinates only, no `u`, and survive a graph rebuild.

## If you change this

- **Hits:** the matching TypeScript interface (`HouseRecord`, `SchoolRecord`, `HospitalPoint`), the Home Finder worker that fetches them, and `scripts/benchmark-livability.ts` / `benchmark-schools.ts` / `benchmark-m2.ts`. The Emergency app reads `denmark-facilities.json` too.
- **Does not hit:** the RCH1 format itself.
- **Can be switched off:** `npm run data:listings:off` replaces the houses file with `{disabled: true, houses: []}`. Every refresh then leaves it alone until `npm run data:listings:on` fetches listings again. Home Finder treats a missing, empty or disabled file the same: it scores the map without listings and hides everything built on them. This is the switch for pulling Boligsiden data off a live site. Set `REACH1S_CONTACT` to add a contact to the Boligsiden User-Agent (`reach1s-home-finder/1.0 (+contact)`).
- **Goes stale on its own:** the houses file is a snapshot of Boligsiden listings. While a Home Finder dev or preview server runs, `scripts/vite-houses-refresh.ts` refreshes it at startup if it's over 20 h old, then nightly at 03:00. By hand: `npm run data:houses`. The refresh keeps the old file if the new fetch returns under 60% as many homes, fewer than 1,000, or if more than 10% of Boligsiden pages fail. JSON is served with `Cache-Control: no-cache`, so a page reload gets the new listings; a page that is already open keeps its listings until then.

## Surfaces

| Surface | Role |
|---|---|
| `tools/osm2m2.cpp`, `tools/build-schools.py`, `tools/build-livability.py` | write |
| `apps/home-finder/src/worker.ts`, `apps/emergency/src/worker.ts`, `scripts/*` | read |

## See

- Source: `apps/home-finder/src/engine/livability.ts`
