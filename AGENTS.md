# reach1s

Browser-only road, transit and bike reachability for Denmark: a shared engine (`@reach1s/core`) and three Vite apps that load prebuilt binary datasets from `data/`. No server.

## Where things live

| Path | What it holds |
|---|---|
| `packages/core/` | `@reach1s/core`: RCH1 graph parser, Dijkstra solver, traffic model, walk/bike graph, isochrones |
| `apps/reach/` | Drive-time reach map (port 5173) |
| `apps/emergency/` | Hospital / fire / ambulance coverage optimizer (port 5174) |
| `apps/home-finder/` | Family home finder + schools explorer (port 5175) |
| `tools/` | C++ and Python builders that turn OSM, GTFS and government data into `data/*` |
| `scripts/` | Benchmarks, accuracy checks, and the Vite plugin that serves `data/` |
| `data/` | Built datasets. Gitignored, never committed. Rebuild with `npm run data:denmark` |
| `map/` | System map: what each noun is, how data moves, what a change hits. Start at [map/AGENTS.md](map/AGENTS.md) |

## Route by task

| If you are | Go to | Stop when |
|---|---|---|
| changing any code | [map/effects/CONTEXT.md](map/effects/CONTEXT.md), then the cards it names | `npm run build` passes |
| asking "what is X" | [map/AGENTS.md](map/AGENTS.md) | the card's `See` link lands on source |
| rebuilding data | [map/processes/build-data.md](map/processes/build-data.md) | the verify scripts pass |
| running an app | `npm run dev:<reach\|emergency\|home-finder>`; add `-- --host 0.0.0.0` to test from a phone. Home Finder's server also refreshes the house listings nightly (`HOUSES_REFRESH=0` turns it off) | the page loads with data |
| shipping an app | `npm run stage:<emergency\|home-finder>` | `apps/<app>/dist/data/` holds its files |

## Rules

- Every dataset except the source downloads stores **RCH1 node IDs**. Rebuilding `data/denmark-car.bin` means rebuilding every other `data/` output. See [the RCH1 card](map/objects/formats/rch1-road-graph.md).
- Typecheck is the test suite: `npm run build` typechecks core, all three apps and `scripts/`, then builds.
- Work on a branch, not `main`. Commit the working tree before handing off to another agent or thread; the next agent reads git and `map/`, not your chat.
- When you change something a map card describes, update that card in the same commit and set its `verified` line to the new commit. If you can't, set `status: stale`.
