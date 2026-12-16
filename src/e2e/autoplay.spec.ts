import { expect, test, type Page } from '@playwright/test';

import {
	audibleVolume,
	callsOf,
	currentSource,
	installFakeYouTube,
	type Slot
} from './fixtures/youtube';

test.use({
	launchOptions: {
		args: [
			'--autoplay-policy=user-gesture-required',
			'--disable-features=PreloadMediaEngagementData,MediaEngagementBypassAutoplayPolicies'
		]
	}
});

const START_PROMPT = 'Press any key or click anywhere to begin';
const RETRY_PROMPT = 'Playback needs another tap.';
const SEARCH_PLACEHOLDER = 'Search over 200+ countries and cities worldwide';

/** Scenes and stations from the catalog with known offsets and liveness. */
const PARIS_DRIVE = { name: 'Paris', videoId: 'lN43inpI2lk', start: 30 };
const PARIS_WALK = { name: 'Paris', videoId: '3j-AVL3Pr3w', start: 30 };
const MEXICO_CITY = { name: 'Mexico City', videoId: 'UDFaRy9UH4Q', start: 30 };
const RELAXING_JAZZ = { genre: 'Jazz', trackId: '4Xg_UyrmLCk', name: /^Rainy Day Coffee Shop/ };
const LOFI_GIRL = { genre: 'Lofi', trackId: 'rFZHOHl-L8A', name: /^Lofi Girl Radio/ };
const BOLLYWOOD_LOFI = { genre: 'Lofi', trackId: 'KRA26LhuTP4', name: /^Best of Bollywood/ };

/** `Math.random()` value used for predictable start offsets. */
const RANDOM = 0.5;
/** Paris drive: random(30, 30 + 1800) at 0.5. */
const SCENE_START = 930;
/** Non-live station: random(0, 1800) at 0.5. */
const STATION_START = 900;
/** Existing no-playing fallback in `playback-events.ts`. */
const PLAYBACK_FALLBACK_MS = 8000;

function sharedUrl(videoId: string, trackId: string) {
	return `/?v=${btoa(`${videoId}:${trackId}`)}`;
}

function waitingRoom(page: Page) {
	return page.locator('.fixed.inset-0.z-50');
}

/** The waiting room's retry action; the outgoing copy can linger during its transition. */
function retryButton(page: Page) {
	return page.getByRole('button', { name: 'Try again' }).last();
}

function slotFrame(page: Page, slot: Slot) {
	return page.locator(`youtube-video#${slot} iframe`);
}

/** Opens a shared scene/station link and waits until the players have mounted. */
async function openPinned(
	page: Page,
	videoId = PARIS_DRIVE.videoId,
	trackId = RELAXING_JAZZ.trackId
) {
	const apiRequested = page.waitForRequest('https://www.youtube.com/iframe_api');
	await page.goto(sharedUrl(videoId, trackId));
	await apiRequested;
	await expect(page.getByText(START_PROMPT)).toBeVisible();
}

async function changeScene(page: Page, scene: { name: string; videoId: string }) {
	await page.getByRole('button', { name: 'Change' }).first().click();
	const search = page.getByPlaceholder(SEARCH_PLACEHOLDER);
	await search.clear();
	await search.pressSequentially(scene.name);
	await page.locator('button', { has: page.locator(`img[src*="${scene.videoId}"]`) }).click();
}

async function changeStation(page: Page, station: { genre: string; name: RegExp }) {
	await page.getByRole('button', { name: 'Change' }).nth(1).click();
	const option = page.getByRole('button', { name: station.name });
	const genre = page.getByRole('button', { name: station.genre, exact: true });
	if ((await genre.getAttribute('aria-expanded')) !== 'true') await genre.click();
	await option.click();
}

function trackPageErrors(page: Page) {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	return errors;
}

