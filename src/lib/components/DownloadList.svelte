<script lang="ts">
	import { onMount } from 'svelte';
	import type { ResolvedPathname } from '$app/types';
	import Icon from '#lib/components/Icon.svelte';
	import { panelPlacement } from '#lib/components/placement.js';
	import { EXPORTS, type ExportFormat } from '#lib/player/export.js';
	import type { FileExport } from '#lib/player/file-export.svelte.js';
	import type { TabPlayer } from '#lib/player/player.svelte.js';
	import { downloadName } from '#lib/filename.js';

	// The downloads: Guitar Pro, MIDI, WAV and MP3 made from the loaded score,
	// and the original file. A list for the player's More menu; the page shows
	// the one being made (`job`) outside it too.

	interface Props {
		player: TabPlayer;
		job: FileExport;
		title: string;
		artist: string;
		/** The original file, sent by the server as an attachment. */
		originalHref: ResolvedPathname;
		/** "alphatex", "gp5": the original file's extension. */
		originalExtension: string;
	}

	let { player, job, title, artist, originalHref, originalExtension }: Props = $props();

	const FORMATS = Object.entries(EXPORTS) as [ExportFormat, (typeof EXPORTS)[ExportFormat]][];

	let list: HTMLUListElement;
	const placement = panelPlacement();

	// At the end of a sheet the list would open below the screen's edge.
	onMount(() => {
		if (placement() === 'inline') list.scrollIntoView({ block: 'nearest' });
	});
</script>

<ul class="menu" bind:this={list}>
	{#each FORMATS as [format, info] (format)}
		<li>
			<button
				type="button"
				disabled={job.running !== null ||
					player.status.phase !== 'ready' ||
					(info.needsAudio && (!player.onSynth || player.status.audio !== 'ready'))}
				onclick={() => job.start(player, format, downloadName(title, artist, info.extension))}
			>
				<Icon name="download" />
				{info.label} (.{info.extension})
			</button>
			{#if job.running?.format === format}
				<span class="muted note">Making… {Math.round(job.running.progress * 100)}%</span>
			{:else if info.needsAudio}
				<span class="muted note">
					{player.onSynth
						? 'The whole song at 100% speed'
						: 'Made with the synth: choose it as the source'}
				</span>
			{/if}
		</li>
	{/each}
	<li>
		<!-- The server sends the current revision's file as an attachment. -->
		<a class="button" href={originalHref} download>
			<Icon name="file" />
			Original file (.{originalExtension})
		</a>
	</li>
</ul>

<style>
	/* Scrolled into view, it keeps clear of the screen's edge. */
	ul {
		scroll-margin-bottom: calc(1.25rem + env(safe-area-inset-bottom));
	}

	.note {
		display: block;
		padding: 0 0.5rem 0.25rem 2.125rem;
		font-size: var(--size-s);
	}
</style>
