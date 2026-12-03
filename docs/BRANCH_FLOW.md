# Branch flow for main (p228, item 1)

## State on 2026-12-03
- Before: `GET /repos/KGS-2026/Kitsune-BDOC-/branches/main` gave `"protected": false`, and `rules/branches/main` gave `[]`.
- **Done 2026-12-03:** ruleset `protect-main` (id 28689581) is Active on the default branch. It has two rules, **Restrict deletions** and **Block force pushes**, and an empty bypass list. The API now gives `"protected": true`, and `rules/branches/main` lists `deletion` and `non_fast_forward`.
- Hermes pushes over SSH with the deploy key `hermes-bdoc-deploy` (ed25519, `SHA256:m8IYIZrv…`, read/write, last used this week). The key covers this one repo.
- "Require a pull request" is **not on yet**, because it would stop Hermes's `git push origin HEAD:main`. It is the next step, below.

## Next step: add "Require a pull request" to protect-main (after Hermes switches)
Open Settings → Rules → Rulesets → protect-main. The first four lines below are already set; the PR rule is the new part.

- Name: `protect-main`
- Enforcement: **Active**
- Target branches: **Include default branch**
- Rules:
  - **Restrict deletions**: on.
  - **Block force pushes**: on.
  - **Require a pull request before merging**: on, with 0 required approvals. With this rule, nothing lands on main except through a PR, and the PR is the record.
  - Optional, once CI exists on PRs: **Require status checks to pass**, set to the `ci-validate` workflow.
- Bypass list: leave it empty. The repo admin can still merge their own PRs.

Two things to know before turning on "Require a pull request":

- Hermes's HANDOFF rule 1 (`git push origin HEAD:main`) stops working. Deploy keys cannot be put on a bypass list, so Hermes must switch to the flow below first.
- Restrict deletions and Block force pushes break nothing today. They can go on at once.

## Agent flow after the ruleset
1. Work on a branch:
   - Claude: `claude/pNNN-topic`
   - Hermes: `hermes/YYYY-MM-DD-topic`
2. Push the branch: `git push origin HEAD:refs/heads/<branch>`. This is allowed; only `main` is protected.
3. Open a PR into `main`:
   - Hermes: `gh pr create` with a fine-grained token limited to this repo, with "Pull requests: write" and "Contents: read". Store it as `GH_TOKEN` in `/root/.hermes/.env`, mode 600.
   - Claude: in Travon's Chrome or with `gh`.
4. Merge:
   - Travon merges, or says "deploy" and the agent merges in the GitHub UI.
   - Squash or merge commit. Never force-push.
   - The merge to `main` is the deploy.
5. HANDOFF-only edits follow the same path. A HANDOFF PR can be merged at once.

## Hermes changes when the PR rule goes on
- HANDOFF rule 1 becomes: "push a branch and open a PR. Never push to main."
- Optional: drop the deploy key to read-only and give Hermes only the PR token.
  Then a stolen droplet key cannot write to the repo at all; it can only open PRs.
