---
type: object
cluster: home-finder
universe: live
status: verified
verified: 2026-12-07 @ 11b5269
entity: apps/home-finder/src/main.ts
description: main.ts as the composition root plus the ui/ render modules, tokens in style.css, and the mobile sheet
---

# UI shell

How the Home Finder page is put together. `main.ts` holds state, worker wiring, persistence and event bindings. Rendering lives in `ui/*.ts` as functions that take state and write DOM. There's no framework; elements come from fixed IDs in `index.html`.

## Why this shape

Vanilla TypeScript keeps the bundle to MapLibre plus app code. Render modules take plain inputs and return or fill DOM, so copy and layout can change without touching state or worker code. One `style.css` with `:root` design tokens drives both the desktop side panel and the phone bottom sheet (≤ 720px).

Visual identity: a light paper UI (`--paper`, petrol `--ink`, hairline `--rule`) in Schibsted Grotesk, sentence case. Dannebrog red `--signal` is reserved for the work/area pin and the saved heart, so don't use it elsewhere. Home rows (`.home-row`) read like a Danish listing: the full price via `fmtKr()` (`3.445.000 kr.`) is the hero, and specs are separated by space, not middle dots. Compact places use `fmtKrShort()` (`4.5M kr.`).

Dark mode follows the device (`prefers-color-scheme`). There is no in-app toggle. `style.css` redefines every token in one dark block, and the map follows: `mapPalette()` reads the map-only tokens (`--map-ink`, `--watch-*`, `--income-*`, `--dot-ring`), and on a live switch `HomeFinderMapView` swaps the basemap (OpenFreeMap positron ↔ dark), then rebuilds its overlays from the last data it was given. Colour belongs in a token, not a hex value in a rule; otherwise one theme breaks.

There is one mode; the Schools Explorer was removed in 3b72c1d. With schools on, house and neighborhood popups get a Schools row: it says "Finding schools…", then `fillNearbySchools` lists up to five schools within the kid's walk/bike limit, best first, and tags the ones in the search's tier. With "Rudolf Steiner schools only" on (`spotQuery.steinerOnly`), it lists only Steiner schools by travel time, because they are exam-free and have no GPA or rank. That switch also relabels the scoring switch and hides the tier and type fields. The header button (`tools-menu-btn`) opens setup directly; `MobileSheet` moves it into the phone top bar.

Listings carry a visible source credit (`#spot-listings-credit`, "Homes for sale from Boligsiden") under the list, and each house popup links to the home on Boligsiden. When the worker reports `listingsReady: false`, `syncListingsUi` hides the pins toggle, sort, saved filter and credit, the neighborhood popup drops its "Homes nearby" row, and `renderListingsOff` puts a pointer to Boligsiden where the list was.

On open, a saved camera keeps its centre but never opens closer than the overview zoom (9.1 phone, 9.7 desktop for Home Finder).

## Shape

| Module | Job |
|---|---|
| `main.ts` | `spotQuery` state, `setWorkLocation`, `toggleSavedHouse`, `requestSpotSpread`, `requestNearbySchools`, worker replies |
| `ui/home-list.ts` | `describeResults` (all count copy) and `renderHomeList` |
| `ui/popups.ts` | house, neighborhood and watch-list popups, plus `fillNearbySchools` |
| `ui/mobile-sheet.ts`, `ui/query-chips.ts` | phone sheet: collapsed and expanded states (drag the handle, or tap it), query chip row, "Edit search" |
| `ui/legend.ts`, `ui/work-search.ts`, `ui/reset-dialog.ts`, `ui/segmented.ts` | smaller controls |
| `map-view.ts` | MapLibre wrapper: layers, markers, popups; reads CSS tokens for paint |
| `style.css` | tokens at the top, then components, then `@media (max-width: 720px)` |

Citations: `apps/home-finder/src/main.ts:205`, `apps/home-finder/src/main.ts:493`, `apps/home-finder/src/main.ts:712`, `apps/home-finder/src/main.ts:726`, `apps/home-finder/src/main.ts:742`, `apps/home-finder/src/main.ts:599`, `apps/home-finder/src/ui/home-list.ts:45`, `apps/home-finder/src/ui/mobile-sheet.ts:26`, `apps/home-finder/src/map-view.ts:94`, `apps/home-finder/src/map-view.ts:156`

## Connected to

- **joins:** [worker protocol](worker-protocol.md), [persisted state](persisted-state.md), [fit tiers](fit-tiers.md), [search profiles](search-profiles.md).

## If you change this

- **Hits:** adding a colour outside the tokens leaves it unthemed in dark mode. Renaming an element ID in `index.html` breaks the `getElementById` lookups in `main.ts` and `setup.ts`, which only fail at runtime. Changing token names breaks `mapPalette()` in `map-view.ts`, which silently falls back to the light hex values, even in dark mode.
- **Does not hit:** engines or data.

## Surfaces

| Surface | Role |
|---|---|
| phone (≤ 720px): top bar + bottom sheet | renders |
| desktop: left side panel | renders |

## See

- Source: `apps/home-finder/src/main.ts`
