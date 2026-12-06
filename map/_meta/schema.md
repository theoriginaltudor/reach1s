# Card schema

Closed set of node types and frontmatter fields for `map/`. File names are kebab-case.

## Object card (`objects/<cluster>/<name>.md`)

| Field | Values |
|---|---|
| `type` | `object` |
| `cluster` | `core`, `formats`, `home-finder`, `apps` |
| `universe` | `live`, `leftover`, `ghost` |
| `status` | `stub`, `verified`, `stale` |
| `verified` | `YYYY-MM-DD @ <short sha>`; required when `status: verified` |
| `entity` | repo-relative path of the file that owns the noun |
| `description` | one line, shown in the generated `_index.md` |

Sections, in order: one-sentence intro, Why this shape, Shape, Connected to, If you change this (Hits / Does not hit), Surfaces, See.

## Process card (`processes/<name>.md`)

| Field | Values |
|---|---|
| `type` | `process` |
| `status`, `verified`, `description` | as above |
| `consumes` / `produces` | lists of relative links to object cards |

Sections, in order: one-sentence intro, Input → Movement → Output, Why this shape, Steps, If you change this, Surfaces, See.

## Paths in cards

Citations are repo-relative (`packages/core/src/solver.ts:66`) inside backticks. Links between cards are relative markdown links so `_tools/links.py` can check them.
