# Backlog

## 1. Pull request with the MeshCom 5 changes to upstream

**State (2026-12-20): waits for the branch `dk5en-dev` in `rainerfritz/Meshcom-MobileApp`. Everything else is ready on the local branch `feat/mc5-dev`.**

Goal: Rainer gets all MeshCom 5 changes in `dk5en-dev`. His `main` is not changed.

Facts:

- DK5EN has only read access to the upstream repository. Rainer creates `dk5en-dev` from `main`, or gives write access.
- Remotes: `origin` is upstream, `fork` is `DK5EN/Meshcom-MobileApp`. Push only to `fork`.
- `feat/mc5-dev` contains upstream `main` up to `e635f17`.
- Decided: one pull request for everything, the single commits stay, `docs/mc5/plan.md` stays as decision record.

Start: the operator says that the branch exists. That is the go for steps 1 to 5.

1. `git fetch origin`. Check that `origin/dk5en-dev` exists and compare it with `feat/mc5-dev`. If it does not exist, stop and say so.
2. If `origin/dk5en-dev` has new commits, merge it into `feat/mc5-dev`. Solve conflicts and update the base named in `CHANGELOG.md`.
3. Run all checks: `npx tsc --noEmit`, `npx eslint src`, `npx vitest run`, `npm run build`, `npm audit`. Update the numbers in `CHANGELOG.md` if they changed.
4. Push: `git push fork feat/mc5-dev`.
5. Open the pull request with base `dk5en-dev`, never `main`:
   `gh pr create -R rainerfritz/Meshcom-MobileApp --base dk5en-dev --head DK5EN:feat/mc5-dev`. Then check the base, the list of commits and that it can be merged.

The description is in German and made from `CHANGELOG.md`. It must name:

- what is new, and that nothing is visible while the node listens in MeshCom 4
- what is not tested: phones, native builds, a real node, radio (`docs/mc5/operator-checklist.md`)
- the open question of the Codec2 licence (LGPL 2.1), to be settled before a store release
- that lint fixes, the split of `Chat.tsx` and `MessageHandler.ts` and the dependency updates are part of it, because MeshCom 5 builds on them

Watch out: pull request 11 (sensors, `app-sens` to `main`) conflicts with this branch in `Info.tsx` and `Settings.tsx`. When it is merged first and `dk5en-dev` contains it, step 2 has to solve that.

## 2. Tests on phones and radio

By the operator, with `docs/mc5/operator-checklist.md`. Also look at the Settings and Info pages: they were not opened in a browser after the merge of upstream `main`.

## 3. McApp

The key export and import is on the local branches `feat/mc5-key-transfer` of MCProxy (`beb9e41`) and webapp (`a127a90`), not pushed and not merged. Not part of the pull request above.

## 4. Later

- Split `Settings.tsx`, `Connect.tsx` and `DataBaseService.ts`.
- Compare key fingerprints by QR code.
- Old bugs: see "Follow-ups" in `docs/mc5/plan.md`.
