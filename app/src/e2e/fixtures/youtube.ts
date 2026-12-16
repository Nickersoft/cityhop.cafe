import type { Page, Route } from '@playwright/test';
import type { YouTubeApi } from '@videojs/youtube-video';

type PlayerOptions = ConstructorParameters<YouTubeApi['Player']>[1];
type PlayerEvents = NonNullable<PlayerOptions['events']>;

/** Media slot ids rendered by the application. */
export type Slot = 'video' | 'audio';

/** What a fake player does when `playVideo()` is called. */
export type PlayBehavior = 'play' | 'buffer' | 'none';

/** A source the fake player was asked to show, either through the embed URL or a cue/load call. */
export interface SourceRecord {
	player: string;
	instance: number;
	via: 'embed' | 'cue' | 'load';
	videoId: string;
	startSeconds: number | null;
	embedParams: Record<string, string> | null;
}

/** A recorded call on a fake player. */
export interface CallRecord {
	player: string;
	instance: number;
	method: string;
	args: unknown[];
}

/** Serialisable snapshot of the fake YouTube API state, read from the page. */
export interface FakeYouTubeSnapshot {
	constructed: number;
	ready: number;
	destroyed: string[];
	sources: SourceRecord[];
	calls: CallRecord[];
	pollReads: Record<string, number>;
	volume: Record<string, { volume: number; muted: boolean }>;
	instance: Record<string, number>;
}

interface FakeConfig {
	holdReady: boolean;
	holdCues: boolean;
	playBehavior: PlayBehavior;
	durations: Record<string, number>;
}

/** Options for {@link installFakeYouTube}. */
export interface FakeYouTubeOptions {
	/** Number of initial iframe API requests to abort before serving the fake. */
	failApiRequests?: number;
	/** Players are constructed but do not emit `onReady` until {@link FakeYouTube.releaseReady}. */
	holdReady?: boolean;
	/** Response to `playVideo()`; defaults to buffering then playing. */
	playBehavior?: PlayBehavior;
	/** Video durations by id; unknown ids default to 3600 seconds. */
	durations?: Record<string, number>;
	/** Fixed `Math.random()` result so random start offsets are predictable. */
	random?: number;
}

/** Test-side handle for driving and inspecting the fake YouTube iframe API. */
export interface FakeYouTube {
	/** Serves the API script for a request held by {@link holdApi}. */
	releaseApi(): void;
	/** Holds the next iframe API request until {@link releaseApi} is called. */
	holdApi(): void;
	/** Aborts the next `count` iframe API requests. */
	failApi(count: number): void;
	releaseReady(): Promise<void>;
	snapshot(): Promise<FakeYouTubeSnapshot>;
	setPlayBehavior(behavior: PlayBehavior): Promise<void>;
	/** Holds or releases the state changes that report a cued source as loaded. */
	holdCues(hold: boolean): Promise<void>;
	setState(slot: Slot, state: number): Promise<void>;
	setTime(slot: Slot, seconds: number): Promise<void>;
	emitError(slot: Slot, code: number): Promise<void>;
	/** Resolves after the adapter has read the current time of `slot` at least `reads` more times. */
	waitForPolls(slot: Slot, reads?: number): Promise<void>;
}

type ControlAction =
	| { type: 'releaseReady' }
	| { type: 'holdCues'; hold: boolean }
	| { type: 'playBehavior'; behavior: PlayBehavior }
	| { type: 'state' | 'time' | 'error'; slot: Slot; value: number };

declare global {
	interface Window {
		__fakeYouTube?: FakeYouTubeController;
	}
}

interface FakeYouTubeController {
	constructed: number;
	ready: number;
	destroyed: string[];
	sources: SourceRecord[];
	calls: CallRecord[];
	pollReads: Record<string, number>;
	config: FakeConfig;
	players: Record<string, FakePlayerHandle>;
	pendingReady: (() => void)[];
	pendingCues: (() => void)[];
	releaseReady(): void;
	holdCues(hold: boolean): void;
	control(action: ControlAction): void;
	snapshot(): FakeYouTubeSnapshot;
}

