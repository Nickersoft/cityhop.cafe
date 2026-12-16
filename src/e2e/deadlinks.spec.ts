import { expect, test, type APIRequestContext } from '@playwright/test';

import { stations } from '#server/data/stations';
import { scenes } from '#server/data/scenes';

/**
 * Asks YouTube's oEmbed endpoint whether a video can still be embedded.
 *
 * Scraping the watch page is unreliable: rate-limited clients are redirected to a
 * CAPTCHA page that contains none of the "unavailable" phrases, so dead videos pass.
 *
 * @returns The HTTP status: 200 when embeddable; 401/403/404 when removed, private or
 *   embedding is disabled; anything else (e.g. 429) means YouTube refused to answer.
 */
async function fetchVideoStatus(request: APIRequestContext, videoID: string): Promise<number> {
	const videoURL = `https://www.youtube.com/watch?v=${videoID}`;
	const response = await request.get('https://www.youtube.com/oembed', {
		params: { url: videoURL, format: 'json' }
	});

	return response.status();
}

test.describe('Validate station links', () => {
	test.describe.configure({ mode: 'parallel' });

	for (const station of stations) {
		const videoID = station.trackID as string;

		test(`Check station ${station.name} (${videoID})`, async ({ request }) => {
			const status = await fetchVideoStatus(request, videoID);
			expect(status, `Video unavailable for station ${station.name} (${videoID})`).toBe(200);
		});
	}
});

test.describe('Validate scene links', () => {
	test.describe.configure({ mode: 'parallel' });

	for (const scene of scenes) {
		const videoID = scene.videoID as string;

		test(`Check scene ${scene.name} (${videoID})`, async ({ request }) => {
			const status = await fetchVideoStatus(request, videoID);
			expect(status, `Video unavailable for scene ${scene.name} (${videoID})`).toBe(200);
		});
	}
});
