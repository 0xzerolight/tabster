<script lang="ts">
	import { resolve } from '$app/paths';
	import TabPlayerView from '#lib/components/TabPlayerView.svelte';
	import { DEFAULT_PREFERENCES, DEFAULT_TAB_STATE } from '#lib/player/state.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<!-- Read-only: no owner, so no editor, nothing saved and no link into the library. -->
<TabPlayerView
	tab={data.tab}
	fileHref={resolve('/s/[token]/file', { token: data.token })}
	extension={data.extension}
	state={DEFAULT_TAB_STATE}
	preferences={DEFAULT_PREFERENCES}
	owner={null}
/>
