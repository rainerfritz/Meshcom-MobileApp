# Backlog

## 1. Pull request with the MeshCom 5 changes to upstream: done

**Done (2026-12-21): pull request 12 (`feat/mc5-dev` into `dk5en-dev`) is merged in `rainerfritz/Meshcom-MobileApp`, merge commit `162195a`. `main` is unchanged at `ad3dbbb` (release 4.31).**

- `dk5en-dev` was created from `main` at `ad3dbbb`. Whether and when it goes into `main` is up to Rainer.
- One pull request for everything, merged with a merge commit, so the single commits stay. `docs/mc5/plan.md` stays as decision record.
- DK5EN has write access to the upstream repository since 2026-12-21. Remotes: `origin` is upstream, `fork` is `DK5EN/Meshcom-MobileApp`. `feat/mc5-dev` lives in `origin`.
- Follow-up changes: a new branch from `origin/dk5en-dev`, pull request into `dk5en-dev`, never into `main`.

## 2. Tests on phones and radio

By the operator, with `docs/mc5/operator-checklist.md`. Also look at the Settings and Info pages: they were not opened in a browser after the merge of upstream `main`.

## 3. McApp

The key export and import is on the local branches `feat/mc5-key-transfer` of MCProxy (`beb9e41`) and webapp (`a127a90`), not pushed and not merged. Not part of the pull request above.

## 4. Later

- Split `Settings.tsx`, `Connect.tsx` and `DataBaseService.ts`.
- Compare key fingerprints by QR code.
- Old bugs: see "Follow-ups" in `docs/mc5/plan.md`.
