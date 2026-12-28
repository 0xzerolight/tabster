<script lang="ts" module>
	/** The toggle whose change the server last refused: one message at a time. */
	let refused = $state<symbol | null>(null);
</script>

<script lang="ts">
	import { resolve } from '$app/paths';
	import Icon, { type IconName } from '#lib/components/Icon.svelte';
	import type { Mark } from '#lib/marks.js';
	import SaveProblem from './SaveProblem.svelte';

	// A favourite (star) or learned (tick) toggle for one tab. It shows the new
	// state at once and goes back if the server refuses; `onchange` runs after
	// the server has saved it (to refresh a list that depends on the mark).

	interface Props {
		tabId: number;
		mark: Mark;
		on: boolean;
		/** The tab's title, for the button's accessible name. */
		title: string;
		/** Show the word beside the symbol (a row of a menu); elsewhere the symbol stands alone. */
		labelled?: boolean;
		onchange?: () => unknown;
	}

	let { tabId, mark, on, title, labelled = false, onchange }: Props = $props();

	/**
	 * The mark shown: `on`, or the state asked for since, kept once the server
	 * has saved it (a page that does not reload its data still shows it).
	 */
	let pressed = $derived(on);
	const me = Symbol();
	let failed = $derived(refused === me);

	const WORDS: Record<Mark, { label: string; hint: [string, string] }> = {
		favourite: { label: 'Favourite', hint: ['Add to favourites', 'Remove from favourites'] },
		learned: { label: 'Learned', hint: ['Mark as learned', 'Mark as not learned'] }
	};

	const ICONS: Record<Mark, [IconName, IconName]> = {
		favourite: ['star', 'star-on'],
		learned: ['learned', 'learned-on']
	};

	async function toggle() {
		const next = !pressed;
		pressed = next;
		refused = null;
		try {
			const url =
				mark === 'favourite'
					? resolve('/api/tabs/[id]/favourite', { id: String(tabId) })
					: resolve('/api/tabs/[id]/learned', { id: String(tabId) });
			const response = await fetch(url, { method: next ? 'PUT' : 'DELETE' });
			if (!response.ok) throw new Error(String(response.status));
			await onchange?.();
		} catch {
			pressed = !next;
			refused = me;
		}
	}
</script>

<button
	type="button"
	class={['mark', mark, labelled ? 'labelled' : 'ghost icon', failed && 'failed']}
	aria-pressed={pressed}
	aria-label="{WORDS[mark].label} {title}"
	title={WORDS[mark].hint[pressed ? 1 : 0]}
	onclick={toggle}
>
	<Icon name={ICONS[mark][pressed ? 1 : 0]} />
	{#if labelled}<span aria-hidden="true">{WORDS[mark].label}</span>{/if}
</button>
{#if failed}
	<SaveProblem
		message="The server could not save this mark; try again."
		ondismiss={() => (refused = null)}
	/>
{/if}

<style>
	/* Alone, a mark is coloured rather than filled like the other pressed buttons. */
	.mark.icon[aria-pressed='true'],
	.mark.icon[aria-pressed='true']:hover:not(:disabled) {
		background: none;
		color: var(--accent);
	}

	.mark.icon[aria-pressed='true']:hover:not(:disabled) {
		background: var(--surface-2);
	}

	.mark.icon:not([aria-pressed='true']) {
		color: var(--text-3);
	}

	.failed {
		outline: 1px solid var(--danger);
	}
</style>
