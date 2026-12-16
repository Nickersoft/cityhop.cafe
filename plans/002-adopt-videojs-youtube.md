# Plan 002: Replace the custom YouTube package with Video.js 10

> **Executor instructions:** Read this plan completely, then follow the steps in order.
> Preserve playback behaviour and prove it before deleting the existing package.
> If a STOP condition applies, report the evidence and mark the index BLOCKED.
> Do not commit, push, publish, or open a PR without explicit authorization.
>
> **Drift check:** Run `git status --short` and
> `git diff --stat 976ec6f..HEAD -- app/package.json bun.lock packages/youtube app/src/components/ui/youtube.svelte app/src/components/video-player.svelte app/src/components/audio-player.svelte app/src/components/ui/index.ts app/src/lib/youtube.ts app/src/lib/enums.ts app/src/e2e app/src/youtube-elements.d.ts plans`.
> Compare changed files with the excerpts below, including uncommitted changes.
> Stop if the described playback contract has changed; preserve unrelated dirty work.

## Status

- **Priority:** P2
- **Effort:** M
- **Risk:** MED
- **Depends on:** none; characterization and baseline checks are internal prerequisites
- **Category:** migration
- **Planned at:** commit `976ec6f`, 2026-12-16
- **Status:** BLOCKED (verification only: the two real-YouTube smoke tests and device checks need YouTube network access; all other gates pass — see `002-videojs-validation.md`)
- **Confidence:** HIGH in the maintenance issue and published API differences;
  runtime parity remains an execution gate

## Why this matters

CityHop maintains its own YouTube script loader, asynchronous method facade, event
emitter, and Svelte adapter. Scene looping currently depends on an undocumented
iframe message. Replace that transport and lifecycle plumbing with Video.js's
maintained YouTube custom element, while retaining CityHop's scene/music experience.
Success means deleting the custom package after proving the two-player integration,
not recreating its API on top of a new dependency.

## Current state

The project uses TypeScript, Svelte 5 runes, SvelteKit 3, Tailwind 4, Bun workspaces,
Vite+, and mise tasks. Deployment uses the Vercel adapter with Node 24. The README
describes exploring cities with a separately selected music station. There are no
ADRs, product/design specifications, or plan files in this checkout. Number 001 is
reserved for the historical public-progress-polling plan discussed previously;
it is not a prerequisite and must not be presumed implemented.

| File                                     | Responsibility                                                                        |
| ---------------------------------------- | ------------------------------------------------------------------------------------- |
| `packages/youtube/src/player.ts`         | Promise facade over `YT.Player`, queues calls until ready                             |
| `packages/youtube/src/iframe.ts`         | Shared iframe API loader; script failure emits an error but leaves readiness pending  |
| `app/src/lib/youtube.ts`                 | URL/thumbnail helpers plus `initPlayer`, event translation, private progress listener |
| `app/src/components/ui/youtube.svelte`   | Creates/destroys one player; initial cue and later source loads                       |
| `app/src/components/video-player.svelte` | Scene offsets, volume, startup UI state, looping, whole-document fullscreen           |
| `app/src/components/audio-player.svelte` | Independent station volume and live/non-live start offsets                            |
| `app/src/lib/playback-events.ts`         | Start intent, start event, existing eight-second fallback timer                       |
| `app/src/lib/state.svelte.ts`            | Selected scene/station, persisted preferences, UI state                               |
| `app/src/components/waiting-room.svelte` | Start/loading/retry presentation; disappears after scene playback starts              |
| `app/src/e2e/autoplay.spec.ts`           | Six Chromium tests, including a mocked YouTube source-swap test                       |

Excerpts verified from the working tree:

```ts
// app/src/lib/youtube.ts:103-114
function observe<T extends string>(event: MessageEvent<T>) {
	if (!iframeWindow) return;

	if (event.source === iframeWindow) {
		const data = JSON.parse(event.data);

		if (data.event === 'infoDelivery' && data.info && data.info.currentTime) {
			const time = Math.floor(data.info.currentTime);

			if (time !== lastTimeUpdate) {
				lastTimeUpdate = time;
				onTimeChange?.(new CustomEvent('timeChange', { detail: { time, target: player } }));
```

