<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
	import Popover from '#lib/components/Popover.svelte';
	import type { TabPlayer } from '#lib/player/player.svelte.js';

	// The song's sections, as its file marks them: a row takes the cursor to its
	// section's first bar, the button at its end loops the section.

	interface Props {
		player: TabPlayer;
		open: boolean;
		ontoggle: () => void;
		onclose: () => void;
		/** Goes to a section's first bar (from 0). */
		onjump: (bar: number) => void;
		/** A section was chosen: whatever covers the notation gives way. */
		onchosen: () => void;
	}

	let { player, open, ontoggle, onclose, onjump, onchosen }: Props = $props();
</script>

<Popover
	title="Sections"
	{open}
	{ontoggle}
	{onclose}
	label="Sections"
	hint="Jump to a section, or loop it"
	kind="ghost"
>
	{#snippet button()}
		<Icon name="section" />
		<span class="dock-label" aria-hidden="true">Sections</span>
	{/snippet}
	<ul class="menu">
		{#each player.sections as { name, range } (range.start)}
			<li>
				<button
					type="button"
					class="jump"
					onclick={() => {
						onchosen();
						onjump(range.start);
					}}
				>
					<span class="name">{name}</span>
					<span class="end">Bar {range.start + 1}</span>
				</button>
				<button
					type="button"
					class="loop"
					aria-label={`Loop ${name}`}
					title={range.start === range.end
						? `Loop bar ${range.start + 1}`
						: `Loop bars ${range.start + 1}–${range.end + 1}`}
					onclick={() => {
						onchosen();
						player.loopBars(range);
					}}
				>
					<Icon name="loop" />
				</button>
			</li>
		{/each}
	</ul>
</Popover>

<style>
	li {
		display: flex;
	}

	.jump {
		flex: 1;
		min-width: 0;
	}

	.name {
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.end {
		flex: none;
	}

	.loop {
		flex: none;
		justify-content: center;
		width: var(--control);
		padding: 0;
	}
</style>