interface FakePlayerHandle {
	instance: number;
	setState(state: number): void;
	setTime(seconds: number): void;
	emitError(code: number): void;
	volumeState(): { volume: number; muted: boolean };
}

/**
 * Browser-side fake of the public YouTube iframe API. It is serialised into the
 * `iframe_api` response, so it must not reference anything outside its own body.
 */
function fakeYouTubeApi(config: FakeConfig) {
	type Listener = (event: { data: number; target: FakePlayer }) => void;
	type VideoOptions = { videoId: string; startSeconds?: number };

	const existing = window.__fakeYouTube;
	const controller: FakeYouTubeController = existing ?? {
		constructed: 0,
		ready: 0,
		destroyed: [],
		sources: [],
		calls: [],
		pollReads: {},
		config,
		players: {},
		pendingReady: [],
		pendingCues: [],
		releaseReady() {
			this.config.holdReady = false;
			for (const emit of this.pendingReady.splice(0)) emit();
		},
		holdCues(hold) {
			this.config.holdCues = hold;
			if (!hold) for (const emit of this.pendingCues.splice(0)) emit();
		},
		control(action) {
			if (action.type === 'releaseReady') return this.releaseReady();
			if (action.type === 'holdCues') return this.holdCues(action.hold);
			if (action.type === 'playBehavior') {
				this.config.playBehavior = action.behavior;
				return;
			}

			const player = this.players[action.slot];
			if (!player) throw new Error(`No fake player for ${action.slot}`);
			if (action.type === 'state') player.setState(action.value);
			else if (action.type === 'time') player.setTime(action.value);
			else player.emitError(action.value);
		},
		snapshot() {
			return {
				constructed: this.constructed,
				ready: this.ready,
				destroyed: [...this.destroyed],
				sources: this.sources.map((source) => ({ ...source })),
				calls: this.calls.map((call) => ({ ...call, args: [...call.args] })),
				pollReads: { ...this.pollReads },
				volume: Object.fromEntries(
					Object.entries(this.players).map(([id, player]) => [id, player.volumeState()])
				),
				instance: Object.fromEntries(
					Object.entries(this.players).map(([id, player]) => [id, player.instance])
				)
			};
		}
	};
	window.__fakeYouTube = controller;

	function slotOf(element: Element) {
		const root = element.getRootNode();
		return root instanceof ShadowRoot ? root.host.id : element.id;
	}

	function parseEmbed(src: string | null) {
		if (!src) return null;
		const url = new URL(src, location.href);
		const videoId = url.pathname.split('/').pop() ?? '';
		const start = url.searchParams.get('start');
		return {
			videoId,
			startSeconds: start === null ? null : Number(start),
			embedParams: Object.fromEntries(url.searchParams)
		};
	}

	class FakePlayer {
		private readonly events: PlayerEvents;
		private readonly listeners: Record<string, Listener[]> = {};
		private readonly iframe: HTMLIFrameElement;
		private readonly id: string;
		private readonly instance: number;
		private state = -1;
		private time = 0;
		private duration = 0;
		private volume = 100;
		private muted = false;
		private destroyed = false;

		constructor(iframe: HTMLIFrameElement, options: PlayerOptions = {}) {
			this.events = options.events ?? {};
			this.instance = ++controller.constructed;
			this.iframe = iframe;
			this.iframe.dataset.fakeYoutubeInstance = String(this.instance);
			this.id = slotOf(this.iframe);

			const embed = parseEmbed(this.iframe.getAttribute('src'));
			if (embed) {
				this.duration = controller.config.durations[embed.videoId] ?? 3600;
				this.time = embed.startSeconds ?? 0;
				controller.sources.push({
					player: this.id,
					instance: this.instance,
					via: 'embed',
					...embed
				});
			}

			controller.players[this.id] = {
				instance: this.instance,
				setState: (state) => this.setState(state),
				setTime: (seconds) => {
					this.time = seconds;
				},
				emitError: (code) => this.emit('onError', code),
				volumeState: () => ({ volume: this.volume, muted: this.muted })
			};

			const ready = () => {
				if (this.destroyed) return;
				controller.ready++;
				if (embed) this.state = 5;
				this.emit('onReady', 0);
			};

			window.setTimeout(() => {
				if (controller.config.holdReady) controller.pendingReady.push(ready);
				else ready();
			}, 0);
		}

		private record(method: string, args: unknown[]) {
			controller.calls.push({ player: this.id, instance: this.instance, method, args });
		}

		private emit(type: string, data: number) {
			if (this.destroyed) return;
			const event = { data, target: this };
			if (type === 'onReady') this.events.onReady?.();
			if (type === 'onError') this.events.onError?.(event);
			for (const listener of this.listeners[type] ?? []) listener(event);
		}

		private setState(state: number) {
			this.state = state;
			this.emit('onStateChange', state);
		}

		private source(via: 'cue' | 'load', { videoId, startSeconds: start }: VideoOptions) {
			const startSeconds = start ?? null;

			controller.sources.push({
				player: this.id,
				instance: this.instance,
				via,
				videoId,
				startSeconds,
				embedParams: null
			});
			this.duration = controller.config.durations[videoId] ?? 3600;
			this.time = startSeconds ?? 0;
		}

		addEventListener(type: string, listener: Listener) {
			(this.listeners[type] ??= []).push(listener);
		}

		removeEventListener(type: string, listener: Listener) {
			this.listeners[type] = (this.listeners[type] ?? []).filter((entry) => entry !== listener);
		}

		cueVideoById(options: VideoOptions) {
			this.record('cueVideoById', [options]);
			this.source('cue', options);
			const cued = () => {
				this.setState(-1);
				this.setState(5);
			};
			window.setTimeout(() => {
				if (controller.config.holdCues) controller.pendingCues.push(cued);
				else cued();
			}, 0);
		}

		loadVideoById(options: VideoOptions) {
			this.record('loadVideoById', [options]);
			this.source('load', options);
			window.setTimeout(() => {
				this.setState(-1);
				this.respondToPlay();
			}, 0);
		}

		cuePlaylist(options: { list: string }) {
			this.record('cuePlaylist', [options]);
		}

		loadPlaylist(options: { list: string }) {
			this.record('loadPlaylist', [options]);
		}

		playVideo() {
			this.record('playVideo', []);
			window.setTimeout(() => this.respondToPlay(), 0);
		}

		private respondToPlay() {
			const behavior = controller.config.playBehavior;
			if (behavior === 'none') return;
			this.setState(3);
			if (behavior === 'play') window.setTimeout(() => this.setState(1), 10);
		}

		pauseVideo() {
			this.record('pauseVideo', []);
			window.setTimeout(() => this.setState(2), 0);
		}

		stopVideo() {
			this.record('stopVideo', []);
		}

		seekTo(seconds: number, allowSeekAhead: boolean) {
			this.record('seekTo', [seconds, allowSeekAhead]);
			this.time = seconds;
		}

		setVolume(volume: number) {
			this.record('setVolume', [volume]);
			this.volume = volume;
			window.setTimeout(() => this.emit('onVolumeChange', 0), 0);
		}

		getVolume() {
			return this.volume;
		}

		mute() {
			this.record('mute', []);
			this.muted = true;
			window.setTimeout(() => this.emit('onVolumeChange', 0), 0);
		}

		unMute() {
			this.record('unMute', []);
			this.muted = false;
			window.setTimeout(() => this.emit('onVolumeChange', 0), 0);
		}

		isMuted() {
			return this.muted;
		}

		getPlaybackRate() {
			return 1;
		}

		setPlaybackRate(rate: number) {
			this.record('setPlaybackRate', [rate]);
		}

		getCurrentTime() {
			controller.pollReads[this.id] = (controller.pollReads[this.id] ?? 0) + 1;
			return this.time;
		}

		getDuration() {
			return this.duration;
		}

		getVideoLoadedFraction() {
			return 0;
		}

		getPlayerState() {
			return this.state;
		}

		getOption() {
			return undefined;
		}

		setOption() {}

		destroy() {
			this.record('destroy', []);
			this.destroyed = true;
			controller.destroyed.push(this.id);
		}
	}

	const api: YouTubeApi = {
		Player: FakePlayer,
		ready(callback) {
			callback();
		}
	};

	(window as unknown as { YT: YouTubeApi }).YT = api;
}

