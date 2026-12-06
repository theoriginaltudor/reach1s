---
type: object
cluster: home-finder
universe: live
status: verified
verified: 2026-12-06 @ 5db924d
entity: apps/home-finder/src/main.ts
description: main.ts as the composition root plus the ui/ render modules, tokens in style.css, and the mobile sheet
---

# UI shell

How the Home Finder page is put together. `main.ts` holds state, worker wiring, persistence and event bindings. Rendering lives in `ui/*.ts` as functions that take state and write DOM. There's no framework; elements come from fixed IDs in `index.html`.

## Why this shape

Vanilla TypeScript keeps the bundle to MapLibre plus app code. Render modules take plain inputs and return or fill DOM, so copy and layout can change without touching state or worker code. One `style.css` with `:root` design tokens drives both the desktop side panel and the phone bottom sheet (≤ 720px).

Visual identity: a light paper UI (`--paper`, petrol `--ink`, hairline `--rule`) in Schibsted Grotesk, sentence case. Dannebrog red `--signal` is reserved for the work/area pin and the saved heart, so don't use it elsewhere. Home rows (`.home-row`) read like a Danish listing: the full price via `fmtKr()` (`3.445.000 kr.`) is the hero, and specs are separated by space, not middle dots. Compact places use `fmtKrShort()` (`4.5M kr.`).

## Shape

| Module | Job |
|---|---|
| `main.ts` | `spotQuery` state, `setWorkLocation`, `toggleSavedHouse`, `requestSpotSpread`, worker replies, `setAppMode` |
| `ui/home-list.ts` | `describeResults` (all count copy) and `renderHomeList` |
| `ui/popups.ts` | house, neighborhood, school and watch-list popups |
| `ui/mobile-sheet.ts`, `ui/query-chips.ts` | phone sheet: collapsed and expanded states, query chip row, "Edit search" |
| `ui/legend.ts`, `ui/school-list.ts`, `ui/work-search.ts`, `ui/reset-dialog.ts`, `ui/segmented.ts` | smaller controls |
| `map-view.ts` | MapLibre wrapper: layers, markers, popups; reads CSS tokens for paint |
| `style.css` | tokens at the top, then components, then `@media (max-width: 720px)` |

Citations: `apps/home-finder/src/main.ts:252`, `apps/home-finder/src/main.ts:566`, `apps/home-finder/src/main.ts:836`, `apps/home-finder/src/main.ts:850`, `apps/home-finder/src/main.ts:866`, `apps/home-finder/src/main.ts:1184`, `apps/home-finder/src/ui/home-list.ts:45`, `apps/home-finder/src/ui/mobile-sheet.ts:26`, `apps/home-finder/src/map-view.ts:65`

## Connected to

- **joins:** [worker protocol](worker-protocol.md), [persisted state](persisted-state.md), [fit tiers](fit-tiers.md), [search profiles](search-profiles.md).

## If you change this

- **Hits:** renaming an element ID in `index.html` breaks the `getElementById` lookups in `main.ts` and `setup.ts`, which only fail at runtime. Changing token names breaks `cssToken()` in `map-view.ts`, which silently falls back to hardcoded colours.
- **Does not hit:** engines or data.

## Surfaces

| Surface | Role |
|---|---|
| phone (≤ 720px): top bar + bottom sheet | renders |
| desktop: left side panel | renders |

## See

- Source: `apps/home-finder/src/main.ts`
