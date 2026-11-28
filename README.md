# reach1s

Zero-server, sub-second road reachability (isochrones) and emergency-access optimization — running **100% client-side in the browser**.

## Architecture (v3 — Milestones 1, 2 & 3)

```text
OSM Denmark (.osm.pbf, 476 MB)
   ├─ tools/osm2rch.cpp → data/denmark-car.bin         (23.8 MB RCH1 CSR graph: 907k nodes, 1.97M edges)
   └─ tools/osm2m2.cpp  → data/denmark-pop.bin         (3.46 MB RPOP: 3.55M residential buildings → 5.96M pop)
                        → data/denmark-facilities.json (0.20 MB: 97 hospitals, 238 fire, 49 ambulance, 2,728 AEDs)
   ▼
Browser Web Worker (src/worker/reach.worker.ts)
   ├─ format.ts       Zero-copy TypedArray views + O(1) spatial grid snapping
   ├─ traffic.ts      Historical time-of-day traffic profiles (Night / 08:00 / 12:00 / 16:30 / 20:00)
   ├─ modes.ts        Multimodal profiles: Car · Blue Lights (Siren) · Bike (~17 km/h) · Walk (5 km/h)
   ├─ disruptions.ts  Sub-ms spatial-grid edge blocking + bridge/flood presets + SLA access-loss metrics
   ├─ solver.ts       Exact intrusive Dial's bucket queue (≤2h) + 4-ary min-heap (>2h)
   ├─ contour.ts      2D scalar-field splatting + bounded Chamfer propagation + Marching Squares
   └─ optimizer.ts    Multi-source baseline + early-stopping delta evaluation + 48-hotspot national optimizer
   ▼
MapLibre GL JS (src/main.ts) — Reachability · Access Optimizer · Disaster Resilience (desktop & mobile)
```

### Binary Graph Format (`RCH1`)
- **64-byte header**: magic (`"RCH1"`), version, flags, `nodeCount`, `edgeCount`, `costUnitScale` (`10` = `0.1 s` deciseconds), bounding box, `gridCols × gridRows` (`256 × 256`).
- **Contiguous 4-byte-aligned arrays** (zero-copy `TypedArray` views):
  - `nodeLat: Float32Array[N]`, `nodeLon: Float32Array[N]` (sorted by spatial grid cell for cache locality)
  - `headOffsets: Uint32Array[N + 1]` (CSR adjacency offsets)
  - `edgeTarget: Uint32Array[M]`
  - `edgeCost: Uint16Array[M]` (deciseconds, `0.1 s` resolution)
  - `edgeClass: Uint8Array[M]` (road class + ferry flags)
  - `cellOffsets: Uint32Array[gridCols * gridRows + 1]` (O(1) spatial lookup)

## Benchmark (Apple M1 Pro, Denmark OSM Extract)

