---
type: object
cluster: home-finder
universe: live
status: verified
verified: 2026-12-06 @ 591b828
entity: apps/home-finder/src/format.ts
description: Great / Good / Mixed thresholds (75 / 58) and their colours, defined in three places that must agree
---

# Fit tiers

The Great fit / Good fit / Mixed labels a home gets from its 0–100 score. The thresholds are 75 and 58. They are drawn as pill colours in the list, dot colours on the map, and legend swatches.

## Why this shape

The engine runs in a worker and labels homes there. The UI recomputes the tier for CSS classes and map paint. The colours live in CSS tokens so the pills, dots and legend use the same values.

## Shape

Three homes for one fact, which must change together:

1. Engine label: `fitLabelForScore` in `apps/home-finder/src/engine/livability.ts:374` (hardcoded 75 / 58).
2. UI tier: `FIT_GREAT_MIN`, `FIT_GOOD_MIN`, `fitTier()` in `apps/home-finder/src/format.ts:6`.
3. Colours: `--fit-great`, `--fit-good`, `--fit-mixed` tokens in `apps/home-finder/src/style.css:33` (light: Great #1F7A4D meadow, Good #86B07A, Mixed #C98F2E ochre), with brighter dark-mode values in the `prefers-color-scheme: dark` block at `apps/home-finder/src/style.css:107`. `mapPalette()` in `apps/home-finder/src/map-view.ts:77` reads them into MapLibre paint (dot paint at `apps/home-finder/src/map-view.ts:465`). Its fallback hex values must match the light tokens.

## Connected to

- **owned-by:** [LivabilityEngine](livability-engine.md) for the score.
- **looks-like-but-is-not:** the "homes near a top school" count (`dreamHouseCount`), which isn't a tier.

## If you change this

- **Hits:** all three places above in the same change, plus the legend (`apps/home-finder/src/ui/legend.ts`).
- **Does not hit:** the score raster colours, which `scoreToRgba` (`apps/home-finder/src/engine/livability.ts:409`) paints separately as a single-hue slate-to-meadow scale.

## Surfaces

| Surface | Role |
|---|---|
| home list, popups, map dots, legend | read |

## See

- Source: `apps/home-finder/src/format.ts`
