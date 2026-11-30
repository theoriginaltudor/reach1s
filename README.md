# reach1s

Zero-server, sub-second road reachability, emergency coverage optimization, and family housing search running 100% client-side in the browser.

## Workspace layout

```text
packages/
  core/           @reach1s/core (RCH1 graph parser, Dial/heap Dijkstra, contours, traffic, walk/bike graph)
apps/
  reach/          Point-in-time drive reach map for any RCH1 country or region
  emergency/      Denmark hospital, fire, ambulance, and AED coverage optimizer
  home-finder/    Denmark family home finder and ranked schools explorer
tools/            C++ and Python data builders (osm2rch, osm2m2, osm2green, schools, livability, GTFS)
scripts/          Benchmarks, accuracy verification, and shared Vite data plugin
data/             Compiled local datasets (gitignored)
```

## Quickstart

```bash
npm install
npm run data:denmark       # downloads Geofabrik Denmark PBF (~476 MB) and builds all datasets

npm run dev:reach          # Drive Time Reach map (http://localhost:5173)
npm run dev:emergency      # Denmark Emergency Planner (http://localhost:5174)
npm run dev:home-finder    # Denmark Family Home Finder (http://localhost:5175)
```

## Building and hosting

```bash
npm run build              # typechecks @reach1s/core, all 3 apps, and scripts, then builds all 3 apps
npm run stage:emergency    # builds apps/emergency/dist with its 3 required data files in dist/data
npm run stage:home-finder  # builds apps/home-finder/dist with its 8 required data files in dist/data
```

Set `VITE_DATA_BASE_URL` at build time to load data files from an external bucket or CDN instead of `/data`.

## Using other countries in Reach

Build any Geofabrik `.osm.pbf` into an `RCH1` graph with `tools/osm2rch`:

```bash
clang++ -O3 -std=c++20 -pthread tools/osm2rch.cpp -lz -o tools/osm2rch
tools/osm2rch data/region-latest.osm.pbf data/region-car.bin
```

Open `apps/reach` with `?graph=/data/region-car.bin`. `HistoricalTrafficModel` in `@reach1s/core` accepts a custom `MetroCore[]` array (or `[]` for generic rural and arterial scaling).

## Benchmarks and verification

```bash
npm run bench              # Core 1-hour reachability latency (~16 ms end-to-end)
npm run bench:m2           # Emergency multi-source baseline and 48-site optimizer
npm run bench:schools      # Official 2026 Danish schools walk/bike reachability
npm run bench:spot         # Family home finder car, transit, and bike+train benchmarks
npm run verify:accuracy    # Driving time check vs Google Maps, OSRM, and Valhalla
npm run verify:transit     # GTFS RAPTOR transit accuracy check
```

## License

MIT
