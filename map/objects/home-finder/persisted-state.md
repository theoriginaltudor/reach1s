---
type: object
cluster: home-finder
universe: live
status: verified
verified: 2026-12-07 @ 3b72c1d
entity: apps/home-finder/src/storage.ts
description: What Home Finder keeps in localStorage (filters, mode, map camera, saved homes) and how it is validated and migrated
---

# Persisted state

`PersistedAppState` (version 1), stored in `localStorage` under `reach1s_home_finder_state_v1`. Saved homes are stored separately under `reach1s_saved`.

## Why this shape

The app has no accounts and no server, so a returning visitor's setup lives on their device. Every field is validated on load and replaced with a default when invalid, so a schema change can't break the app for existing users. The older `reach1s_home_finder_setup_v1` key is migrated on first load. Writes are debounced and flushed on `pagehide` and on `visibilitychange` to hidden, because iOS Safari kills tabs without warning.

## Shape

- `PersistedAppState`: `setupCompleted`, `skipped`, `spot` (`SetupPreferences` plus school filters and layer toggles), `mapCamera`. States saved before 3b72c1d also carry `appMode` and `schools` (Schools Explorer); `loadAppState` ignores them and the next save drops them.
- `loadAppState`, `saveAppState`, `loadSavedHouseIds`, `saveSavedHouseIds`, `clearAppStorage`.
- `?reset=1` clears storage on load, and `?setup=1` reopens the setup modal.

Citations: `apps/home-finder/src/storage.ts:12`, `apps/home-finder/src/storage.ts:22`, `apps/home-finder/src/storage.ts:32`, `apps/home-finder/src/storage.ts:207`, `apps/home-finder/src/storage.ts:268`, `apps/home-finder/src/main.ts:350`, `apps/home-finder/src/main.ts:377`, `apps/home-finder/src/main.ts:415`

## Connected to

- **joins:** [search profiles](search-profiles.md) (`SetupPreferences`); [LivabilityEngine](livability-engine.md) (`LivabilityQuery` fields mirror it).
- **owned-by:** [persist-restore](../../processes/persist-restore.md).

## If you change this

- **Hits:** adding a field means adding it to the type, to `buildPersistedState` in `main.ts`, and to the validator in `loadAppState`. Otherwise it saves but is dropped on load. Renaming a stored enum value (profile id, traffic profile, commute mode) silently resets that setting for existing users unless you migrate it.
- **Does not hit:** URL state. Nothing about the search is in the URL.

## Surfaces

| Surface | Role |
|---|---|
| `main.ts` | writes on every change, reads at boot |
| hidden 5-tap reset dialog (`ui/reset-dialog.ts`) | clears |

## See

- Source: `apps/home-finder/src/storage.ts`