```ts
// app/src/components/ui/youtube.svelte:26-30
function loadVideo(videoId: string) {
	if (!player || !videoId) return;

	loadedVideoId = videoId;
	return player.loadVideoById(videoId, options.playerVars?.start);
```

```ts
// app/src/components/video-player.svelte:21-30
const videoOffset = $derived({
	start: nowPlaying.scene?.offset?.start ?? DEFAULT_VIDEO_START_OFFSET,
	end: nowPlaying.scene?.offset?.end ?? DEFAULT_VIDEO_END_OFFSET
});

const offsetLength = $derived(
	nowPlaying.scene?.length ? nowPlaying.scene.length - videoOffset.end - videoOffset.start : 1800
);

const randomOffset = $derived(random(videoOffset.start ?? 0, videoOffset.start + offsetLength));
```

The actual loop condition is `Math.floor(currentTime) > duration + videoOffset.end`;
the old adapter supplies the flooring. It seeks to `videoOffset.start`. The default
end offset is **-30**, despite the old comment mentioning ten seconds. Preserve the
arithmetic and signed offsets, including positive values; data cleanup is separate.

`getYouTubeLink` and `getThumbnail` are imported by server schemas as well as UI.
Keep those exports and their behaviour in a server-safe module. Do not put custom
element registration into `app/src/lib/youtube.ts` or its server import graph.

## Verified upstream facts and references

