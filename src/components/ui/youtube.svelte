<script lang="ts" module>
	import '@videojs/html/media/youtube-video';
	import type {
		YouTubeSource,
		YouTubeSourceEngineConfig,
		YouTubeVideoElement
	} from '@videojs/html/media/youtube-video';

	/**
	 * Player parameters shared by every source. The adapter rebuilds the YouTube
	 * player when these change, so they stay fixed for the element's lifetime.
	 */
	const ENGINE: YouTubeSourceEngineConfig = { youtube: { disablekb: 1 } };

	/** Media event whose `currentTarget` is the YouTube element. */
	export type YouTubeMediaEvent = Event & { currentTarget: YouTubeVideoElement };
</script>

<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { on } from 'svelte/events';
	import type { ClassValue } from 'svelte/elements';

	import { getYouTubeLink } from '#lib/youtube.js';
	import { hasPlaybackStartBeenRequested, START_PLAYBACK_EVENT } from '#lib/playback-events.js';

	type MediaEventHandler = (event: YouTubeMediaEvent) => void;

	interface Props {
		id: string;
		class?: ClassValue;
		videoId: string;
		/** Seconds to start the video from, read when `videoId` changes; omit for live streams. */
		start?: number | undefined;
		/** Volume from 0 to 1. */
		volume: number;
		muted: boolean;
		onplaying?: MediaEventHandler;
		onerror?: MediaEventHandler;
		ontimeupdate?: MediaEventHandler;
		onended?: MediaEventHandler;
		/** Called when a play request for the current source is rejected. */
		onplayrejected?: (error: unknown) => void;
	}

	let {
		id,
		class: className,
		videoId,
		start,
		volume,
		muted,
		onplaying,
		onerror,
		ontimeupdate,
		onended,
		onplayrejected
	}: Props = $props();

	let element = $state<YouTubeVideoElement>();
	let playRequest = 0;

	function getSource(videoId: string, start: number | undefined): YouTubeSource {
		const url = new URL(getYouTubeLink(videoId));

		if (start !== undefined) {
			url.searchParams.set('t', String(Math.floor(start)));
		}

		return { src: url.href, engine: ENGINE };
	}

	function applyVolume() {
		if (!element) return;

		element.volume = volume;
		element.muted = muted;
	}

	/**
	 * Requests playback of the current source, reloading it first if its last load
	 * failed. Rejections from requests superseded by a later one are ignored.
	 */
	async function play() {
		const media = element;
		if (!media) return;

		const request = ++playRequest;

		try {
			if (media.error) {
				await media.load();
			}

			await media.play();
		} catch (error) {
			if (request === playRequest && media === element) {
				onplayrejected?.(error);
			}
		}
	}

	$effect(() => {
		const media = element;
		const currentVideoId = videoId;
		if (!media) return;

		untrack(() => {
			media.source = getSource(currentVideoId, start);

			if (hasPlaybackStartBeenRequested()) {
				void play();
			}
		});
	});

	$effect(applyVolume);

	onMount(() => on(document, START_PLAYBACK_EVENT, play));
</script>

<youtube-video
	bind:this={element}
	{id}
	class={className}
	playsinline
	preload="metadata"
	onloadedmetadata={applyVolume}
	{onplaying}
	{onerror}
	{ontimeupdate}
	{onended}
></youtube-video>
