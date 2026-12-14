---
type: object
cluster: home-finder
universe: live
status: verified
verified: 2026-12-07 @ 11b5269
entity: apps/home-finder/src/engine/livability.ts
description: LivabilityEngine scores every reachable home and map cell for a LivabilityQuery; owns the "dream" count and the relaxed-results fallback
---

# LivabilityEngine

The Home Finder scoring engine (product: "Home Finder", code: `spot` / `livability`). It takes a `LivabilityQuery` and returns a `LivabilityResult`: a score raster for the map, commute rings, the ranked `ScoredHouse` list, and counts.

## Why this shape

One query object carries everything the user can set, so the worker message, persistence and the setup modal all share one type. Scoring is a weighted sum of commute, affordability, school, green, ER, income and watch-list distance. The weights come from the profile and the priority toggles (`resolveScoringConfig`). The "family" profile with schools on is special-cased as `isPureFamily`, which uses gentler commute and price curves.

## Shape

- `LivabilityQuery`: work pin, `profile`, `priorities` {schools, parks, hospital, safetyBuffer}, `commuteMode`, `maxCommuteMin`, `maxBudgetDkk`, `homeType`, `minRooms`, `sortBy`, school settings, `steinerOnly`, `minAvoidKm`, `includePrevention`, `savedIds`.
- `computePerfectSpotSpread(query, edgeCost)` produces the full result. `inspectLocation(...)` produces one `NeighborhoodSnapshot` for a map tap.
- **`dreamHouseCount` is not "Great fit".** With schools on, a home counts when it has a qualifying school in range and is outside the watch-list buffer, whatever its score. Without schools it means score ≥ 75. The UI copy in `describeResults` (`apps/home-finder/src/ui/home-list.ts:45`) depends on this difference.
- The score raster colour comes from `scoreToRgba` (`apps/home-finder/src/engine/livability.ts:411`): a single-hue, colour-blind-safe scale from a faint slate wash to deep meadow, with alpha rising with score.
- Listings are optional. With an empty `houses` array (listings off) the raster still scores every cell; affordability falls back to its no-data value, and the fallback below is skipped.
- If fewer than 3 homes match (or, with schools on, none counts toward `dreamHouseCount`), the engine relaxes rooms, then other limits, and sets `relaxedNote`, which the list shows as a banner.

Citations: `apps/home-finder/src/engine/livability.ts:161`, `apps/home-finder/src/engine/livability.ts:210`, `apps/home-finder/src/engine/livability.ts:233`, `apps/home-finder/src/engine/livability.ts:310`, `apps/home-finder/src/engine/livability.ts:451`, `apps/home-finder/src/engine/livability.ts:636`, `apps/home-finder/src/engine/livability.ts:1186`, `apps/home-finder/src/engine/livability.ts:1228`, `apps/home-finder/src/engine/livability.ts:1350`

## Connected to

- **joins:** [ReachSolver](../core/reach-solver.md), [traffic model](../core/traffic-model.md), [transit timetable](../formats/rtrn-transit-bin.md) via `TransitEngine`, [node-keyed datasets](../formats/node-keyed-datasets.md), [green proximity](../formats/rgrn-green-bin.md), [area datasets](../formats/area-datasets.md).
- **owned-by:** [worker protocol](worker-protocol.md) (`livability-spread`, `livability-inspect`).
- **looks-like-but-is-not:** `SchoolReachEngine` (`engine/schools.ts`). The engine calls its `computeNodeSchoolField` for the per-node nearest-qualifying-school field. Its `nearbySchools` only fills the popup school list and never touches the score.

## If you change this

- **Hits:** [fit tiers](fit-tiers.md) if score scales move; `describeResults` copy if dream semantics change; `PersistedSpotState` in [persisted state](persisted-state.md) if `LivabilityQuery` gains or renames fields; `scripts/benchmark-livability.ts`.
- **Does not hit:** Reach and Emergency; `@reach1s/core`.

## Surfaces

| Surface | Role |
|---|---|
| `apps/home-finder/src/worker.ts` | calls |
| `scripts/benchmark-livability.ts` (`npm run bench:spot`) | calls |

## See

- Source: `apps/home-finder/src/engine/livability.ts`
