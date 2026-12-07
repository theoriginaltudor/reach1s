---
type: process
status: verified
verified: 2026-12-07 @ 3b72c1d
description: How Home Finder saves settings to localStorage and restores them at boot, including first-run setup and reset
consumes: [../objects/home-finder/persisted-state.md, ../objects/home-finder/search-profiles.md]
produces: []
---

# persist-restore

Saves what the user set so the next visit opens where they left off.

## Input → Movement → Output

Input: in-memory state in `main.ts`. Movement: debounced `saveAppState` on change, flushed on `pagehide` and when the page is hidden; at boot `loadAppState` validates and applies it. Output: a returning visitor skips setup and lands on their last mode, filters and map view.

## Why this shape

Phones kill background tabs without unload events, so waiting for unload would lose changes. A visitor with no stored state, or with `?setup=1`, gets the quick setup modal first.

## Steps

1. Boot: handle `?reset=1` (clear) and `?setup=1` (force setup), then `loadAppState` and `applyPreferences`. `apps/home-finder/src/main.ts:299`, `apps/home-finder/src/main.ts:306`, `apps/home-finder/src/main.ts:268`
2. On change: `persistAppState` (immediate) or `schedulePersistAppState` (debounced, for sliders and map moves). `apps/home-finder/src/main.ts:377`, `apps/home-finder/src/main.ts:387`
3. On hide: `flushPendingPersist`. `apps/home-finder/src/main.ts:405`, `apps/home-finder/src/main.ts:415`
4. Reset: tapping the brand 5 times opens the confirm dialog, which calls `clearAppStorage` and reloads.

## If you change this

- **Hits:** see [persisted state](../objects/home-finder/persisted-state.md): new fields need the type, the builder and the validator.
- **Does not hit:** saved homes when the reset dialog's "Also clear saved homes" box is unchecked.

## Surfaces

| Surface | Role |
|---|---|
| browser `localStorage` | store |

## See

- Source: `apps/home-finder/src/storage.ts`
