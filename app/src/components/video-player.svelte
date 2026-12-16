<script lang="ts">
	import { onMount } from 'svelte';
	import { on } from 'svelte/events';
	import { random } from 'es-toolkit';

	import { DEFAULT_VIDEO_END_OFFSET, DEFAULT_VIDEO_START_OFFSET } from '#lib/consts.js';
	import { Button, YouTube, type YouTubeMediaEvent } from '#components/ui';
	import { nowPlaying, preferences, ui } from '#lib/state.svelte.js';
	import { ArrowsIn, ArrowsOut } from '#lib/icons.js';
	import { clearPlaybackStartTimeout } from '#lib/playback-events.js';

	const videoOffset = $derived({
		start: nowPlaying.scene?.offset?.start ?? DEFAULT_VIDEO_START_OFFSET,
		end: nowPlaying.scene?.offset?.end ?? DEFAULT_VIDEO_END_OFFSET
	});

	const offsetLength = $derived(
		nowPlaying.scene?.length ? nowPlaying.scene.length - videoOffset.end - videoOffset.start : 1800
	);

	const randomOffset = $derived(random(videoOffset.start ?? 0, videoOffset.start + offsetLength));

	function onPlaying() {
		ui.isPlaying = true;
		ui.playbackBlocked = false;
		ui.playbackError = null;
		clearPlaybackStartTimeout();
	}

	function showPlaybackError(message: string) {
		ui.playbackError = message;
		ui.playbackBlocked = true;
	}

	function onError({ currentTarget }: YouTubeMediaEvent) {
		if (!currentTarget.error) return;

		showPlaybackError(currentTarget.error.message);
	}

	function onPlayRejected(error: unknown) {
		showPlaybackError(error instanceof Error ? error.message : 'YouTube playback was rejected');
	}

	function restartScene(media: YouTubeMediaEvent['currentTarget']) {
		media.currentTime = videoOffset.start;
	}

	function onTimeUpdate({ currentTarget: media }: YouTubeMediaEvent) {
		if (media.duration > 0 && Math.floor(media.currentTime) > media.duration + videoOffset.end) {
			restartScene(media);
		}
	}

	function onEnded({ currentTarget: media }: YouTubeMediaEvent) {
		restartScene(media);
		media.play().catch(onPlayRejected);
	}

	function toggleFullscreen() {
		if (document.fullscreenElement) {
			document.exitFullscreen();
		} else {
			document.documentElement.requestFullscreen();
		}
	}

	onMount(() => {
		return on(document, 'fullscreenchange', () => {
			ui.isFullscreen = !!document.fullscreenElement;
		});
	});
</script>

{#if nowPlaying.scene}
	<Button
		variant="link"
		size="icon"
		onclick={toggleFullscreen}
		class="fixed top-28 right-0 z-40 m-4 text-white md:top-0 [&_svg]:size-8"
	>
		{#if ui.isFullscreen}
			<ArrowsIn />
		{:else}
			<ArrowsOut />
		{/if}
	</Button>

	<div class="fixed inset-0 bg-black">
		<div
			class={[
				'pointer-events-none absolute inset-0 size-full',
				'min-video:not-[.fullscreen]:h-[300%] min-video:not-[.fullscreen]:-top-full',
				'max-video:not-[.fullscreen]:w-[300%] max-video:not-[.fullscreen]:-left-full',
				{ fullscreen: ui.isFullscreen }
			]}
		>
			<YouTube
				id="video"
				class="absolute inset-0 size-full"
				videoId={nowPlaying.scene.videoID}
				start={randomOffset}
				volume={preferences.current.sceneVolume / 100}
				muted={preferences.current.muteScene}
				onplaying={onPlaying}
				onerror={onError}
				ontimeupdate={onTimeUpdate}
				onended={onEnded}
				onplayrejected={onPlayRejected}
			/>
		</div>
	</div>
{/if}