test.describe('with the real YouTube iframe API', () => {
	test('starts the scene after the explicit start gesture when autoplay is blocked', async ({
		page
	}) => {
		await page.goto('/');

		await expect(page.getByText(START_PROMPT)).toBeVisible();

		await page.keyboard.press('Enter');

		await expect(waitingRoom(page)).toBeHidden({ timeout: 15000 });
		await expect(slotFrame(page, 'video')).toBeVisible();
	});

	test('uses the first start gesture once the YouTube player becomes ready', async ({ page }) => {
		let interceptedPlayerApi = false;
		let sawRetry = false;

		await page.route('https://www.youtube.com/iframe_api', async (route) => {
			interceptedPlayerApi = true;
			await new Promise((resolve) => setTimeout(resolve, 1000));
			await route.continue();
		});

		const apiRequested = page.waitForRequest('https://www.youtube.com/iframe_api');
		await page.goto('/');
		await apiRequested;
		void page
			.getByText(RETRY_PROMPT)
			.waitFor({ state: 'visible', timeout: 7000 })
			.then(
				() => {
					sawRetry = true;
				},
				() => {}
			);
		await page.keyboard.press('Enter');

		await expect(waitingRoom(page)).toBeHidden({ timeout: 15000 });
		await expect(slotFrame(page, 'video')).toBeVisible();
		expect(interceptedPlayerApi).toBe(true);
		expect(sawRetry).toBe(false);
	});

	test('keeps the audio iframe measurable for YouTube', async ({ page }) => {
		await page.goto('/');

		const audioBox = await slotFrame(page, 'audio').boundingBox();

		expect(audioBox?.width).toBeGreaterThanOrEqual(200);
		expect(audioBox?.height).toBeGreaterThanOrEqual(200);
	});
});

test('shows a retry state if playback does not start after the gesture', async ({ page }) => {
	await page.route('https://www.youtube.com/**', (route) => route.abort());
	const apiRequested = page.waitForRequest('https://www.youtube.com/iframe_api');

	await page.goto('/');
	await apiRequested;
	await page.keyboard.press('Enter');

	await expect(page.getByText(START_PROMPT)).toBeHidden();
	await expect(page.getByText(RETRY_PROMPT).last()).toBeVisible({
		timeout: PLAYBACK_FALLBACK_MS + 2000
	});
	await expect(retryButton(page)).toBeVisible();
});

test('does not treat browser reload shortcuts as a playback start gesture', async ({ page }) => {
	await page.route('https://www.youtube.com/**', (route) => route.abort());

	await page.goto('/');
	await page.evaluate(() => {
		document.dispatchEvent(new KeyboardEvent('keyup', { key: 'r', metaKey: true, bubbles: true }));
	});

	await expect(page.getByText(START_PROMPT)).toBeVisible();
	await expect(page.getByText("Let's go...")).toBeHidden();
	await expect(page.getByText(RETRY_PROMPT)).toBeHidden();
});

