<script lang="ts">
	import Popover from '#lib/components/Popover.svelte';
	import type { SourceOption, TabPlayer } from '#lib/player/player.svelte.js';

	// What plays: the synth, the audio a Guitar Pro 8 file carries, or one of
	// the audio sources attached to the tab. The owner can open the list of
	// attached sources from here.

	interface Props {
		player: TabPlayer;
		open: boolean;
		ontoggle: () => void;
		onclose: () => void;
		/** Opens the attached sources' dialog (the owner's page only). */
		onmanage?: () => void;
	}

	let { player, open, ontoggle, onclose, onmanage }: Props = $props();

	const KINDS: Record<SourceOption['kind'], string> = {
		synth: 'Played from the tab',
		builtin: 'From the Guitar Pro file',
		file: 'Audio file',
		youtube: 'YouTube video'
	};

	let current = $derived(
		player.sources.find((option) => option.key === player.source) ?? player.sources[0]
	);
</script>

<Popover
	title="Audio source"
	{open}
	{ontoggle}
	{onclose}
	label={`Audio source: ${current.label}`}
	hint="What plays: the synth or real audio"
>
	{#snippet button()}
		<span aria-hidden="true" class="current">{current.label}</span>
	{/snippet}
	<ul class="sources">
		{#each player.sources as option (option.key)}
			<li>
				<button
					type="button"
					aria-pressed={player.source === option.key}
					disabled={player.synthOnly}
					onclick={() => {
						player.setSource(option.key);
						onclose();
					}}
				>
					<span class="label">{option.label}</span>
					<span class="kind">{KINDS[option.kind]}</span>
				</button>
			</li>
		{/each}
	</ul>
	{#if player.synthOnly}
		<p class="note">The editor plays the synth.</p>
	{/if}
	{#if onmanage}
		<button
			type="button"
			onclick={() => {
				onclose();
				onmanage();
			}}
		>
			Attach or manage audio…
		</button>
	{/if}
</Popover>

<style>
	.current {
		max-width: 10rem;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.sources {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.sources button {
		flex-direction: column;
		align-items: flex-start;
		gap: 0;
		width: 100%;
		max-width: 18rem;
		text-align: left;
	}

	.label {
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.kind {
		font-size: 0.8rem;
		opacity: 0.75;
	}

	.note {
		margin: 0;
		color: var(--muted);
		font-size: 0.85rem;
	}
</style>
