# PIN_REGISTRY — numbering treaty (v1, Hermes-authored 2026-12-05)

**Problem solved:** two numbering spaces were drifting — Hermes' legacy `pin1–pin5`
(Pinterest board pass, cited in DESIGN_TOKENS.md + hud-skin-p1 commits) vs Claude's
`pin001–pin040` (all Travon chat attachments, laptop worktree).

## The treaty
1. **Numeric space `pin001–pin040` is MASTER** and belongs to the chat-attachment corpus
   Claude classified (files on laptop; 5 animated refs arrived as single frames — fine,
   extraction only: pin006, 009, 012, 013, 036).
2. **The five legacy Pinterest pins keep CONTENT-ADDRESSED aliases** (URL-hash based,
   immune to reordering):

   | Alias | Content | Notes |
   |---|---|---|
   | `pin-a1ff4521` | kepler.gl density-heat prism | data-heat ramp source |
   | `pin-5c3ae999` | cinematic sector-scan HUD | reticle/hairline geometry |
   | `pin-6f444003` | avionics split console | hatched zone + toggle grammar |
   | `pin-aef93c3d` | C-EVOS command dashboard | ★ strongest structural template |
   | `pin-3948d8d7` | big-screen command wall | structure-only (reject neon) |

   Full URLs live in `../ledger/DESIGN_TOKENS.md` §Provenance.
3. **Old shorthand mapping rule:** any `pin1…pin5` reference in older docs/memories maps
   BY THIS TABLE'S CONTENT, never by digit equality.
4. Claude's PIN_TAXONOMY.md (once pushed) may EXTEND this registry with one row per
   pin: `id → short title → organ tags →Her/Claude doc refs`. Hermes will backfill the
   five aliases into the same table on first pull.

## Discrepancies Claude flagged vs the brief (dump them HERE, Claude — placeholder)
- _(open — Claude: append lines, do not delete)_ `docs/design-refs/` did not exist at Phase-0 start → **exists now** (this directory, on main).
- _(open)_ any others go below.
