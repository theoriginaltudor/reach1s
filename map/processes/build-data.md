---
type: process
status: verified
verified: 2026-12-14 @ 008d9d2
description: Rebuild every file in data/ from OSM, GTFS and government sources, graph first
consumes: []
produces: [../objects/formats/rch1-road-graph.md, ../objects/formats/node-keyed-datasets.md, ../objects/formats/rgrn-green-bin.md, ../objects/formats/rtrn-transit-bin.md, ../objects/formats/area-datasets.md]
---

# build-data

Downloads the sources and compiles everything in `data/`, in dependency order. One command: `npm run data:denmark`.

## Input → Movement → Output

Input: the Geofabrik Denmark PBF (~476 MB), Rejseplanen GTFS, the CEPOS exam-results PDF, the STIL institution register, Danmarks Statistik, and live Boligsiden listings. Movement: compile the road graph, then build every dataset that snaps to it. Output: the eight files the apps load, plus `denmark-pop.bin` for Emergency.

## Why this shape

Every dataset except income and watch-list areas stores RCH1 node IDs, so the graph has to be built first and everything after it rebuilt whenever it changes. Running a single builder (`npm run data:schools`, `data:livability`, `data:transit`) is safe only while `denmark-car.bin` is unchanged.

## Steps

All commands run from the repo root. The step is the command.

1. `tools/osm2rch` builds `denmark-car.bin`, clipped to `--bbox 7.8,54.3,15.6,58.0`. `tools/build-denmark.sh:32`
2. `tools/osm2m2` builds `denmark-facilities.json` and `denmark-pop.bin`. `tools/build-denmark.sh:40`
3. `tools/osm2green` builds `denmark-green.bin`. `tools/build-denmark.sh:49`
4. `python3 tools/build-schools.py` builds `denmark-schools.json`. `tools/build-denmark.sh:54`
5. `python3 tools/build-livability.py` builds the houses, income and watch-list files. `tools/build-denmark.sh:59` With `--houses-only` (`npm run data:houses`) it rebuilds only the listings, which is safe while `denmark-car.bin` is unchanged. The Home Finder dev server runs this nightly; see [serve-and-stage-data](serve-and-stage-data.md). Once listings are switched off (`npm run data:listings:off`), this step and the nightly run leave the file empty until `npm run data:listings:on`.
6. `python3 tools/gtfs2transit.py` builds `denmark-transit.bin`. `tools/build-denmark.sh:64`
7. Check: `npm run verify:accuracy` and `npm run verify:transit`, then `npm run bench:spot` for a smoke test of Home Finder.

The C++ tools recompile automatically when their `.cpp` is newer than the binary. Downloads are skipped when the file already exists in `data/`. Delete the file to force a fresh download.

## If you change this

- **Hits:** every app, every benchmark, and staged builds (`npm run stage:*` copies these files).
- **Does not hit:** git. `data/` is gitignored, so a rebuild never shows up in a diff. Note rebuilds in your commit message.
- **Leftover:** `tools/build-schools.py:33` still checks `/tmp/ue2026.pdf` and `/tmp/ue2026.txt` before downloading, a shortcut from an earlier session.

## Surfaces

| Surface | Role |
|---|---|
| `tools/build-denmark.sh` | runs steps 1–6 |
| package.json `data:*` scripts | entry points |

## See

- Objects: [RCH1 road graph](../objects/formats/rch1-road-graph.md), [node-keyed datasets](../objects/formats/node-keyed-datasets.md)
- Source: `tools/build-denmark.sh`
