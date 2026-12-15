<script lang="ts">
	import type { Snippet } from 'svelte';

	// A button that opens a small non-modal panel below it. The parent owns
	// `open` (so keys can open and close it too); a click outside closes it.

	interface Props {
		/** The panel's accessible name ("Tracks", "Mixer"). */
		title: string;
		open: boolean;
		ontoggle: () => void;
		onclose: () => void;
		/** Which edge of the button the panel lines up with. */
		align?: 'start' | 'end';
		/** The button's accessible name, when its content is not enough. */
		label?: string;
		/** Tooltip, e.g. naming the key. */
		hint?: string;
		disabled?: boolean;
		button: Snippet;
		children: Snippet;
	}

	let {
		title,
		open,
		ontoggle,
		onclose,
		align = 'start',
		label,
		hint,
		disabled = false,
		button,
		children
	}: Props = $props();

	const id = $props.id();
	let root: HTMLDivElement;

	function onpointerdown(event: PointerEvent) {
		if (open && !root.contains(event.target as Node)) onclose();
	}

	const MARGIN = 8;

	/** Keeps the panel inside the window on narrow screens: shifted sideways, shortened. */
	function fit(panel: HTMLElement) {
		const rect = panel.getBoundingClientRect();
		const width = document.documentElement.clientWidth;
		const shift =
			rect.left < MARGIN
				? MARGIN - rect.left
				: rect.right > width - MARGIN
					? Math.max(MARGIN - rect.left, width - MARGIN - rect.right)
					: 0;
		if (shift) panel.style.translate = `${shift}px 0`;
		const room = rect.top < MARGIN ? rect.bottom - MARGIN : window.innerHeight - MARGIN - rect.top;
		if (room < rect.height) panel.style.maxHeight = `${Math.max(room, 120)}px`;
	}
</script>

<svelte:window {onpointerdown} />

<div class="popover" bind:this={root}>
	<button
		type="button"
		aria-expanded={open}
		aria-controls={`${id}-panel`}
		aria-label={label}
		title={hint}
		{disabled}
		onclick={ontoggle}
	>
		{@render button()}
	</button>
	{#if open}
		<div class="panel {align}" id={`${id}-panel`} role="dialog" aria-label={title} use:fit>
			{@render children()}
		</div>
	{/if}
</div>

<style>
	.popover {
		position: relative;
		display: inline-flex;
	}

	.panel {
		position: absolute;
		top: calc(100% + 0.35rem);
		z-index: 20;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		min-width: 14rem;
		max-width: calc(100vw - 1rem);
		max-height: min(70vh, 32rem);
		overflow: auto;
		padding: 0.75rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
		color: var(--text);
		box-shadow: 0 6px 24px color-mix(in srgb, var(--text) 18%, transparent);
	}

	.panel.start {
		left: 0;
	}

	.panel.end {
		right: 0;
	}

	/* Panels of the bottom bar open upwards. */
	:global(.opens-up) .panel {
		top: auto;
		bottom: calc(100% + 0.35rem);
	}
</style>
