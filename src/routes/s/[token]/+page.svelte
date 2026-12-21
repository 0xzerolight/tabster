<script lang="ts">
	import { resolve } from '$app/paths';
	import TabPlayerView from '#lib/components/TabPlayerView.svelte';
	import { DEFAULT_PREFERENCES, DEFAULT_TAB_STATE } from '#lib/player/state.js';
	import type { AudioSource } from '#lib/types.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let tabState = $derived({ ...DEFAULT_TAB_STATE, sounds: data.sounds, tracks: data.tracks });
</script>

<!-- Read-only: no owner, so no editor, nothing saved and no link into the library. -->
<TabPlayerView
	tab={data.tab}
	fileHref={resolve('/s/[token]/file', { token: data.token })}
	extension={data.extension}
	state={tabState}
	preferences={DEFAULT_PREFERENCES}
	audio={data.audio}
	audioHref={(audio: AudioSource) =>
		resolve('/s/[token]/audio/[audioId]', { token: data.token, audioId: String(audio.id) })}
	owner={null}
/>
