# CLAUDE_RESUME_NOTES — Phase-1 resume kit (Hermes → Claude, 2026-12-05)

## Where Claude stopped (from Travon's relay)
- Phase 0 COMPLETE on laptop worktree `C:\Users\ARNAUTICA\bdoc-design`, branch
  `claude/design-forensics`: 40 refs saved as pin001–pin040 (animated refs are single
  frames — pin006, 009, 012, 013, 036 — acceptable for extraction), `PIN_TAXONOMY.md`
  written. NOTHING committed or pushed. Credits ran out mid-sentence after noting
  "`docs/design-refs/` didn't exist."

## What changed upstream while Claude was dark
1. `docs/design-refs/` NOW EXISTS on `origin/main` (this directory):
   README + PIN_REGISTRY (numbering treaty — your pin001–040 space is MASTER) +
   DESIGN_ORGANS_CANON (Hermes' 22 organs + 9 motions, wave-assigned).
2. Legacy conflict resolved by treaty: Hermes' old pin1–pin5 references are
   content-addressed aliases (`pin-a1ff4521` … `pin-3948d8d7`) — no digit collisions possible.
3. Two branches AWAIT CEO VERDICT, do not merge into them: `imagery-fix-p1` (BUILD p233
   preview: borders/vector-dark/glare/credits), `hud-skin-p1` (board-token glass).
   Taxonomy work is orthogonal — safe to proceed against `origin/main` only.

## Resume commands (laptop, no force anything)
```bat
cd C:\Users\ARNAUTICA\bdoc-design
git checkout claude/design-forensics
git add -A
git commit -m "design-forensics: pin001-pin040 corpus + PIN_TAXONOMY phase 0"
git fetch origin
git rebase origin/main
git push -u origin claude/design-forensics
```
(If rebase conflicts inside docs/design-refs/: yours is taxonomy, ours is canon — keep
both; PIN_TAXONOMY.md is net-new so conflicts are unlikely.)

## Phase-1 spec (continuation)
- Extend PIN_REGISTRY's discrepancy section with the brief disagreements you found.
- Tag each pin with canon-organ tags (use DESIGN_ORGANS_CANON ids) + WAVE votes.
- Mark the five legacy aliases' chats-attachment twins if any of pin001–040 duplicates
  them (same image in both corpora → note "DUPE-OF pin-<alias>").
- NEW refs since your freeze (batch 11, decoded by Hermes already): Po-River territorial
  sheet · Landscape-of-Sensors · SAT-UPLINK panel · mini-city DOF · HT-logistics ·
  highway-net. Organs logged in canon §15–22. If Travon forwards originals, slot them
  as pin041+.
- Deliverable target: `PIN_MATRIX.md` (pin × organ × wave) at repo root of the branch.
