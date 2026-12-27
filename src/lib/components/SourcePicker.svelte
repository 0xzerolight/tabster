<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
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
	align="end"
	label={`Audio source: ${current.label}`}
	hint="What plays: the synth or real audio"
	kind="ghost"
>
	{#snippet button()}
		<Icon name="source" />
		<span aria-hidden="true" class="current">{current.label}</span>
		<Icon name="chevron-down" size={14} />
	{/snippet}
	<ul class="menu">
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
	{:else if !player.onSynth}
		<p class="note">Pitch, solo, mute, count-in, metronome and mixer: synth only</p>
	{/if}
	{#if onmanage}
		<hr class="menu-rule" />
		<ul class="menu">
			<li>
				<button
					type="button"
					onclick={() => {
						onclose();
						onmanage();
					}}
				>
					<Icon name="sliders" />
					Attach or manage audio…
				</button>
			</li>
		</ul>
	{/if}
</Popover>

<style>
	.current {
		max-width: 10rem;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.menu {
		min-width: 14rem;
	}

	.menu button:has(.kind) {
		flex-direction: column;
		align-items: flex-start;
		justify-content: center;
		gap: 0;
		max-width: 18rem;
		min-height: 2.625rem;
	}

	.label {
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.kind {
		color: var(--text-3);
		font-size: var(--size-s);
		font-weight: 400;
	}

	.note {
		max-width: 18rem;
		padding: 0.25rem 0.5rem 0;
		color: var(--text-2);
		font-size: var(--size-s);
	}
</style>
