# reach1s

Zero-server, sub-second road reachability (isochrones) and emergency-access optimization — running **100% client-side in the browser**.

## Architecture (v1)

```text
OSM Denmark (.osm.pbf, 476 MB)
   │  tools/osm2rch.cpp (C++20, multi-threaded zlib, Tarjan SCC, bounded degree-2 contraction)
   ▼
data/denmark-car.bin (23.4 MB RCH1 binary CSR graph)
   │  892,865 nodes · 1,939,975 directed edges · 256×256 spatial grid index
   ▼
Browser Web Worker (src/worker/reach.worker.ts)
   ├─ format.ts   Zero-copy TypedArray views + O(1) spatial grid snapping
   ├─ solver.ts   Exact intrusive Dial's bucket queue (≤2h) + 4-ary min-heap (>2h)
   │              Multi-source & early-stopping baselineDist ready for Milestone 2
   └─ contour.ts  2D scalar-field splatting + bounded Chamfer propagation + Marching Squares
   ▼
MapLibre GL JS (src/main.ts) — live 15 / 30 / 45 / 60-min isochrones + hover drive-time probe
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

### Travel Time Verification (from Copenhagen Center)
| Destination | Computed | Typical Real-World |
| --- | ---: | ---: |
| Roskilde | 35.6 min | 25–38 min |
| Hillerød | 36.2 min | 30–45 min |
| Køge | 38.8 min | 30–44 min |
| Helsingør | 41.6 min | 35–50 min |
| Ringsted | 47.7 min | 42–58 min |
| Slagelse | 62.5 min | 55–74 min |
| Odense | 106.3 min | 92–120 min |

## Quickstart

```bash
npm install
npm run data:denmark   # downloads Geofabrik Denmark PBF (~476 MB) & compiles data/denmark-car.bin
npm run bench          # runs accuracy + latency benchmark suite
npm run dev            # opens interactive MapLibre GL JS app at http://localhost:5173
```

## Vision & Milestones

1. **Milestone 1 — Copenhagen 1-Hour Drive in < 1 Second (Zero Server)** ✅
   - Binary CSR road graph (`23.4 MB`), sub-40ms browser isochrones, live interactive map.
2. **Milestone 2 — Interactive Emergency & Healthcare Access Optimizer**
   - Multi-source reachability from all hospitals, fire stations, or AEDs in one pass.
   - Drop a candidate pin anywhere to compute population coverage gains in real time.
3. **Milestone 3 — Dynamic Disruptions & Multimodal Extensions**
   - Instant road closures (floods, fires, bridge outages via `blockedEdges`) and walk/bike profiles.

## License

MIT
