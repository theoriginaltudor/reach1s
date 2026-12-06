# Change-impact index

If you are changing X, open these cards first. This index only routes; the cards hold the detail. If this index and a card disagree, fix the card.

| If you are changing | Open | Watch for |
|---|---|---|
| OSM extract, bbox or `tools/osm2rch.cpp` | [RCH1 road graph](../objects/formats/rch1-road-graph.md), [build-data](../processes/build-data.md) | node IDs renumber, so every other `data/` file must be rebuilt |
| RCH1 header or array layout | [RCH1 road graph](../objects/formats/rch1-road-graph.md) | four parsers: core TS, `tools/rch.py`, `osm2m2`, `osm2green` |
| `ReachSolver` | [ReachSolver](../objects/core/reach-solver.md) | shared `dist` buffer contract; all three apps |
| Traffic profiles or metro weights | [traffic model](../objects/core/traffic-model.md) | `verify:accuracy`; stored `trafficProfile` ids |
| Walk or bike speeds and road classes | [active-mobility graph](../objects/core/active-mobility.md) | school times, transit access legs |
| Isochrone smoothing or grid | [isochrone contours](../objects/core/isochrone-contours.md) | rings in Reach, Emergency and Home Finder |
| Houses, schools or facilities JSON fields | [node-keyed datasets](../objects/formats/node-keyed-datasets.md) | TS interfaces, benchmarks |
| Green, transit, income or watch-list builders | [green](../objects/formats/rgrn-green-bin.md), [transit](../objects/formats/rtrn-transit-bin.md), [area datasets](../objects/formats/area-datasets.md) | `verify:transit`; popup rows |
| Adding a dataset to an app | [serve-and-stage-data](../processes/serve-and-stage-data.md) | `dataFiles` in that app's `vite.config.ts` |
| Home Finder scoring, weights or fallback | [LivabilityEngine](../objects/home-finder/livability-engine.md), [fit tiers](../objects/home-finder/fit-tiers.md) | dream count vs "Great fit"; `bench:spot` |
| Fit thresholds or colours | [fit tiers](../objects/home-finder/fit-tiers.md) | three places must agree |
| Profiles or setup defaults | [search profiles](../objects/home-finder/search-profiles.md), [persisted state](../objects/home-finder/persisted-state.md) | renamed ids reset users' saved setup |
| Anything saved to `localStorage` | [persisted state](../objects/home-finder/persisted-state.md), [persist-restore](../processes/persist-restore.md) | type, builder and validator together |
| Worker messages | [worker protocol](../objects/home-finder/worker-protocol.md), [home-search](../processes/home-search.md) | both sides; stale-reply guard |
| Home Finder layout, copy or element IDs | [UI shell](../objects/home-finder/ui-shell.md) | runtime-only ID lookups; token names read by `map-view.ts` |
| Emergency or Reach app | [emergency optimizer](../objects/apps/emergency-optimizer.md), [reach app](../objects/apps/reach-app.md) | stubs: read source, then fill the card |

## What points in from outside the repo

Nothing in the tree records these; add to this list when you find one.

- Phones and browsers that have visited Home Finder hold `localStorage` keys `reach1s_home_finder_state_v1` and `reach1s_saved`.
- Any host serving a staged build with `VITE_DATA_BASE_URL` expects the same data file names.
- The houses data links each listing to `https://www.boligsiden.dk/adresse/<id>`.
