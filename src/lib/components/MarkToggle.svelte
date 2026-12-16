<script lang="ts">
	import { resolve } from '$app/paths';
	import type { Mark } from '#lib/marks.js';

	// A favourite (star) or learned (tick) toggle for one tab. It shows the new
	// state at once and goes back if the server refuses; `onchange` runs after
	// the server has saved it (to refresh a list that depends on the mark).

	interface Props {
		tabId: number;
		mark: Mark;
		on: boolean;
		/** The tab's title, for the button's accessible name. */
		title: string;
		/** Show the word beside the symbol (the player page); rows show the symbol only. */
		labelled?: boolean;
		onchange?: () => unknown;
	}

	let { tabId, mark, on, title, labelled = false, onchange }: Props = $props();

	/** The state asked for, until the server has answered. */
	let pending = $state<boolean | null>(null);
	let pressed = $derived(pending ?? on);
	let failed = $state(false);

	const WORDS: Record<Mark, { label: string; hint: [string, string] }> = {
		favourite: { label: 'Favourite', hint: ['Add to favourites', 'Remove from favourites'] },
		learned: { label: 'Learned', hint: ['Mark as learned', 'Mark as not learned'] }
	};

	async function toggle() {
		const next = !pressed;
		pending = next;
		failed = false;
		try {
			const url =
				mark === 'favourite'
					? resolve('/api/tabs/[id]/favourite', { id: String(tabId) })
					: resolve('/api/tabs/[id]/learned', { id: String(tabId) });
			const response = await fetch(url, { method: next ? 'PUT' : 'DELETE' });
			if (!response.ok) throw new Error(String(response.status));
			await onchange?.();
		} catch {
			failed = true;
		} finally {
			pending = null;
		}
	}
</script>

<button
	type="button"
	class="mark {mark}"
	class:labelled
	class:failed
	aria-pressed={pressed}
	aria-label="{WORDS[mark].label} {title}"
	title={failed ? 'The server could not save this; try again.' : WORDS[mark].hint[pressed ? 1 : 0]}
	onclick={toggle}
>
	<span aria-hidden="true" class="symbol">
		{#if mark === 'favourite'}{pressed ? '★' : '☆'}{:else}✓{/if}
	</span>
	{#if labelled}<span aria-hidden="true">{WORDS[mark].label}</span>{/if}
</button>

<style>
	.mark {
		padding: 0.2rem 0.45rem;
		line-height: 1.1;
	}

	.symbol {
		display: inline-block;
		min-width: 1em;
		text-align: center;
	}

	/* A star is coloured rather than filled like the other pressed buttons. */
	.favourite[aria-pressed='true'] {
		border-color: var(--border);
		background: var(--surface);
		color: var(--text);
	}

	.favourite[aria-pressed='true']:hover:not(:disabled) {
		background: var(--surface-2);
		filter: none;
	}

	.favourite .symbol {
		color: var(--muted);
	}

	.favourite[aria-pressed='true'] .symbol {
		color: var(--accent);
	}

	/* In a row the star stands alone, without a frame. */
	.favourite:not(.labelled),
	.favourite:not(.labelled)[aria-pressed='true'] {
		border-color: transparent;
		background: none;
		font-size: 1.15rem;
	}

	.learned:not([aria-pressed='true']) .symbol {
		color: var(--muted);
	}

	.failed {
		border-color: var(--danger);
	}
</style>
