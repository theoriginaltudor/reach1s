---
type: object
cluster: home-finder
universe: live
status: verified
verified: 2026-12-07 @ 11b5269
entity: apps/home-finder/src/setup.ts
description: Five life-stage presets (Single, With partner, With kids, Older couple, Older living alone) that seed every query default
---

# Search profiles

The "Who is this home for?" choices in quick setup. Code: `SearchProfileId` = `single`, `partner`, `family`, `senior_couple`, `senior_solo`. Each one is a `SearchProfilePreset` with default commute, budget, home type, rooms, sort and priorities.

## Why this shape

People answer "who is this for" faster than they set eight filters. A preset fills in every default. Editing any priority marks the profile as "custom" (`isCustomizedProfile`) but keeps the id, because the id also changes copy and scoring. The two senior profiles turn the work pin into an "area" pin (`isSeniorProfile`).

## Shape

- `SEARCH_PROFILES`, `createDefaultsForProfile`, `getProfilePreset`, `isSeniorProfile`, `isCustomizedProfile`.
- `DANISH_WORK_HUBS` / `QUICK_WORK_HUBS`: the place list behind work search and the quick-city chips.
- `SetupModalController`: the two-step modal (profile, then work/commute/budget/priorities). Its result is a `SetupPreferences`.

Citations: `apps/home-finder/src/setup.ts:11`, `apps/home-finder/src/setup.ts:101`, `apps/home-finder/src/setup.ts:209`, `apps/home-finder/src/setup.ts:227`, `apps/home-finder/src/setup.ts:244`, `apps/home-finder/src/setup.ts:276`, `apps/home-finder/src/setup.ts:354`, `apps/home-finder/src/engine/livability.ts:147`

## Connected to

- **joins:** [LivabilityEngine](livability-engine.md) (profile changes the weights); [persisted state](persisted-state.md) (`PersistedSpotState extends SetupPreferences`).

## If you change this

- **Hits:** renaming a profile id breaks saved state on users' phones (`storage.ts` validation drops unknown ids and falls back to defaults). Adding a profile needs a preset, an icon in the modal, and checks in `resolveScoringConfig`.
- **Does not hit:** `SchoolReachEngine` internals.

## Surfaces

| Surface | Role |
|---|---|
| setup modal, profile badge, copy across `main.ts` and `ui/*` | read |

## See

- Source: `apps/home-finder/src/setup.ts`
