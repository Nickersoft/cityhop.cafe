<script lang="ts">
	import { random } from 'es-toolkit';

	import { nowPlaying, preferences } from '#lib/state.svelte.js';
	import { YouTube } from '#components/ui';

	const start = $derived(nowPlaying.station?.live ? undefined : random(0, 1800));
</script>

{#if nowPlaying.station}
	<div
		class="pointer-events-none fixed -bottom-[300px] -left-[400px] h-[300px] w-[400px] overflow-hidden"
	>
		<YouTube
			id="audio"
			class="block size-full"
			videoId={nowPlaying.station.trackID}
			{start}
			volume={preferences.current.musicVolume / 100}
			muted={preferences.current.muteMusic}
		/>
	</div>
{/if}
