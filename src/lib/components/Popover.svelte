<script lang="ts">
	import type { Snippet } from 'svelte';
	import { panelPlacement } from '#lib/components/placement.js';

	// A button that opens a small non-modal panel below it. The parent owns
	// `open` (so keys can open and close it too); a click outside or Escape closes it.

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
		/** The button's look: framed, quiet until pointed at, or the page's main action. */
		kind?: 'framed' | 'ghost' | 'primary';
		/** The button is only an icon: square. */
		icon?: boolean;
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
		kind = 'framed',
		icon = false,
		button,
		children
	}: Props = $props();

	const id = $props.id();
	let root: HTMLDivElement;
	let trigger: HTMLButtonElement;
	const placement = panelPlacement();

	/** Puts the focus on the button. */
	export function focus() {
		trigger.focus();
	}

	// An inline panel covers nothing, so it stays: closing it as a finger goes
	// down would move what is below it, and the tap would land on another control.
	function onpointerdown(event: PointerEvent) {
		if (open && placement() !== 'inline' && !root.contains(event.target as Node)) onclose();
	}

	// A row that closes the panel goes with it: the focus moves to the button, so
	// that a dialog the row opened has somewhere to give the focus back to.
	$effect.pre(() => {
		if (!open && root?.querySelector('.panel')?.contains(document.activeElement)) trigger.focus();
	});

	// Caught on its way down from the window, wherever the focus is: this key press
	// closes the panel and nothing else, so the page's own key handlers must find it
	// already handled. Escape in a modal dialog is the dialog's (an inline panel's sheet too).
	function onkeydowncapture(event: KeyboardEvent) {
		if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
		if (!open || placement() === 'inline') return;
		if (event.target instanceof Element && event.target.closest('dialog')) return;
		event.preventDefault();
		onclose();
		trigger.focus();
	}

	const MARGIN = 8;

	/** Keeps the panel inside the window on narrow screens: shifted sideways, shortened. */
	function fit(panel: HTMLElement) {
		const place = placement();
		if (place === 'inline') return;
		if (place === 'fixed') {
			const button = root.getBoundingClientRect();
			panel.style.top = `${button.bottom + 6}px`;
			panel.style.left = `${align === 'end' ? button.right - panel.offsetWidth : button.left}px`;
		}
		const rect = panel.getBoundingClientRect();
		const width = document.documentElement.clientWidth;
		const shift =
			rect.left < MARGIN
				? MARGIN - rect.left
				: rect.right > width - MARGIN
					? Math.max(MARGIN - rect.left, width - MARGIN - rect.right)
					: 0;
		// Moved by its offsets: a translated panel would still widen the page by its old place.
		if (shift) {
			panel.style.left = `${panel.offsetLeft + shift}px`;
			panel.style.right = 'auto';
		}
		// Set even where the panel fits: what it holds may grow (the offline copies' size).
		const taken = panel.matches('.opens-up .below') ? window.innerHeight - rect.bottom : rect.top;
		panel.style.setProperty('--room', `max(120px, 100dvh - ${taken + MARGIN}px)`);
	}
</script>

<svelte:window {onpointerdown} {onkeydowncapture} />

<div class="popover" bind:this={root}>
	<button
		bind:this={trigger}
		type="button"
		class={[kind !== 'framed' && kind, icon && 'icon']}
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
		<div
			class="panel {align} {placement()}"
			id={`${id}-panel`}
			role="dialog"
			aria-label={title}
			use:fit
		>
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
		top: calc(100% + 0.375rem);
		z-index: 20;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		min-width: 13rem;
		max-width: calc(100vw - 1rem);
		max-height: min(32rem, var(--room, 100dvh));
		overflow: auto;
		padding: 0.5rem;
		border: 1px solid var(--border);
		border-radius: var(--radius-l);
		background: var(--surface);
		color: var(--text);
		font-weight: 400;
		box-shadow: var(--shadow);
	}

	/* An open popover's button stays lit. */
	.popover > button[aria-expanded='true']:not(.primary) {
		background: var(--surface-2);
		color: var(--text);
	}

	.panel.start {
		left: 0;
	}

	.panel.end {
		right: 0;
	}

	/* Panels of the bottom bar open upwards. */
	:global(.opens-up) .panel.below {
		top: auto;
		bottom: calc(100% + 0.5rem);
	}

	.panel.fixed {
		position: fixed;
		right: auto;
	}

	/* In a sheet: the panel opens in the flow, under the row of buttons its own
	   button is in, so that no button moves. */
	.popover:has(> .inline) {
		display: contents;
	}

	.panel.inline {
		position: static;
		order: 1;
		width: 100%;
		min-width: 0;
		max-width: none;
		max-height: none;
		border-radius: var(--radius);
		background: var(--bg);
		box-shadow: none;
	}
</style>