Checked on 2026-12-16: npm and the [release history](https://videojs.org/changelog)
report **10.9.0**. Start with matching exact versions of `@videojs/html` and
`@videojs/youtube-video`; do not use the legacy `videojs-youtube` plugin.

- [Component reference](https://videojs.org/docs/framework/html/reference/components/youtube-video):
  import `@videojs/html/media/youtube-video`; the custom element exposes media
  properties/events and structured source options. A URL `t` parameter supplies
  a start time. Its fullscreen method targets the iframe.
- [Svelte integration](https://videojs.org/docs/framework/html/guides/svelte):
  registration can be static with SSR; bound-element browser work belongs after
  mount. Extend `SvelteHTMLElements` if necessary, deriving types from the library.
- Published [YouTube adapter source](https://unpkg.com/@videojs/youtube-video@10.9.0/dist/default/adapter.js),
  inspected directly from the npm tarball: `load()` cues when autoplay is false;
  changing engine options recreates the player. `play()` does not confirm playback
  success. No `onAutoplayBlocked` handler is bound. Buffering can emit `play`, while
  state 1 emits `playing`. Progress polls public methods every 50 ms. Volume uses
  0–1. Assigning currentTime calls `seekTo(value, true)`.
- Published [HTML adapter](https://unpkg.com/@videojs/html@10.9.0/dist/default/media/youtube-video/adapter.js):
  its iframe lives inside the custom element and fills its host; the host defaults
  to 300px wide. Explicitly size the host. The exported class is
  `YouTubeVideoElement` from `@videojs/html/media/youtube-video`.

These are source observations, not proof of real-browser compatibility. Recheck the
installed versions before implementing; don't silently substitute a new API.

## State ownership and framework integration

- Keep selected media and persisted preferences in the existing state module.
  Keep stored volume values on their current 0–100 scale; divide at the media boundary.
- Retain `ui/youtube.svelte` as a small Svelte integration component owning one
  custom element, its source updates, start-event subscription, and listener cleanup.
  It may expose the bound element and forward the few native events its callers use.
  Do not recreate `YouTubePlayer`, generic command queues, or the old callback map.
- Keep random scene selection/offset derivation, loop policy, scene error UI, and
  document fullscreen in `video-player.svelte`. Keep station-specific live/non-live
  offsets in `audio-player.svelte`. Neither parent should load YouTube's script.
- Reuse `hasPlaybackStartBeenRequested()` for delayed readiness; don't introduce
  a second global start flag. Preserve initial non-playing preload, then request
  playback explicitly on start/retry and source replacement after start intent.
- Keep `source.engine.youtube` stable for an element's lifetime. Put changing video
  ID and starting offset in a watch URL with `t`, including transitions to live
  stations without a start offset. Do not mutate `engine.youtube.start` per source.
- Use `playing` to set `ui.isPlaying` and clear the startup timeout. A resolved
  `play()` promise, `play`, or `loadedmetadata` does not prove successful playback.
  Handle promise rejection and media `error`; retain the existing eight-second
  no-playback fallback because this adapter does not forward autoplay-blocked.
  Do not simulate an immediate blocked callback or bind private engine internals.

Match `$props`, `$state`, `$derived`, named handlers, and cleanup-returning lifecycle
hooks in the existing components. For example, `audio-player.svelte:30-32` returns
the unsubscribe function from `on(document, START_PLAYBACK_EVENT, startPlayback)`.
Use named props types, library-derived element/source types, and no `any` escape
hatches. Document reusable helpers with TSDoc; add no narrative code comments.
Name opaque numeric thresholds, but don't add a new abstraction just for arithmetic.
Use the available Svelte skills during implementation and check Tailwind language
server diagnostics on touched Svelte files.

## Commands and baseline

Commands run from the repository root unless a different directory is specified.
The `mise` tasks below exist in the checked-in configs; tasks that build, install,
or launch a browser were deliberately not run during this planning pass.

| Purpose                              | Command                                                                               | Required result                                                                                        |
| ------------------------------------ | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Install, executor only               | `vp install`                                                                          | Exit 0; inspect manifest/lockfile diff for unrelated changes                                           |
| Existing unit baseline               | `./node_modules/.bin/vp test packages/youtube/src`                                    | Three tests pass before removal                                                                        |
| Formatting/lint                      | `./node_modules/.bin/vp check`                                                        | Exit 0; no new warnings/errors                                                                         |
| App checks, CI task                  | `mise run //app:check`                                                                | Exit 0; includes sync, Svelte diagnostics, app Vite+ check                                             |
| Direct Svelte check, from `app/`     | `./node_modules/.bin/svelte-check --tsconfig ./tsconfig.json --tsgo-experimental-api` | Exit 0, no errors                                                                                      |
| Unit suite, separate from Playwright | `./node_modules/.bin/vp test --exclude 'app/src/e2e/**' --passWithNoTests`            | Exit 0; zero tests after deleting the package is allowed only if no new unit-testable helper was added |
| Browser suite                        | `mise run //app:test:e2e`                                                             | All playback tests pass; this task installs Chromium if needed                                         |
| Enumerate browser cases, from `app/` | `./node_modules/.bin/playwright test --list e2e/autoplay.spec.ts`                     | Six existing cases plus added regression cases                                                         |
| Production build                     | `mise run //app:build`                                                                | Exit 0; no SSR/custom-element import errors                                                            |
| Whitespace                           | `git diff --check`                                                                    | Exit 0                                                                                                 |

Observed baseline: both unit commands pass (three tests). Root `vp check` exits 0
with warnings in `app/src/lib/remote/scenes.remote.ts:54` (unused `_`) and
`app/src/lib/share.ts:13` (template expression type). Direct Svelte check exits 0
with one existing warning in `app/src/routes/+page.svelte:20` (initial `data` capture).
Playwright lists six tests; execution, production build, and Tailwind language server
diagnostics are unverified. `vp env doctor` failed with the global-CLI-only message,
including through the discovered global command. Resolve that invocation if setup
fails; do not install a replacement toolchain as part of this migration.

No dependencies were installed during planning. If baseline gates fail in execution,
record the actual failures, report them, and ask whether unrelated failures should
be resolved separately. Do not call the implementation complete with failing gates.

## Scope

Only these tracked paths may change during execution:

- `app/package.json`, `bun.lock`: add the two matching Video.js dependencies and
  remove the local `youtube` dependency after parity is established.
- `app/src/components/ui/youtube.svelte`, `app/src/components/ui/index.ts`.
- `app/src/components/video-player.svelte`, `app/src/components/audio-player.svelte`.
- `app/src/lib/youtube.ts`: retain URL helpers; remove player code.
- `app/src/lib/enums.ts`: remove only the unused `PlayerState` enum and its comment.
- `app/src/youtube-elements.d.ts` (create only if Svelte tag typing requires it).
- `app/src/e2e/autoplay.spec.ts` and `app/src/e2e/fixtures/youtube.ts` (new shared fixture).
- `packages/youtube/`: deletion only, after callers and replacement coverage migrate.
- This plan, `plans/README.md`, and `plans/002-videojs-validation.md` (execution evidence).

Out of scope: source catalog/schema edits, persisted preference format, new player
controls/skins, whole-app styling changes, waiting-room redesign, start timer or
global state refactors, alternative providers, telemetry changes, unrelated warnings,
toolchain upgrades, root workspace restructuring, deployment, and the live-link audit.
Leave workspace globs intact. No additional production helper file is anticipated;
if coherent implementation needs one, report the proposed responsibility and scope
adjustment rather than hiding a second subsystem inside an existing file.

## Git workflow

Work on the operator's designated branch or an isolated branch named
`advisor/002-videojs-youtube` if appropriate. Preserve pre-existing changes. The log
uses conventional commits (for example, `chore(*): upgrade dependencies`); if later
authorized to commit, a suitable message is `refactor(player): adopt Video.js YouTube`.
This plan itself grants no commit, push, or PR authorization.

## Steps

### 1. Establish playback and build baselines

Run the drift check, install with the repository toolchain, and execute the baseline
unit, app check, browser, and production-build commands above. Record outcomes in
`plans/002-videojs-validation.md`, without environment values or credentials.
Inspect the current production client output and record total raw and gzip JS bytes
with the following command after both builds; compare identical output directories:

```sh
python3 - <<'PY'
from pathlib import Path
import gzip
files = list(Path('app/.svelte-kit/output/client').rglob('*.js'))
assert files, 'Build client output is missing'
print({'files': len(files), 'raw_bytes': sum(p.stat().st_size for p in files),
       'gzip_bytes': sum(len(gzip.compress(p.read_bytes(), mtime=0)) for p in files)})
PY
```

This measures all emitted client JS, not route transfer size. Also record browser
network requests before/after under the same cache conditions. There is no agreed
numeric bundle budget: report the delta explicitly, never invent a claim of savings.

**Verify:** baseline commands above exit 0; `git status --short` shows no unexpected
source changes from installation. Record unrelated warnings, not fixes. A failing
baseline blocks source migration until the operator resolves or clarifies it.

### 2. Strengthen characterization tests before changing transport

Refactor the existing inline `YT.Player` fake into
`app/src/e2e/fixtures/youtube.ts`. Keep tests using the real application and, after
migration, the real Video.js adapter. Fake only YouTube's public iframe API. Match
the actually used methods, getters, events, and object/positional source arguments;
derive upstream types once installed. Support deterministic readiness, buffering,
playing, errors, time, duration, volume/mute, source calls, and destruction.

The existing swap test records cue/load calls but never proves constructor count or
iframe identity. Add those assertions for both players. Add assertions for zero
playback before the initial gesture, both players starting, retry succeeding, and
buffering not dismissing the waiting room. Preserve the reload-shortcut case.
Use startup/overlay state rather than the seasonal `Let's go...` string as success
evidence. Keep real-YouTube smoke coverage separate from deterministic assertions.

**Verify:** `mise run //app:test:e2e` passes against the old integration for these
characterization cases. Do not add a new desired-behaviour test here and disguise
an existing failure as a migration regression. Record genuine baseline defects.

### 3. Introduce the Video.js element and migrate both callers

Add exact `10.9.0` versions of `@videojs/html` and `@videojs/youtube-video` to the
app's runtime dependencies and run `vp install`. Inspect installed exports and the
adapter paths linked above. If a version is unavailable, stop and re-specify against
the available stable version instead of assuming compatible internals.

Replace the internals of `ui/youtube.svelte` according to the ownership section.
Register only `@videojs/html/media/youtube-video`; no root player, skin, or provider
bundle imports. Use the exported `YouTubeVideoElement` type. Keep a stable element
per scene/music slot, initial `autoplay=false`, `controls=false`, inline playback,
and metadata preload. Apply source, volume, and mute before requesting playback.
Define stable engine options once; ensure preference updates do not write source.

On source change after start intent, set the new source first and explicitly call
the element's `play()`, which waits for its load. Guard against stale async callbacks
after teardown or a later source change. Use `loadedmetadata`/`loadcomplete` only
for readiness, never as proof of playing. Start/retry must work whether the event
arrives before or after the element/API is ready. Avoid unconditional playback in
reactive effects that also read preferences.

Update both parents to the native media contract. Set volume from persisted 0–100
preferences divided by 100; preserve independent mute/unmute without overwriting
stored volume. Handle scene error/rejection through existing UI fields and retain
the eight-second no-playing fallback. Handle audio promise rejection without an
unhandled rejection; do not invent a second waiting-room state machine.

Drive scene looping from `timeupdate`, the current source's duration, and the same
floored threshold. Reset stale duration on source changes. Use `currentTime` for
seek and resume on actual `ended` when necessary. Do not substitute `loop=true`
for the custom early loop. Keep the existing random offset formulas and live
station behaviour. If native seeking cannot meet the contract, STOP before adding
direct engine calls or a private protocol listener.

Size the custom-element host explicitly to fill the existing scene wrapper and
the 400×300 music box. Existing `[&_iframe]` selectors cannot be relied upon across
the custom element boundary. Keep whole-document fullscreen and the existing
responsive cover behaviour. Update test selectors to locate each host and its
iframe; do not expect the host ID to be copied onto the iframe.

**Verify:** root `vp check`, direct Svelte check, and `mise run //app:test:e2e` all
exit 0. Both slots retain player identity through source changes. The old package
still exists at this stage so no implementation evidence is destroyed prematurely.

### 4. Prove adapter-specific behaviour and measure the result

Extend `autoplay.spec.ts` with the acceptance matrix below. Exercise real adapter
polling against the controlled YouTube API's current-time getter; do not manufacture
`timeupdate` or private messages to make the integration appear functional. Exercise
cleanup by navigating away/unmounting through a browser test, recording destroy
calls and verifying that fake getter counts stop increasing afterward.

Test at 390×844, 844×390, and 1440×900; assert scene coverage and a music iframe of
at least 200×200. Add a Chromium assertion that the fullscreen target is
`document.documentElement` and exiting resets the UI. Check touched-file Tailwind
language server diagnostics. Record real Chromium and Safari/iOS startup, switching,
and fullscreen observations separately from simulated tests. If hardware is
unavailable, report that limitation; don't claim device parity.

Repeat the production build and size measurement. Confirm SSR renders without
browser-global exceptions and the server-imported URL helpers still work. Record
polling activity and any measurable regression with both media slots mounted.
Keep the results in `plans/002-videojs-validation.md` with command exits and test names.

**Verify:** `mise run //app:test:e2e` and `mise run //app:build` exit 0; every automated
matrix row passes; size measurements exist for both builds. STOP if ordinary source
changes rebuild either player or retry cannot recover after a transient failure.

### 5. Remove the old package and finish the full review

Remove `initPlayer`, `PlayerEvents`, event translation, and the private message
observer from `app/src/lib/youtube.ts`, retaining its URL/thumbnail helpers. Remove
the unused `PlayerState` enum after searching all callers. Remove the app's local
`youtube` dependency and delete `packages/youtube/` only now. Refresh `bun.lock`
with `vp install`; avoid unrelated dependency upgrades. Keep app barrel exports
correct and carry all needed coverage into the browser suite before deleting tests.

Review the complete resulting components for clear state ownership, precise event
names, cleanup, SSR safety, stale-source handling, and unnecessary flags/effects.
No legacy API compatibility facade, hidden player fork, or unnecessary abstraction
should remain. If nontrivial standalone logic was added, it must have focused tests.

**Verify:** all check/test/build commands above pass, using the final unit-suite
command instead of the removed package filter. The following commands return the
specified results:

```sh
# Expected: no matches (rg exit 1).
rg -n 'infoDelivery|createYouTubePlayer|initPlayer|PlayerEvents|YouTubePlayer|PlayerState' app/src --glob '!e2e/**'
# Expected: no matches (rg exit 1).
rg -n 'packages/youtube|"youtube"[[:space:]]*:' app/package.json bun.lock
# Expected: exit 0.
test ! -d packages/youtube
git diff --check
```

If the first search catches a legitimate library-derived type or a test fixture,
inspect the match; do not rename meaningful types merely to satisfy a search. The
required invariant is no legacy runtime/package reference or private progress path.
Inspect `git diff --name-only` and `git status --short` against Scope. Update the
index to DONE only when gates pass; otherwise record BLOCKED and the precise cause.

## Test plan / acceptance matrix

Use `app/src/e2e/autoplay.spec.ts` as the structural example (`page.addInitScript`,
public UI interactions, `expect.poll`). Keep all six existing behavioural scenarios.
Add cases as needed to cover each row; multiple assertions may share one scenario.

| Behaviour             | Required assertion                                                                                                      |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Initial preload       | Two measurable media hosts, no play calls before user input                                                             |
| Early gesture         | Delayed readiness still leads to playback on both slots without a second gesture                                        |
| Playing vs buffering  | Buffering/play leaves waiting room visible; scene `playing` dismisses it                                                |
| Blocked playback      | Resolved play with no playing reaches fallback by the existing eight-second deadline; retry then starts playback        |
| Failed initialization | Aborted API request shows retry; restoring the route plus retry recovers, with no unhandled rejection                   |
| Source replacement    | New scene and station play after start; exactly two initial YT constructors and no ordinary-swap destruction/recreation |
| Rapid changes         | A→B→C while readiness is delayed settles on C, with no stale seek or stale UI error                                     |
| Offsets               | Non-live start matches selected offset; live station has no randomized seek; engine options stay unchanged              |
| Loop boundary         | With duration 3600 and end offset -30: no seek at floored time 3570; seek to configured start at 3571                   |
| Loop reset            | A second source with different duration uses its own threshold; zero/unknown duration does not cause a loop             |
| Actual end            | Playback resumes at configured start after an ended event                                                               |
| Preferences           | Persisted non-default levels, zero, mute/unmute, and each channel remain independent across swaps                       |
| Cleanup               | Player destroy is observed and polling stops after unmount; delayed initialization cannot resurrect a player            |
| Layout/fullscreen     | Viewport matrix passes; music iframe stays ≥200×200; fullscreen targets the document                                    |
| SSR                   | Production build passes with custom-element imports absent from server URL-helper modules                               |

The fixture must support the actual adapter methods, including `addEventListener`,
volume/mute/rate getters, progress/duration getters, `getOption`, cue/load, seek, and
destroy. Emit ready asynchronously, and use controllable state instead of sleeps.
Tests must not replace the adapter or bypass the production integration component.

## Done criteria

- [x] Matching Video.js versions are locked; only the YouTube element entry point is imported.
- [ ] Existing behaviours and the acceptance matrix pass through the real adapter. _(All deterministic rows pass; the two real-YouTube smoke tests were not runnable in the execution sandbox.)_
- [x] Both player instances survive source swaps with no unexpected recreation.
- [x] No private `infoDelivery` consumer or old local `youtube` dependency remains.
- [x] Server URL/thumbnail helper contracts and stored preference format are unchanged.
- [ ] `vp check`, app checks, final unit suite, browser suite, build, and `git diff --check` exit 0. _(All exit 0 except the browser suite's two real-YouTube smoke tests, which need YouTube network access.)_
- [ ] Existing warnings are reported; no new touched-file/Tailwind warnings remain. _(No new lint/Svelte warnings; Tailwind language server diagnostics could not be collected.)_
- [x] Baseline/final client size and browser/device validation limits are recorded.
- [x] Complete resulting code reviewed for maintainability; modified files stay in scope.
- [x] `plans/README.md` status and execution evidence reflect actual results.

## STOP conditions

Stop and report evidence instead of weakening a requirement if:

- Baseline behaviour or relevant code has drifted, or unrelated baseline checks fail.
- Startup/retry requires private messages, a library fork, or direct YouTube engine
  event registration to recreate the old facade.
- Initial script-load failure cannot recover through public `load()`/`play()` and
  the existing retry action. Investigate and report upstream behaviour; no hidden remount loop.
- Changing ordinary source URLs recreates a player or cannot preserve playback/offsets.
- Preserving looping requires redefining signed offsets or changing source catalog data.
- SSR compatibility requires disabling SSR for the page or moving browser code into server utilities.
- A proposed fix needs out-of-scope files, a new dependency beyond the two adapters,
  or a verification command fails twice after a reasonable correction.

## Maintenance notes

Re-run playback regressions on Video.js upgrades, especially source lifecycle,
autoplay, and seeking. Keep the two dependencies on compatible matching releases.
The adapter owns 50ms polling for each player; do not add another application timer.
Engine settings can trigger player recreation, so reviewers should scrutinize any
future reactive `source.engine` changes. Source-swap and volume tests are especially
important because defaults can conceal regressions.

Deferred: correcting scene end-offset data/formulas, making station errors a new UI
feature, changing offscreen music-player policy, auditing catalog links, and cleaning
unrelated warnings. These are separate decisions, not prerequisites to write this plan.
