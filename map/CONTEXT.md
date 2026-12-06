# How to walk and maintain the map

This map is an ICM System map (Interpretable Context Methodology). It lets any agent, on any model, in any thread, find the right files without loading the repo, and leaves what it learned on disk for the next one.

## Walking it

1. Start at [AGENTS.md](AGENTS.md). Pick a cluster index or the effects index.
2. Open one card. Read **If you change this** before editing the code it cites.
3. Follow **See** to the source. If the card and the code disagree, the code wins: fix the card.

Load only the cards your task names. Don't read whole folders; the `_index.md` files exist so you don't have to.

## Universes

- **live**: in force. Build and cite against these.
- **leftover**: still present, no longer the main path. Touch only if that path is in scope.
- **ghost**: named but not wired. Don't build against it.

## Updating it

- New noun: copy [_templates/object.md](_templates/object.md) into the right `objects/<cluster>/`. New movement: copy [_templates/process.md](_templates/process.md) into `processes/`.
- `status: verified` needs `verified: <date> @ <commit>` and `path:line` citations. Otherwise use `stub` or `stale`.
- After adding or renaming cards, rebuild indexes and check links from the repo root:
  - `python3 -I map/_tools/index.py map/objects/core map/objects/formats map/objects/home-finder map/objects/apps map/processes`
  - `python3 -I map/_tools/links.py map`
- Never hand-edit an `_index.md`.

## Check

`python3 -I map/_tools/links.py map` prints `0 broken`, and every card you touched has a `verified` line naming a commit on the current branch.
