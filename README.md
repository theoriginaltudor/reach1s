# reach1s

Zero-server, sub-second road reachability (isochrones) and emergency-access optimization — running **100% client-side in the browser**.

## Architecture (v2 — Milestones 1 & 2)

```text
OSM Denmark (.osm.pbf, 476 MB)
   ├─ tools/osm2rch.cpp → data/denmark-car.bin        (23.8 MB RCH1 CSR graph: 907k nodes, 1.97M edges)
   └─ tools/osm2m2.cpp  → data/denmark-pop.bin        (3.46 MB RPOP: 3.55M residential buildings → 5.96M pop)
                        → data/denmark-facilities.json (0.21 MB: 97 hospitals, 238 fire, 143 ambulance bases, 2,728 AEDs)
   ▼
Browser Web Worker (src/worker/reach.worker.ts)
   ├─ format.ts     Zero-copy TypedArray views + O(1) spatial grid snapping
   ├─ traffic.ts    Historical time-of-day traffic profiles (Night / 08:00 / 12:00 / 16:30 / 20:00)
   ├─ solver.ts     Exact intrusive Dial's bucket queue (≤2h) + 4-ary min-heap (>2h)
   ├─ contour.ts    2D scalar-field splatting + bounded Chamfer propagation + Marching Squares
   ├─ optimizer.ts  Multi-source baseline + early-stopping delta evaluation + 48-hotspot national optimizer
   └─ schools.ts    Symmetric Walk (4.8 km/h) & Bike (16 km/h) graph + 1,228 official 2026 Danish schools
   ▼
MapLibre GL JS (src/main.ts) — Drive Zone (M1) + Emergency Access Optimizer (M2) + Ranked Schools (Walk/Bike)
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
| **Ambulance Bases** | 143 | ≤ 12 min | `34.6 ms` | `65.1%` | `11.7 ms` (`0.24 ms/site`) | **Stenløse / Egedal**: `+39.9k` newly covered (`0.20 ms` delta) |
| **Defibrillators (AEDs)** | 2,728 | ≤ 4 min | `40.0 ms` | `57.4%` | `2.9 ms` (`0.06 ms/site`) | **Taastrup/Albertslund**: `+14.9k` newly covered (`0.04 ms` delta) |

- **Rush-hour impact on Hospitals (≤ 15 min)**: drops from `66.5%` (Midday) to `62.1%` (16:30 Evening Rush) — **`+262,831` residents lose 15-minute hospital access during evening rush hour**.

## Official 2026 Danish Schools Finder (`npm run bench:schools`)

Combines **100% official Danish government datasets** (`1,228 / 1,228` day schools: `834` public *Folkeskoler* + `394` private *Friskoler/Privatskoler*):
- **Standardized Test Rankings**: Official 3-year 9th-grade exam GPA (*Karakter*), socioeconomic expected GPA (*Forventet karakter*), and teaching effect (*Undervisningseffekt / UE*) from **Børne- og Undervisningsministeriet / CEPOS (Oct 2026)**.
- **Exact Coordinates & Addresses**: Joined `100.0%` by official 6-digit STIL `institutionNumber` against **STIL Institutionsregisteret** (`institutionsregisteret.stil.dk`).
- **Symmetric Walk & Bike Routing**: Lazily constructs an undirected non-motorway active-mobility graph (`Walk 4.8 km/h`, `Bike 16 km/h`) directly from `denmark-car.bin` with zero extra graph download:
  - National Top 10% multi-source ≤10 min sweet-spot zones: **`1.8 ms` Walk** / **`5.9 ms` Bike**
  - Live draggable Home Pin (reachable ranked schools + street-level contour): **`0.5–0.7 ms` Walk** / **`1.8–2.4 ms` Bike**

## Quickstart

```bash
npm install
npm run data:denmark     # downloads Geofabrik Denmark PBF (~476 MB) & builds graph + M2 + 2026 schools
npm run data:schools     # rebuilds data/denmark-schools.json from official STIL + Oct 2026 exam data
npm run bench            # Milestone 1 latency benchmark (~16 ms end-to-end)
npm run bench:m2         # Milestone 2 multi-source + 48-site national optimizer benchmark
npm run bench:schools    # Official 2026 Danish Schools Walk/Bike benchmark
npm run verify:accuracy  # compares 18 Danish routes vs Google Maps, OSRM, and Valhalla
npm run dev              # opens interactive MapLibre GL JS app at http://localhost:5173
```

## Vision & Milestones

1. **Milestone 1 — Copenhagen 1-Hour Drive in < 1 Second (Zero Server)** ✅
   - Binary CSR road graph (`23.8 MB`), sub-40ms browser isochrones, live historical traffic profiles, mobile bottom sheet.
2. **Milestone 2 — Interactive Emergency & Healthcare Access Optimizer** ✅
   - Multi-source reachability from all hospitals, fire stations, ambulance bases, and AEDs in one pass (`~38 ms`).
   - Drop or drag a candidate pin anywhere for instant `< 3 ms` population coverage gain & live emerald gain-zone polygon.
   - One-click **Find Best New Site** evaluates 48 underserved hotspots across Denmark in `~22 ms`.
3. **Milestone 3 — Dynamic Disruptions & Multimodal Extensions**
   - Instant road closures (floods, fires, bridge outages via `blockedEdges`) and walk/bike profiles.

## License

MIT
