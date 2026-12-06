---
type: object
cluster: formats
universe: live
status: verified
verified: 2026-12-06 @ 5db924d
entity: tools/build-livability.py
description: income GeoJSON and watch-list areas JSON, keyed by coordinates rather than node IDs
---

# Area datasets (income, watch-list)

Two coordinate-keyed files from `tools/build-livability.py`: `data/denmark-income.geojson` (98 municipalities, Danmarks Statistik income) and `data/denmark-avoid-areas.json` (the Dec 2025 official list of parallelsamfund, udsatte and forebyggelses areas). In code, the watch-list is `AvoidArea` / `avoid`.

## Why this shape

Both describe areas, not routable points. Income is drawn as a map layer and looked up per municipality. The watch-list areas are point centroids that the scoring buffers by a user-chosen radius (1.5, 2.5 or 4 km). Neither needs the road graph.

## Shape

- Income: GeoJSON FeatureCollection, simplified polygons (Douglas-Peucker), properties include name, median disposable income, average wage.
- Watch-list: `{areas: [{n, k, cat, lat, lon}]}` with `cat` in `parallelsamfund` / `udsat` / `forebyggelse`. The list is hardcoded in the builder.

Citations: `tools/build-livability.py:1`, `tools/build-livability.py:225`, `apps/home-finder/src/engine/livability.ts:68`, `apps/home-finder/src/engine/livability.ts:92`

## Connected to

- **looks-like-but-is-not:** [node-keyed datasets](node-keyed-datasets.md), which come from the same builder but carry node IDs.
- **owned-by:** [build-data](../../processes/build-data.md).

## If you change this

- **Hits:** the safety-buffer and income parts of livability scoring, the watch-list circles and income map layers in `apps/home-finder/src/map-view.ts`, and the popup rows that show them.
- **Does not hit:** a graph rebuild leaves these files valid.

## Surfaces

| Surface | Role |
|---|---|
| `tools/build-livability.py` | writes |
| Home Finder worker and map view | read |

## See

- Source: `tools/build-livability.py`