test.describe('with a controlled YouTube iframe API', () => {
	test('preloads both players without playing before the first gesture', async ({ page }) => {
		const youtube = await installFakeYouTube(page);

		await openPinned(page);
		await expect.poll(async () => (await youtube.snapshot()).ready).toBe(2);

		const snapshot = await youtube.snapshot();
		expect(snapshot.constructed).toBe(2);
		expect(callsOf(snapshot, 'video', 'playVideo')).toHaveLength(0);
		expect(callsOf(snapshot, 'audio', 'playVideo')).toHaveLength(0);
		expect(snapshot.calls.filter(({ method }) => method === 'loadVideoById')).toHaveLength(0);
		expect(currentSource(snapshot, 'video')?.videoId).toBe(PARIS_DRIVE.videoId);
		expect(currentSource(snapshot, 'audio')?.videoId).toBe(RELAXING_JAZZ.trackId);
		await expect(waitingRoom(page)).toBeVisible();
	});

	test('plays both slots from an early gesture once the API is ready', async ({ page }) => {
		const youtube = await installFakeYouTube(page);
		youtube.holdApi();

		await openPinned(page);
		await page.keyboard.press('Enter');
		await page.waitForTimeout(500);
		youtube.releaseApi();

		await expect(waitingRoom(page)).toBeHidden();
		await expect(page.getByText(RETRY_PROMPT)).toBeHidden();
		const snapshot = await youtube.snapshot();
		expect(callsOf(snapshot, 'video', 'playVideo').length).toBeGreaterThan(0);
		expect(callsOf(snapshot, 'audio', 'playVideo').length).toBeGreaterThan(0);
	});

	test('keeps the waiting room up while buffering and dismisses it when the scene plays', async ({
		page
	}) => {
		const youtube = await installFakeYouTube(page, { playBehavior: 'buffer' });

		await openPinned(page);
		await expect.poll(async () => (await youtube.snapshot()).ready).toBe(2);
		await page.keyboard.press('Enter');

		await expect
			.poll(async () => callsOf(await youtube.snapshot(), 'video', 'playVideo').length)
			.toBeGreaterThan(0);
		await page.waitForTimeout(500);
		await expect(waitingRoom(page)).toBeVisible();
		await expect(page.getByText(RETRY_PROMPT)).toBeHidden();

		await youtube.setState('video', 1);
		await expect(waitingRoom(page)).toBeHidden();
	});

	test('falls back to retry when playback never starts, and retry recovers', async ({ page }) => {
		const youtube = await installFakeYouTube(page, { playBehavior: 'none' });

		await openPinned(page);
		await expect.poll(async () => (await youtube.snapshot()).ready).toBe(2);
		await page.keyboard.press('Enter');

		await page.waitForTimeout(PLAYBACK_FALLBACK_MS - 2000);
		await expect(page.getByText(RETRY_PROMPT)).toBeHidden();
		await expect(page.getByText(RETRY_PROMPT)).toBeVisible({ timeout: 4000 });

		await youtube.setPlayBehavior('play');
		await retryButton(page).click();
		await expect(waitingRoom(page)).toBeHidden();
	});

	test('recovers from a failed iframe API request through retry', async ({ page }) => {
		const errors = trackPageErrors(page);
		const youtube = await installFakeYouTube(page);
		youtube.failApi(1);

		await page.goto(sharedUrl(PARIS_DRIVE.videoId, RELAXING_JAZZ.trackId));
		await expect(retryButton(page)).toBeVisible();
		expect((await youtube.snapshot()).constructed).toBe(0);

		await retryButton(page).click();
		await expect(waitingRoom(page)).toBeHidden();

		const snapshot = await youtube.snapshot();
		expect(snapshot.constructed).toBe(2);
		expect(callsOf(snapshot, 'audio', 'playVideo').length).toBeGreaterThan(0);
		expect(errors).toEqual([]);
	});

	test('shows retry for a scene player error and reloads the source on retry', async ({ page }) => {
		const youtube = await installFakeYouTube(page);

		await openPinned(page);
		await expect.poll(async () => (await youtube.snapshot()).ready).toBe(2);
		await youtube.emitError('video', 150);
		await expect(retryButton(page)).toBeVisible();

		await retryButton(page).click();
		await expect(waitingRoom(page)).toBeHidden();
		const snapshot = await youtube.snapshot();
		expect(currentSource(snapshot, 'video')).toMatchObject({
			via: 'cue',
			videoId: PARIS_DRIVE.videoId
		});
		expect(snapshot.constructed).toBe(2);
	});

	test('plays replacement scene and station videos without rebuilding the players', async ({
		page
	}) => {
		const youtube = await installFakeYouTube(page);

		await openPinned(page);
		await expect.poll(async () => (await youtube.snapshot()).ready).toBe(2);
		await page.keyboard.press('Enter');
		await expect(waitingRoom(page)).toBeHidden();
		const initial = await youtube.snapshot();

		await changeScene(page, PARIS_WALK);
		await expect
			.poll(async () => currentSource(await youtube.snapshot(), 'video')?.videoId)
			.toBe(PARIS_WALK.videoId);
		await expect
			.poll(async () => callsOf(await youtube.snapshot(), 'video', 'playVideo').length)
			.toBeGreaterThan(callsOf(initial, 'video', 'playVideo').length);

		await changeStation(page, LOFI_GIRL);
		await expect
			.poll(async () => currentSource(await youtube.snapshot(), 'audio')?.videoId)
			.toBe(LOFI_GIRL.trackId);
		await expect
			.poll(async () => callsOf(await youtube.snapshot(), 'audio', 'playVideo').length)
			.toBeGreaterThan(callsOf(initial, 'audio', 'playVideo').length);

		const snapshot = await youtube.snapshot();
		expect(snapshot.constructed).toBe(2);
		expect(snapshot.destroyed).toEqual([]);
		expect(snapshot.instance).toEqual(initial.instance);
		await expect(slotFrame(page, 'video')).toHaveAttribute(
			'data-fake-youtube-instance',
			String(initial.instance.video)
		);
		await expect(slotFrame(page, 'audio')).toHaveAttribute(
			'data-fake-youtube-instance',
			String(initial.instance.audio)
		);
	});

	test('settles on the latest scene after rapid changes while the new source is loading', async ({
		page
	}) => {
		const youtube = await installFakeYouTube(page);

		await openPinned(page);
		await page.keyboard.press('Enter');
		await expect(waitingRoom(page)).toBeHidden();

		await youtube.holdCues(true);
		await changeScene(page, PARIS_WALK);
		await changeScene(page, MEXICO_CITY);
		await youtube.holdCues(false);

		await expect
			.poll(async () => currentSource(await youtube.snapshot(), 'video')?.videoId)
			.toBe(MEXICO_CITY.videoId);
		const played = callsOf(await youtube.snapshot(), 'video', 'playVideo').length;
		await youtube.setState('video', 1);
		await page.waitForTimeout(500);

		const snapshot = await youtube.snapshot();
		expect(currentSource(snapshot, 'video')?.videoId).toBe(MEXICO_CITY.videoId);
		expect(callsOf(snapshot, 'video', 'playVideo').length).toBeGreaterThanOrEqual(played);
		expect(callsOf(snapshot, 'video', 'seekTo')).toEqual([]);
		expect(snapshot.constructed).toBe(2);
		await expect(waitingRoom(page)).toBeHidden();
		await expect(page.getByText(RETRY_PROMPT)).toBeHidden();
	});

	test('starts non-live sources at the selected offset and live stations at the live edge', async ({
		page
	}) => {
		const youtube = await installFakeYouTube(page, { random: RANDOM });

		await openPinned(page);
		await expect.poll(async () => (await youtube.snapshot()).ready).toBe(2);
		const initial = await youtube.snapshot();
		expect(currentSource(initial, 'video')?.startSeconds).toBe(SCENE_START);
		expect(currentSource(initial, 'audio')?.startSeconds).toBe(STATION_START);

		await page.keyboard.press('Enter');
		await expect(waitingRoom(page)).toBeHidden();

		await changeStation(page, LOFI_GIRL);
		await expect
			.poll(async () => currentSource(await youtube.snapshot(), 'audio')?.videoId)
			.toBe(LOFI_GIRL.trackId);
		const live = await youtube.snapshot();
		expect(currentSource(live, 'audio')?.startSeconds ?? null).toBeNull();
		expect(callsOf(live, 'audio', 'seekTo')).toEqual([]);

		await changeStation(page, BOLLYWOOD_LOFI);
		await expect
			.poll(async () => currentSource(await youtube.snapshot(), 'audio')?.videoId)
			.toBe(BOLLYWOOD_LOFI.trackId);
		const nonLive = await youtube.snapshot();
		expect(currentSource(nonLive, 'audio')?.startSeconds).toBe(STATION_START);
		expect(nonLive.constructed).toBe(2);
		expect(
			nonLive.sources.filter(({ via }) => via === 'embed').map(({ embedParams }) => embedParams)
		).toEqual(
			initial.sources.filter(({ via }) => via === 'embed').map(({ embedParams }) => embedParams)
		);
	});

	test('loops the scene at the floored end-offset boundary', async ({ page }) => {
		const youtube = await installFakeYouTube(page, {
			durations: { [PARIS_DRIVE.videoId]: 3600 }
		});

		await openPinned(page);
		await page.keyboard.press('Enter');
		await expect(waitingRoom(page)).toBeHidden();

		await youtube.setTime('video', 3570.9);
		await youtube.waitForPolls('video');
		expect(callsOf(await youtube.snapshot(), 'video', 'seekTo')).toEqual([]);

		await youtube.setTime('video', 3571);
		await expect
			.poll(async () =>
				callsOf(await youtube.snapshot(), 'video', 'seekTo').map(({ args }) => args)
			)
			.toEqual([[PARIS_DRIVE.start, true]]);
	});

	test('uses each source duration for looping and ignores unknown durations', async ({ page }) => {
		const youtube = await installFakeYouTube(page, {
			durations: {
				[PARIS_DRIVE.videoId]: 3600,
				[PARIS_WALK.videoId]: 1800,
				[MEXICO_CITY.videoId]: 0
			}
		});

		await openPinned(page);
		await page.keyboard.press('Enter');
		await expect(waitingRoom(page)).toBeHidden();

		await changeScene(page, PARIS_WALK);
		await expect
			.poll(async () => currentSource(await youtube.snapshot(), 'video')?.videoId)
			.toBe(PARIS_WALK.videoId);
		await youtube.setTime('video', 1770);
		await youtube.waitForPolls('video');
		expect(callsOf(await youtube.snapshot(), 'video', 'seekTo')).toEqual([]);

		await youtube.setTime('video', 1771);
		await expect
			.poll(async () =>
				callsOf(await youtube.snapshot(), 'video', 'seekTo').map(({ args }) => args)
			)
			.toEqual([[PARIS_WALK.start, true]]);

		await changeScene(page, MEXICO_CITY);
		await expect
			.poll(async () => currentSource(await youtube.snapshot(), 'video')?.videoId)
			.toBe(MEXICO_CITY.videoId);
		await youtube.setTime('video', 5000);
		await youtube.waitForPolls('video');
		expect(callsOf(await youtube.snapshot(), 'video', 'seekTo')).toHaveLength(1);
	});

	test('resumes the scene from its start offset after it ends', async ({ page }) => {
		const youtube = await installFakeYouTube(page);

		await openPinned(page);
		await page.keyboard.press('Enter');
		await expect(waitingRoom(page)).toBeHidden();
		const before = callsOf(await youtube.snapshot(), 'video', 'playVideo').length;

		await youtube.setState('video', 0);

		await expect
			.poll(async () =>
				callsOf(await youtube.snapshot(), 'video', 'seekTo').map(({ args }) => args)
			)
			.toEqual([[PARIS_DRIVE.start, true]]);
		await expect
			.poll(async () => callsOf(await youtube.snapshot(), 'video', 'playVideo').length)
			.toBeGreaterThan(before);
	});

	test('keeps scene and music volume preferences independent across swaps', async ({ page }) => {
		await page.addInitScript(() => {
			if (sessionStorage.getItem('seeded')) return;
			sessionStorage.setItem('seeded', '1');
			localStorage.setItem(
				'preferences',
				JSON.stringify({
					preserveAudio: false,
					theme: 'system',
					musicVolume: 70,
					sceneVolume: 0,
					muteMusic: false,
					muteScene: false
				})
			);
		});
		const youtube = await installFakeYouTube(page);
		const storedPreferences = () =>
			page.evaluate(() => JSON.parse(localStorage.getItem('preferences') ?? '{}'));

		await openPinned(page);
		await page.keyboard.press('Enter');
		await expect(waitingRoom(page)).toBeHidden();

		await expect.poll(async () => audibleVolume(await youtube.snapshot(), 'video')).toBe(0);
		await expect.poll(async () => audibleVolume(await youtube.snapshot(), 'audio')).toBe(70);

		await changeScene(page, PARIS_WALK);
		await changeStation(page, LOFI_GIRL);
		await expect
			.poll(async () => currentSource(await youtube.snapshot(), 'audio')?.videoId)
			.toBe(LOFI_GIRL.trackId);
		await page.waitForTimeout(300);
		expect(audibleVolume(await youtube.snapshot(), 'video')).toBe(0);
		expect(audibleVolume(await youtube.snapshot(), 'audio')).toBe(70);

		await page.locator('button[data-muted]').click();
		await expect.poll(async () => audibleVolume(await youtube.snapshot(), 'audio')).toBe(0);
		expect(audibleVolume(await youtube.snapshot(), 'video')).toBe(0);
		expect(await storedPreferences()).toMatchObject({ musicVolume: 70, muteMusic: true });

		await page.locator('button[data-muted]').click();
		await expect.poll(async () => audibleVolume(await youtube.snapshot(), 'audio')).toBe(70);
		expect(await storedPreferences()).toMatchObject({
			musicVolume: 70,
			sceneVolume: 0,
			muteMusic: false
		});
	});

	test('destroys players and stops polling when the media elements are removed', async ({
		page
	}) => {
		const youtube = await installFakeYouTube(page);

		await openPinned(page);
		await page.keyboard.press('Enter');
		await expect(waitingRoom(page)).toBeHidden();
		await youtube.waitForPolls('video');

		await page.evaluate(() => {
			for (const id of ['video', 'audio']) document.getElementById(id)?.remove();
		});

		await expect
			.poll(async () => (await youtube.snapshot()).destroyed.toSorted())
			.toEqual(['audio', 'video']);
		const stopped = (await youtube.snapshot()).pollReads;
		await page.waitForTimeout(300);
		expect((await youtube.snapshot()).pollReads).toEqual(stopped);
	});

	test('does not create players after removal while the API is still loading', async ({ page }) => {
		const youtube = await installFakeYouTube(page);
		youtube.holdApi();

		await openPinned(page);
		await page.evaluate(() => {
			for (const id of ['video', 'audio']) document.getElementById(id)?.remove();
		});
		youtube.releaseApi();

		await page.waitForFunction(() => window.__fakeYouTube !== undefined);
		await page.waitForTimeout(300);
		expect((await youtube.snapshot()).constructed).toBe(0);
	});

	for (const viewport of [
		{ width: 390, height: 844 },
		{ width: 844, height: 390 },
		{ width: 1440, height: 900 }
	]) {
		test(`covers the ${viewport.width}x${viewport.height} viewport and keeps music measurable`, async ({
			page
		}) => {
			await page.setViewportSize(viewport);
			const youtube = await installFakeYouTube(page);

			await openPinned(page);
			await expect.poll(async () => (await youtube.snapshot()).ready).toBe(2);

			const scene = await slotFrame(page, 'video').boundingBox();
			expect(scene).not.toBeNull();
			expect(scene!.x).toBeLessThanOrEqual(0);
			expect(scene!.y).toBeLessThanOrEqual(0);
			expect(scene!.x + scene!.width).toBeGreaterThanOrEqual(viewport.width);
			expect(scene!.y + scene!.height).toBeGreaterThanOrEqual(viewport.height);

			const music = await slotFrame(page, 'audio').boundingBox();
			expect(music?.width).toBeGreaterThanOrEqual(200);
			expect(music?.height).toBeGreaterThanOrEqual(200);
		});
	}

	test('toggles fullscreen on the whole document', async ({ page }) => {
		const youtube = await installFakeYouTube(page);

		await openPinned(page);
		await page.keyboard.press('Enter');
		await expect(waitingRoom(page)).toBeHidden();
		expect((await youtube.snapshot()).constructed).toBe(2);

		const toggle = page.locator('button.top-28');
		await toggle.click();
		await expect
			.poll(() => page.evaluate(() => document.fullscreenElement === document.documentElement))
			.toBe(true);
		await expect(page.locator('div.fullscreen')).toHaveCount(1);

		await page.evaluate(() => document.exitFullscreen());
		await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
		await expect(page.locator('div.fullscreen')).toHaveCount(0);
	});
});
