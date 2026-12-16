# Plan 002 execution evidence: Video.js YouTube migration

Executed 2026-12-16 on branch `claude/dazzling-fermi-yg8fss`, starting from `4b1fc60`.
This file records the commands that ran, their results, and what could not be verified.
No environment values or credentials are recorded.

## Execution environment and deviations

- **Drift check.** Since `976ec6f`, only dependency bumps (`app/package.json`, `bun.lock`)
  and `app/src/e2e/deadlinks.spec.ts` changed. The playback contract in the plan's excerpts
  was unchanged, so execution proceeded.
- **Toolchain.** No global `vp` or `mise` was available, and `mise.run` is blocked by the
  sandbox network policy. Each `mise` task was run as its underlying command, with
  `app/node_modules/.bin` on `PATH` (what the app `mise.toml` sets):
  - `//app:check`: `svelte-kit sync`, then `svelte-check ...`, then `vp check` in `app/`.
  - `//app:test:e2e`: `playwright test e2e/autoplay.spec.ts`.
  - `//app:build`: `vp build`.
- **Installation.** Dependencies were installed with `bun install --frozen-lockfile` (the
  `ci:install` task) using bun 1.4.4, then `vp install`. `vp install` downloaded bun 1.4.5
  per `devEngines`.
- **Browser binaries.** The project's Playwright 1.66 expects Chromium build 1259. The
  sandbox has build 1243 (Chrome for Testing 158), so tests ran with
  `PLAYWRIGHT_BROWSERS_PATH` pointing at symlinks to the preinstalled build. Nothing was
  downloaded.
- **PostHog.** SSR fetches visitor counts from `app.posthog.com`. That host is unresolvable
  here, so `/` returned HTTP 500 in dev and preview (CI can reach it). Local runs preloaded
  a scratch `fetch` shim (`node --import`, never committed) that answers PostHog API
  requests with an empty result.
- **Build environment.** Builds used placeholder `PUBLIC_PH_TOKEN`, `PH_API_KEY` and
  `PH_PROJECT_ID` values, as CI's check job does.
- **YouTube network.** `www.youtube.com` is blocked in this sandbox. The three
  real-YouTube smoke tests therefore cannot pass here. They are grouped separately from
  the deterministic tests.

## Step 1: baseline (old integration)

| Command                                            | Result                                                                                             |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `./node_modules/.bin/vp test packages/youtube/src` | Exit 0; 3 files, 3 tests passed                                                                    |
| `./node_modules/.bin/vp check` (root)              | Exit 0; 0 errors, 2 warnings (`scenes.remote.ts:54` unused `_`; `share.ts:13` template expression) |
| `svelte-kit sync && svelte-check ...` (app)        | Exit 0; 0 errors, 1 warning (`routes/+page.svelte:20` initial `data` capture)                      |
| `vp check` (app)                                   | Exit 0; 0 errors, the same 2 warnings                                                              |
| `playwright test --list e2e/autoplay.spec.ts`      | 6 tests                                                                                            |
| `playwright test e2e/autoplay.spec.ts --retries 0` | 2 passed; 3 failed only because `www.youtube.com` is blocked; 1 flaky (below)                      |
| `vp build` (app)                                   | Exit 0                                                                                             |
| Client JS size script (plan step 1)                | `{'files': 20, 'raw_bytes': 890413, 'gzip_bytes': 289277}`; a later rebuild gave 890414 / 289274   |

Baseline defect: the original source-swap test was flaky. Its station branch compared
against track id `X4VbdwhkE10`, which no longer exists in the catalog, so it always
selected Lofi Girl Radio. When the random initial station was already Lofi Girl, the swap
was a no-op and the test failed. It failed once in the first run and passed 4/4 with
`--repeat-each 4`. The rewritten test pins its scene and station through the `?v=` share
link, which removes the flake.

## Step 2: characterization against the old integration

The new shared fixture is `app/src/e2e/fixtures/youtube.ts`. It serves a deterministic fake
of YouTube's public iframe API as the `iframe_api` response, so the application's own loader
runs unmodified. It also fulfils embed iframes with an empty page and aborts thumbnails.

Run against the old package, 14 of the 20 non-real-YouTube cases passed. The 6 failures:

| Case                                         | Old result | Cause                                                                                                                                  |
| -------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Recovers from a failed iframe API request    | Failed     | **Genuine defect.** `loadYouTubeIframeApi` caches a promise that never settles after a script error, so retry can never create players |
| No player creation after removal during load | Failed     | **Genuine defect.** The old loader constructs players for hosts that were already removed (2 constructed)                              |
| Loop boundary; per-source duration           | Failed     | Adapter-specific. The old code read time from private `infoDelivery` messages and never polled public getters                          |
| Destroy and stop polling                     | Failed     | Same cause: no public-getter polling to observe stopping                                                                               |
| Resume after `ended`                         | Failed     | Seek observed; the old code relied on YouTube resuming after a seek and never called `playVideo`                                       |

Notes on this run:

- The recovery case was then a different variant (one API failure, then the Enter gesture).
  It was reworked after migration, as described under step 3.
- The scene-player-error case was added after migration and never ran against the old
  integration.
