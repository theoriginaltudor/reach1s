---
type: process
status: verified
verified: 2026-12-14 @ 008d9d2
description: How data/ reaches the browser, served at /data in dev and copied into dist/data when staging
consumes: [../objects/formats/rch1-road-graph.md, ../objects/formats/node-keyed-datasets.md]
produces: []
---

# serve-and-stage-data

Gets `data/*` to the browser without committing it or putting it in `public/`.

## Input → Movement → Output

Input: the shared `data/` folder and each app's `dataFiles` list in its `vite.config.ts`. Movement: the `reachDataPlugin` Vite plugin serves `data/` at `/data` in dev and preview, and copies only the listed files into `dist/data/` when `COPY_DATA=1`. Output: a self-contained `apps/<app>/dist` for hosting.

## Why this shape

Three apps share ~600 MB of `data/`, but each needs only a subset. Listing the files per app keeps a staged build small, and `VITE_DATA_BASE_URL` lets a host serve them from a CDN instead.

## Steps

1. Dev and preview: middleware on `/data`. It stats an open descriptor so length and bytes match even mid-swap. JSON is sent `no-cache`, binaries `max-age=3600`. `scripts/vite-data-plugin.ts:36`
2. Stage: `npm run stage:<app>` sets `COPY_DATA=1`, and `closeBundle` copies each listed file. `scripts/vite-data-plugin.ts:42`
3. Home Finder only: `housesRefreshPlugin` re-runs `tools/build-livability.py --houses-only` at server start (if the listings are over 20 h old) and every night at 03:00. It checks the wall clock every 5 minutes, so a sleeping laptop catches up on wake, and it kills a running refresh when the server closes. The file is swapped atomically, so `/data` never serves half a file. Turn it off with `HOUSES_REFRESH=0`. If listings are switched off (`npm run data:listings:off`), the refresh runs but leaves the empty file in place. `scripts/vite-houses-refresh.ts:27`
4. The app builds URLs from `import.meta.env.VITE_DATA_BASE_URL ?? "/data"` (for example `apps/home-finder/src/main.ts`).

## If you change this

- **Hits:** adding a new dataset to an app means adding it to that app's `vite.config.ts` `dataFiles`, or the staged build will 404 on it.
- **Does not hit:** `npm run build` (without `COPY_DATA`), which doesn't copy data.

## Surfaces

| Surface | Role |
|---|---|
| `apps/*/vite.config.ts` | lists files |
| `scripts/vite-data-plugin.ts` | serves and copies |
| `scripts/vite-houses-refresh.ts` | refreshes the Boligsiden listings on a schedule |

## See

- Source: `scripts/vite-data-plugin.ts`
