<script lang="ts">
	import { onMount } from 'svelte';
	import type { ResolvedPathname } from '$app/types';
	import Icon from '#lib/components/Icon.svelte';
	import { panelPlacement } from '#lib/components/placement.js';
	import { EXPORTS, saveFile, type ExportFormat } from '#lib/player/export.js';
	import type { TabPlayer } from '#lib/player/player.svelte.js';
	import { downloadName } from '#lib/filename.js';

	// The downloads: Guitar Pro, MIDI, WAV and MP3 made from the loaded score,
	// and the original file. A list for the player's More menu.

	interface Props {
		player: TabPlayer;
		title: string;
		artist: string;
		/** The original file, sent by the server as an attachment. */
		originalHref: ResolvedPathname;
		/** "alphatex", "gp5": the original file's extension. */
		originalExtension: string;
	}

	let { player, title, artist, originalHref, originalExtension }: Props = $props();

	const FORMATS = Object.entries(EXPORTS) as [ExportFormat, (typeof EXPORTS)[ExportFormat]][];

	let list: HTMLUListElement;
	const placement = panelPlacement();

	// At the end of a sheet the list would open below the screen's edge.
	onMount(() => {
		if (placement() === 'inline') list.scrollIntoView({ block: 'nearest' });
	});

	let busy = $state<{ format: ExportFormat; progress: number } | null>(null);
	let failure = $state<string | null>(null);

	async function download(format: ExportFormat) {
		const info = EXPORTS[format];
		busy = { format, progress: 0 };
		failure = null;
		try {
			const bytes = await info.build(player, (progress) => {
				if (busy) busy.progress = progress;
			});
			saveFile(bytes, downloadName(title, artist, info.extension), info.type);
		} catch (error) {
			failure = `The ${info.label} file could not be made: ${(error as Error).message}`;
		} finally {
			busy = null;
		}
	}
</script>

<ul class="menu" bind:this={list}>
	{#each FORMATS as [format, info] (format)}
		<li>
			<button
				type="button"
				disabled={busy !== null ||
					player.status.phase !== 'ready' ||
					(info.needsAudio && (!player.onSynth || player.status.audio !== 'ready'))}
				onclick={() => download(format)}
			>
				<Icon name="download" />
				{info.label} (.{info.extension})
			</button>
			{#if info.needsAudio && !player.onSynth}
				<span class="muted note">Made with the synth: choose it as the source</span>
			{/if}
			{#if busy?.format === format}
				<span class="muted note" role="status">
					Making… {Math.round(busy.progress * 100)}%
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
{#if failure}
	<p class="failure" role="alert">{failure}</p>
{/if}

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

	.failure {
		max-width: 18rem;
		padding: 0 0.5rem;
		color: var(--danger);
		font-size: var(--size-s);
	}
</style>
