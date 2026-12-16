<script lang="ts">
	import type { ResolvedPathname } from '$app/types';
	import Popover from '#lib/components/Popover.svelte';
	import { EXPORTS, saveFile, type ExportFormat } from '#lib/player/export.js';
	import type { TabPlayer } from '#lib/player/player.svelte.js';
	import { downloadName } from '#lib/filename.js';

	// Guitar Pro, MIDI and WAV made from the loaded score, and the original file.

	interface Props {
		player: TabPlayer;
		title: string;
		artist: string;
		/** The original file, sent by the server as an attachment. */
		originalHref: ResolvedPathname;
		/** "alphatex", "gp5": the original file's extension. */
		originalExtension: string;
		open: boolean;
		ontoggle: () => void;
		onclose: () => void;
	}

	let { player, title, artist, originalHref, originalExtension, open, ontoggle, onclose }: Props =
		$props();

	const FORMATS = Object.entries(EXPORTS) as [ExportFormat, (typeof EXPORTS)[ExportFormat]][];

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

<Popover title="Download" {open} {ontoggle} {onclose} align="end">
	{#snippet button()}Download{/snippet}
	<ul>
		{#each FORMATS as [format, info] (format)}
			<li>
				<button
					type="button"
					disabled={busy !== null ||
						player.status.phase !== 'ready' ||
						(info.needsAudio && (!player.onSynth || player.status.audio !== 'ready'))}
					onclick={() => download(format)}
				>
					{info.label} (.{info.extension})
				</button>
				{#if info.needsAudio && !player.onSynth}
					<span class="muted progress">Made with the synth: choose it as the source</span>
				{/if}
				{#if busy?.format === format}
					<span class="muted progress" role="status">
						Making… {Math.round(busy.progress * 100)}%
					</span>
				{/if}
			</li>
		{/each}
		<li>
			<!-- The server sends the current revision's file as an attachment. -->
			<a class="button" href={originalHref} download>
				Original file (.{originalExtension})
			</a>
		</li>
	</ul>
	{#if failure}
		<p class="failure" role="alert">{failure}</p>
	{/if}
</Popover>

<style>
	ul {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	li {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
	}

	li > :first-child {
		justify-content: flex-start;
		width: 100%;
	}

	.progress {
		font-size: 0.8rem;
	}

	.failure {
		margin: 0;
		color: var(--danger);
		font-size: 0.85rem;
	}
</style>
