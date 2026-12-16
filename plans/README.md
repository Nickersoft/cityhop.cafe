# Implementation Plans

Generated with the improve skill on 2026-12-16 against `976ec6f`.
This is a focused migration plan requested by the maintainer, not a repository-wide audit.
Executors must read the plan, honour its STOP conditions, and record actual validation.

## Execution order and status

| Plan                                | Title                                               | Priority | Effort | Depends on                                      | Status                                                                                                                                         |
| ----------------------------------- | --------------------------------------------------- | -------- | ------ | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| [002](002-adopt-videojs-youtube.md) | Replace the custom YouTube package with Video.js 10 | P2       | M      | None; baseline and characterization gates first | BLOCKED (real-YouTube smoke and device checks need YouTube network access; implementation complete, see [evidence](002-videojs-validation.md)) |

Status values: TODO, IN PROGRESS, DONE, BLOCKED (reason), REJECTED (reason).

## Dependency and history notes

- Plan 002 proves behaviour before removing the custom package; all prerequisites
  are included in that one plan.
- Number 001 is reserved for the historical public-progress-polling plan mentioned
  in the earlier discussion. Neither that file nor an index exists in this checkout.
  Its historical completion claim is unverified: the current application still reads
  `infoDelivery`. Do not execute or recreate a separate polling migration first.
- The historical reason to defer because Video.js 10 was beta is stale. The current
  plan is based on published 10.9.0 package sources and current documentation.

## Baseline and limits

- Three package unit tests pass; root formatting/lint and direct Svelte checking
  exit 0 with three existing warnings in total. Six browser tests are discoverable.
- Browser execution, production build, bundle size, Tailwind language server checks,
  and real-device playback were not performed during planning.
- Only player integration, its callers, verification tooling, and upstream YouTube
  adapter behaviour were investigated. No broad security, performance, catalog,
  deployment, or product-direction audit was performed.
- This pass changes plan documents only. Do not interpret TODO as a completed migration.
- Plan 002 was executed on 2026-12-16; results, deviations and unverified checks are in
  [002-videojs-validation.md](002-videojs-validation.md).
- After plan 002, the repository was flattened from a Bun workspace into a single package:
  paths written as `app/...` in the plan 002 documents now live at the repository root.

## Approaches considered and rejected

- Full Video.js controls/skins migration: unnecessary for CityHop's existing controls.
- Legacy `videojs-youtube` plugin: different integration from the requested v10 element.
- Public polling patch before migration: duplicates transport work the selected adapter replaces.
- Recreating the local promise facade over Video.js: retains maintenance without serving a caller contract.
- Treating `play()` resolution or `play` as success: the inspected adapter does not confirm
  actual playback through either; use `playing` and the existing startup fallback.
- Reactive `engine.youtube.start` per video: inspected adapter recreates the player when
  engine settings change; use source URL offsets and test instance retention.
