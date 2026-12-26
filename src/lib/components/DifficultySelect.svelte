<script lang="ts">
	import { resolve } from '$app/paths';
	import { DIFFICULTIES, DIFFICULTY_LABELS, isDifficulty } from '#lib/marks.js';
	import type { Difficulty } from '#lib/types.js';
	import SaveProblem from './SaveProblem.svelte';

	// The tab's difficulty on the player page, saved as soon as it is picked.

	interface Props {
		tabId: number;
		value: Difficulty | null;
		/** Runs after the server has saved it. */
		onchange?: () => void;
	}

	let { tabId, value, onchange: onsaved }: Props = $props();

	/** The value chosen here, once chosen; the page's data until then. */
	let chosen = $state<{ value: Difficulty | null } | null>(null);
	let shown = $derived(chosen ? chosen.value : value);
	let failed = $state(false);

	async function onchange(event: Event & { currentTarget: HTMLSelectElement }) {
		const previous = shown;
		const choice = event.currentTarget.value;
		const difficulty = isDifficulty(choice) ? choice : null;
		chosen = { value: difficulty };
		failed = false;
		try {
			const response = await fetch(resolve('/api/tabs/[id]', { id: String(tabId) }), {
				method: 'PATCH',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ difficulty })
			});
			if (!response.ok) throw new Error(String(response.status));
			onsaved?.();
		} catch {
			chosen = { value: previous };
			failed = true;
		}
	}
</script>

<select aria-label="Difficulty" class:failed title="Difficulty" value={shown ?? ''} {onchange}>
	<option value="">Not set</option>
	{#each DIFFICULTIES as level (level)}
		<option value={level}>{DIFFICULTY_LABELS[level]}</option>
	{/each}
</select>
{#if failed}
	<SaveProblem
		message="The server could not save the difficulty; try again."
		ondismiss={() => (failed = false)}
	/>
{/if}

<style>
	.failed {
		border-color: var(--danger);
	}
</style>