- Test changes made while characterizing were corrections to the tests themselves:
  - Wait for mount (the API request) before the first gesture.
  - Hold the blocked-playback assertion for six seconds.
  - Avoid collapsing an already-open genre accordion.
  - Clear the search field between scene changes.

## Step 3: migration

`@videojs/html` and `@videojs/youtube-video` were added at exact version 10.9.0, the latest
on npm. The `bun.lock` diff adds only those packages and their transitive dependencies.
Only `@videojs/html/media/youtube-video` is imported. Installed sources match the plan's
upstream notes:

- `load()` cues when `autoplay` is false.
- Engine-option changes rebuild the player.
- `play()` awaits load completion only.
- `playing` is emitted on state 1.
- Polling runs every 50 ms.
- Failed `loadScript` requests are evicted, so they can be retried.

`ui/youtube.svelte` owns one `<youtube-video>` per slot, with fixed `engine.youtube`
(`disablekb: 1`) and a watch URL whose `t` carries the whole-second start offset. It
re-applies volume and mute on `loadedmetadata`, because the adapter re-reads player volume
at load. It also owns the start-event subscription and stale-request guarding. When the
element reports an `error`, start and retry call the public `load()` before `play()`.

The parents keep their existing responsibilities:

- `video-player.svelte` keeps the offset formulas, floored loop threshold, `ended` resume,
  error UI and document fullscreen.
- `audio-player.svelte` keeps the live/non-live offsets.

`youtube-elements.d.ts` was not needed: `svelte-check` accepts the tag with no errors.

Behaviour differences, all intentional:

1. Start and retry reload a source whose last load failed. As a result, the first gesture
   now recovers from a transient API failure instead of waiting on a promise that never
   settles.
2. After `ended`, the scene seeks to its start offset and explicitly calls `play()`.
3. Muting uses YouTube's `mute()`/`unMute()` instead of `setVolume(0)`. Stored 0–100
   preferences are unchanged.
4. Embed iframes are created at mount, before the API script loads; previously the API
   created them.
5. Start offsets are passed as whole seconds through `t`; previously fractional values
   reached `cueVideoById`.

Test changes made after migration:

- **Recovery case.** It now fails the API once at page load, waits for the retry state,
  then clicks Try again. The earlier variant was timing-dependent: whether Enter triggered
  a reload depended on whether the first failure had already happened.
- **"Shows a retry state".** Its `toBeHidden({ timeout: 6000 })` step only passed by racing
  the error. With a mounted page, the gesture's reload fails within milliseconds, so the
  test now waits for mount and asserts the retry state appears within the fallback
  deadline.
- **Real-YouTube "first start gesture" smoke test.** It now waits for mount and asserts the
  waiting room is dismissed. Its old "iframe visible" check proved nothing once the iframe
  existed before the API loaded.
- **Duplicate retry button.** The waiting room's `{#key}` transition briefly renders two
  "Try again" buttons, so tests target the last one.

## Step 4: acceptance matrix (final run)

Command: `playwright test e2e/autoplay.spec.ts --workers 2` (project retries = 1).
Result: **22 passed, 2 failed**. The two failures are the real-YouTube smoke tests, which
time out at the waiting room because `www.youtube.com` is blocked here. Before the last
smoke-test edit, the deterministic group also passed with `--retries 0 --repeat-each 2`
(40/40).

| Matrix row            | Test (`autoplay.spec.ts`)                                                                                                                                                            | Result                                          |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| Initial preload       | preloads both players without playing before the first gesture                                                                                                                       | Pass                                            |
| Early gesture         | plays both slots from an early gesture once the API is ready                                                                                                                         | Pass                                            |
| Playing vs buffering  | keeps the waiting room up while buffering and dismisses it when the scene plays                                                                                                      | Pass                                            |
| Blocked playback      | falls back to retry when playback never starts, and retry recovers                                                                                                                   | Pass                                            |
| Failed initialization | recovers from a failed iframe API request through retry (no page errors)                                                                                                             | Pass                                            |
| Scene player error    | shows retry for a scene player error and reloads the source on retry                                                                                                                 | Pass                                            |
| Source replacement    | plays replacement scene and station videos without rebuilding the players                                                                                                            | Pass (2 constructors, 0 destroys, same iframes) |
| Rapid changes         | settles on the latest scene after rapid changes while the new source is loading                                                                                                      | Pass                                            |
| Offsets               | starts non-live sources at the selected offset and live stations at the live edge                                                                                                    | Pass (930 / 900 / none; embed params unchanged) |
| Loop boundary         | loops the scene at the floored end-offset boundary                                                                                                                                   | Pass (no seek at 3570.9; seek to 30 at 3571)    |
| Loop reset            | uses each source duration for looping and ignores unknown durations                                                                                                                  | Pass                                            |
| Actual end            | resumes the scene from its start offset after it ends                                                                                                                                | Pass                                            |
| Preferences           | keeps scene and music volume preferences independent across swaps                                                                                                                    | Pass                                            |
| Cleanup               | destroys players and stops polling when the media elements are removed; does not create players after removal while the API is still loading                                         | Pass                                            |
| Layout                | covers the 390x844 / 844x390 / 1440x900 viewport and keeps music measurable                                                                                                          | Pass                                            |
| Fullscreen            | toggles fullscreen on the whole document (headless Chromium)                                                                                                                         | Pass                                            |
| Existing scenarios    | does not treat browser reload shortcuts as a playback start gesture; shows a retry state if playback does not start after the gesture; keeps the audio iframe measurable for YouTube | Pass                                            |
| Real YouTube          | starts the scene after the explicit start gesture when autoplay is blocked; uses the first start gesture once the YouTube player becomes ready                                       | **Not verifiable here** (network)               |