const EMPTY_HTML = '<!doctype html><title>embed</title>';

/**
 * Routes YouTube's network endpoints to a deterministic fake of the public iframe API.
 * The application and the real Video.js YouTube adapter, including its API loader, run unmodified.
 */
export async function installFakeYouTube(
	page: Page,
	options: FakeYouTubeOptions = {}
): Promise<FakeYouTube> {
	const config: FakeConfig = {
		holdReady: options.holdReady ?? false,
		holdCues: false,
		playBehavior: options.playBehavior ?? 'play',
		durations: options.durations ?? {}
	};
	let failures = options.failApiRequests ?? 0;
	let held: { promise: Promise<void>; release: () => void } | null = null;

	if (options.random !== undefined) {
		await page.addInitScript((value) => {
			Math.random = () => value;
		}, options.random);
	}

	await page.route('https://www.youtube.com/iframe_api', async (route: Route) => {
		if (failures > 0) {
			failures--;
			await route.abort();
			return;
		}

		await held?.promise;

		await route.fulfill({
			contentType: 'text/javascript',
			body: `(${fakeYouTubeApi.toString()})(${JSON.stringify(config)});`
		});
	});
	await page.route(/^https:\/\/www\.youtube(-nocookie)?\.com\/embed\//, (route: Route) =>
		route.fulfill({ contentType: 'text/html', body: EMPTY_HTML })
	);
	await page.route('https://img.youtube.com/**', (route: Route) => route.abort());

	const control = (action: ControlAction) =>
		page.evaluate((value) => {
			const controller = window.__fakeYouTube;
			if (!controller) throw new Error('Fake YouTube API has not loaded');
			controller.control(value);
		}, action);

	const fake: FakeYouTube = {
		holdApi() {
			let release = () => {};
			const promise = new Promise<void>((resolve) => {
				release = resolve;
			});
			held = { promise, release };
		},
		releaseApi() {
			held?.release();
			held = null;
		},
		failApi(count) {
			failures = count;
		},
		releaseReady: () => control({ type: 'releaseReady' }),
		snapshot: () =>
			page.evaluate(
				(): FakeYouTubeSnapshot =>
					window.__fakeYouTube?.snapshot() ?? {
						constructed: 0,
						ready: 0,
						destroyed: [],
						sources: [],
						calls: [],
						pollReads: {},
						volume: {},
						instance: {}
					}
			),
		setPlayBehavior: (behavior) => control({ type: 'playBehavior', behavior }),
		holdCues: (hold) => control({ type: 'holdCues', hold }),
		setState: (slot, value) => control({ type: 'state', slot, value }),
		setTime: (slot, value) => control({ type: 'time', slot, value }),
		emitError: (slot, value) => control({ type: 'error', slot, value }),
		async waitForPolls(slot, reads = 3) {
			const start = (await fake.snapshot()).pollReads[slot] ?? 0;
			await page.waitForFunction(
				([id, target]) => (window.__fakeYouTube?.pollReads[id] ?? 0) >= target,
				[slot, start + reads] as const
			);
		}
	};

	return fake;
}

/** Calls of `method` on the player in `slot`, in order. */
export function callsOf(snapshot: FakeYouTubeSnapshot, slot: Slot, method: string) {
	return snapshot.calls.filter((call) => call.player === slot && call.method === method);
}

/** The latest source shown by the player in `slot`. */
export function currentSource(snapshot: FakeYouTubeSnapshot, slot: Slot) {
	return snapshot.sources.findLast((source) => source.player === slot);
}

/** Volume the listener actually hears from `slot`, on YouTube's 0–100 scale. */
export function audibleVolume(snapshot: FakeYouTubeSnapshot, slot: Slot) {
	const state = snapshot.volume[slot];
	if (!state) return null;
	return state.muted ? 0 : state.volume;
}
