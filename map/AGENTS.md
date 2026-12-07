# reach1s system map

Cards that say what each noun in reach1s is, how data moves between them, and what a change hits. The code is the source of truth; cards cite it and never restate it.

## Names that differ between product and code

| Product word | In code / files |
|---|---|
| Home Finder | `spot` (`spotQuery`, `spot-*` map layers), `livability-*` worker messages, `LivabilityEngine` |
| Schools in a popup | `nearby-schools` worker message, `SchoolReachEngine.nearbySchools`, `fillNearbySchools`. The separate Schools Explorer mode was removed in 3b72c1d |
| Emergency Planner | "Milestone 2", `M2`, `osm2m2`, `bench:m2` |
| Road graph | RCH1, `denmark-car.bin`, `RoadGraph` |
| "Great family homes" count | `dreamHouseCount`: near a top school **and** outside the watch-list buffer, not the score-75 "Great fit" label |
| Watch-list areas | `avoid` / `AvoidArea`: official parallelsamfund, udsatte and forebyggelses areas |
| Older couple / living alone | `senior` profiles: the work pin becomes an "area" pin |

## Where to go

| Question | Open |
|---|---|
| How do I read or update this map? | [CONTEXT.md](CONTEXT.md) |
| What does a change hit? | [effects/CONTEXT.md](effects/CONTEXT.md) |
| Data file formats and builders | [objects/formats/_index.md](objects/formats/_index.md) |
| Engine (`@reach1s/core`) | [objects/core/_index.md](objects/core/_index.md) |
| Home Finder internals | [objects/home-finder/_index.md](objects/home-finder/_index.md) |
| Reach and Emergency apps | [objects/apps/_index.md](objects/apps/_index.md) (stubs) |
| Movements: build data, serve data, search, persist | [processes/_index.md](processes/_index.md) |
| Card fields and allowed values | [_meta/schema.md](_meta/schema.md) |