- **Build time**: `3.03 s` (`475.6 MB` PBF → `23.42 MB` `RCH1` binary; `69.8%` degree-2 node contraction)
- **Copenhagen Center (`55.6761, 12.5683`) 1-hour car drive**:
  - **Node/V8**: `5.55 ms` Dijkstra (Dial's, `166,211` nodes) + `11.79 ms` contours = **`17.34 ms` end-to-end**
  - **Browser Web Worker (Chromium)**: **`31–40 ms` round-trip** (vs. `< 1,000 ms` target / `< 200 ms` stretch)
- **Milestone 2 readiness** (same graph & solver):
  - 5-city multi-source 1-hour solve (`614,291` nodes): **`26.6 ms`**
  - New candidate pin delta evaluation (Ringsted early-stop, `106,558` improved nodes): **`8.5 ms`**

### Travel Time Verification (from Copenhagen Center `55.6761, 12.5683`)
Validated against live Google Maps (normal traffic), OSRM, and Valhalla (`npm run verify:accuracy`):

| Destination | `reach1s` | Google Maps | Δ vs GMaps | OSRM | Valhalla |
| --- | ---: | ---: | ---: | ---: | ---: |
| Roskilde | 38.6 min | 40.0 min | -3.5% | 37.5 min | 40.4 min |
| Køge | 41.7 min | 42.0 min | -0.6% | 41.1 min | 45.0 min |
| Helsingør | 44.8 min | 47.0 min | -4.7% | 43.2 min | 46.8 min |
| Ringsted | 50.9 min | 51.0 min | -0.2% | 52.4 min | 53.4 min |
| Slagelse | 66.2 min | 67.0 min | -1.2% | 69.8 min | 69.3 min |
| Odense | 111.7 min | 112.0 min | -0.3% | 118.2 min | 118.6 min |

**Google Maps MAPE (6 routes): `1.74%`**

## Milestone 2 — Emergency Access Optimizer Benchmark (`npm run bench:m2`)

| Layer | Existing Sites | SLA | Baseline Multi-Source | National Coverage | Auto-Optimizer (48 sites) | #1 Optimal Site Gain |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| **Hospitals** | 97 | ≤ 15 min | `39.2 ms` | `66.5%` | `22.0 ms` (`0.46 ms/site`) | **Sønderborg**: `+35.5k` newly covered (`0.36 ms` delta) |
| **Fire Stations** | 238 | ≤ 10 min | `36.6 ms` | `68.5%` | `11.8 ms` (`0.24 ms/site`) | **Roskilde West**: `+49.9k` newly covered (`0.27 ms` delta) |
| **Ambulance Bases** | 49 | ≤ 12 min | `36.0 ms` | `30.0%` | `36.7 ms` (`0.77 ms/site`) | **CPH North**: `+288k` newly covered (`0.98 ms` delta) |
| **Defibrillators (AEDs)** | 2,728 | ≤ 4 min | `40.0 ms` | `57.4%` | `2.9 ms` (`0.06 ms/site`) | **Taastrup/Albertslund**: `+14.9k` newly covered (`0.04 ms` delta) |

- **Rush-hour impact on Hospitals (≤ 15 min)**: drops from `66.5%` (Midday) to `62.1%` (16:30 Evening Rush) — **`+262,831` residents lose 15-minute hospital access during evening rush hour**.

## Milestone 3 — Dynamic Disruptions & Multimodal Benchmark (`npm run bench:m3`)

- **Multimodal from Copenhagen Center** (`0` extra MB downloaded):
  - **Car**: Rigshospitalet `6.7 m` · Lyngby `19.1 m` · Roskilde `38.6 m` (`7.8 ms`)
  - **Emergency (Blue Lights)**: Rigshospitalet `4.9 m` · Lyngby `14.8 m` · Roskilde `31.0 m` (`7.2 ms`)
  - **Bike (~17 km/h, motorways excluded)**: Rigshospitalet `10.5 m` · Lyngby `44.5 m` (`3.3 ms`)
  - **Walk (5 km/h)**: Rigshospitalet `34.8 m` (`0.45 ms`) · **AEDs ≤ 4-min Walk**: `16.2%` (`963k` Danes, `21.1 ms` national solve)
- **Disaster Resilience (Hospital ≤ 15 min access loss)**:
  - **Limfjord Crossings Out** (`0.66 ms` mask, `707` edges): **`26,192` lose ≤15m access** (`44.7k` delayed, avg `+23.8 m`)
  - **Køge Bugt Storm Surge** (`0.36 ms` mask, `9,371` edges): **`66,525` lose ≤15m access** (avg `+49.3 m`)
  - **Little Belt Bridges Out** (`0.60 ms` mask, `516` edges): **`7,313` lose ≤15m access** (`37.6k` delayed)
  - **CPH Harbor Bridges Out** (`1.66 ms` mask, `666` edges): **`3,057` lose ≤15m access** (`9.9k` delayed, avg `+18.5 m`)

## Quickstart

```bash
npm install
npm run data:denmark     # downloads Geofabrik Denmark PBF (~476 MB) & builds graph + M2 facilities/population
npm run bench            # Milestone 1 latency benchmark (~16 ms end-to-end)
npm run bench:m2         # Milestone 2 multi-source + 48-site national optimizer benchmark
npm run bench:m3         # Milestone 3 multimodal + disaster resilience benchmark
npm run verify:accuracy  # compares 18 Danish routes vs Google Maps, OSRM, and Valhalla
npm run dev              # opens interactive MapLibre GL JS app at http://localhost:5173
```

## Vision & Milestones

1. **Milestone 1 — Copenhagen 1-Hour Drive in < 1 Second (Zero Server)** ✅
   - Binary CSR road graph (`23.8 MB`), sub-40ms browser isochrones, Google Maps–calibrated (`1.74%` MAPE), historical traffic windows, mobile bottom sheet.
2. **Milestone 2 — Interactive Emergency & Healthcare Access Optimizer** ✅
   - Multi-source reachability from all hospitals, fire stations, ambulance bases, and AEDs (`~38 ms`).
   - Drop or drag a candidate pin for `< 3 ms` population coverage gain & live emerald gain-zone polygon.
   - One-click **Find Best New Site** evaluates 48 underserved hotspots across Denmark in `~22 ms`.
3. **Milestone 3 — Dynamic Disruptions & Multimodal Extensions** ✅
   - Instant bridge outages, storm surges, & custom click-to-block road closures (`< 2 ms` mask) with before/after ghost outlines & crimson lost-access hotspots.
   - Zero-download multimodal profiles: **Car**, **Emergency (Blue Lights)**, **Bike (~17 km/h)**, and **Walk (5 km/h)**.

## License

MIT