Two rows were interpreted rather than run exactly as worded:

- **Rapid changes.** The waiting-room overlay covers the scene controls until playback
  starts, so A→B→C runs after start while the fake holds the new source's cue response.
- **Cleanup.** There is no in-app route that unmounts the players, and SvelteKit performs a
  full navigation for unknown routes. The test therefore removes the media hosts from the
  DOM, which triggers the same `disconnectedCallback` destruction path as a Svelte unmount.
  The component's own `onMount` listener cleanup is not asserted directly.

## Step 5: removal and final gates

| Command                                                                                                                       | Result                                                                                                                                                                                            |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vp install`, then `bun install --frozen-lockfile`                                                                            | Exit 0; no changes after refresh                                                                                                                                                                  |
| `./node_modules/.bin/vp check` (root)                                                                                         | Exit 0; 0 errors, the 2 baseline warnings                                                                                                                                                         |
| `svelte-kit sync && svelte-check ...` (app)                                                                                   | Exit 0; 0 errors, the 1 baseline warning                                                                                                                                                          |
| `vp check` (app)                                                                                                              | Exit 0; 0 errors, the 2 baseline warnings                                                                                                                                                         |
| `vp test --exclude 'app/src/e2e/**' --passWithNoTests`                                                                        | Exit 0; no unit tests remain. No standalone helper was added                                                                                                                                      |
| `playwright test --list e2e/autoplay.spec.ts`                                                                                 | 24 tests                                                                                                                                                                                          |
| `vp build` (app)                                                                                                              | Exit 0                                                                                                                                                                                            |
| `rg -n 'infoDelivery\|createYouTubePlayer\|initPlayer\|PlayerEvents\|YouTubePlayer\|PlayerState' app/src --glob '!**/e2e/**'` | Exit 1 (no matches). The plan's glob `'!e2e/**'` does not exclude `app/src/e2e`; under it, the only matches are a library-derived type alias in the fixture and YouTube's public `getPlayerState` |
| `rg -n 'packages/youtube\|"youtube"[[:space:]]*:' app/package.json bun.lock`                                                  | Exit 1 (no matches)                                                                                                                                                                               |
| `test ! -d packages/youtube`                                                                                                  | Exit 0                                                                                                                                                                                            |
| `git diff --check`                                                                                                            | Exit 0                                                                                                                                                                                            |

Changed paths are all within scope: `app/package.json`, `bun.lock`, the three components
plus the `ui/index.ts` barrel, `lib/youtube.ts`, `lib/enums.ts` (`PlayerState` removed),
the e2e spec and new fixture, `packages/youtube/` (deleted), and these plan files.

## Size, requests, SSR and polling

| Measurement                                                                    | Before                   | After                       | Delta            |
| ------------------------------------------------------------------------------ | ------------------------ | --------------------------- | ---------------- |
| All emitted client JS (plan script)                                            | 890,413 raw / 289,277 gz | 912,170 raw / 296,581 gz    | +21,757 / +7,304 |
| JS requested on a shared-link load (`vp preview`, cold cache, 18 scripts each) | 829,554 raw / 270,565 gz | 851,311 raw / 277,784 gz    | +21,757 / +7,219 |
| YouTube requests on that load (YouTube aborted)                                | `iframe_api` ×1          | `iframe_api` ×1, `embed` ×2 | +2 iframe loads  |

The application is larger; there is no bundle-size saving.

- **SSR.** Production preview returned 200 for `/` and for a shared link, with no server
  errors. The server-side URL helpers, now bundled in the `schema` chunk, contain no
  Video.js references; the custom element appears only in the server UI barrel chunk.
- **Polling.** Each mounted player's adapter polls four public getters every 50 ms, roughly
  40 polls per second with both slots. The old integration relied on messages that
  YouTube pushes. Polling stopping after removal is asserted. No CPU profile was taken, so
  no performance regression is claimed or ruled out.

## Not verified

- The two real-YouTube smoke tests. They need network access to YouTube; run CI or a
  network-enabled machine.
- Real-device startup, switching and fullscreen in Chromium, Safari and iOS. No hardware
  or YouTube access was available, and device parity is not claimed.
- Tailwind language server diagnostics. `@tailwindcss/language-server` 0.16.0 was driven
  headlessly, but it published no diagnostics even for a control file with deliberately
  conflicting classes, so the harness did not attach to the Tailwind v4 project. The
  touched files compile in the production build and pass `vp fmt` class sorting.
- `vp env doctor`: not run, because the global CLI is unavailable, as during planning.
