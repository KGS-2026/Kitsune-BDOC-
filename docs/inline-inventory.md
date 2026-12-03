# Inline script / style inventory (baseline for CSP), 2026-12-03

Branch `claude/p228-blue-team`, from prod 51fec91. Counted over every `BDOC Deploy/*.html` page as shipped. Nothing was refactored. This is the baseline a future enforcing `Content-Security-Policy` has to reach.

| Page | Inline `<script>` (JS) | Inline JS size | JSON-LD blocks | `<style>` blocks | `<style>` size | `style=""` attributes | `on*=` handler attributes | `javascript:` URLs | External `<script src>` |
|---|---|---|---|---|---|---|---|---|---|
| index.html | 9 | 885 KB | 1 | 3 | 1 KB | 1,632 | 487 | 0 | 46 |
| pricing.html | 0 | 0 | 0 | 1 | 4 KB | 1 | 0 | 0 | 3 |
| vets.html | 0 | 0 | 0 | 1 | 4 KB | 1 | 0 | 0 | 3 |
| wire.html | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 2 |
| sources.html | 0 | 0 | 0 | 1 | 1 KB | 1 | 0 | 0 | 0 |
| privacy.html | 0 | 0 | 0 | 1 | 1 KB | 0 | 0 | 0 | 0 |
| terms.html | 0 | 0 | 0 | 1 | <1 KB | 0 | 0 | 0 | 0 |
| 404.html | 0 | 0 | 0 | 1 | 2 KB | 0 | 0 | 0 | 0 |

Not in the counts above, because they are created at runtime and a static count cannot see them:
- markup with `onclick=` / `style=` built in JavaScript strings and assigned through `innerHTML` (see `docs/innerhtml-audit.md`, 156 sinks);
- Cesium popup HTML (`entity.description`), which runs in Cesium's InfoBox iframe and calls `window.parent.*` from `onclick`;
- `document.write` of the jsDelivr Cesium fallback (index.html, P154).

## What this means for CSP

- `wire.html` already meets a strict policy (no inline anything; a test enforces it: `tests/wire-client.test.js`).
- pricing / vets / sources / privacy / terms / 404 need only their one `<style>` block moved to a file or hashed, plus the single `style=""` attribute.
- index.html is the whole job: 885 KB of inline JS in 9 blocks, 487 inline handlers, 1,632 style attributes, plus runtime handlers. `script-src 'unsafe-inline'` cannot be dropped until the handlers are moved to `addEventListener` and the 9 blocks to files (or nonces). `'unsafe-eval'` is needed by Cesium's bundled Knockout.

## How the counts were made

Python regex over each file: `<script>` without `src=` (JSON-LD and `application/json` counted separately), `<style>` blocks, `\sstyle\s*=` attributes, `\son[a-z]+\s*=` attributes, `href="javascript:`. Re-run the same count before starting CSP work, to measure progress against this baseline.
