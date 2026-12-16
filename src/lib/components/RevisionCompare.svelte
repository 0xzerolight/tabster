<script lang="ts">
	import * as alphaTab from '@coderline/alphatab';
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import { barList, compareScores, scoreJson, type TrackChanges } from '#lib/editor/compare.js';
	import { parseScore } from '#lib/player/player.svelte.js';
	import type { Paper } from '#lib/player/state.js';
	import type { Revision } from '#lib/types.js';
	import ScorePane from './ScorePane.svelte';

	// Two revisions of a tab, one track at a time: side by side on a wide
	// screen, one at a time with a switch on a narrow one, the changed bars
	// marked in both.

	interface Props {
		tabId: number;
		older: Revision;
		newer: Revision;
		/** The player's paper choice. */
		paper: Paper;
		onclose: () => void;
	}

	let { tabId, older, newer, paper, onclose }: Props = $props();

	let status = $state<'loading' | 'ready' | 'error'>('loading');
	let problem = $state('');
	let changes = $state.raw<TrackChanges[]>([]);
	let track = $state(0);
	let shown = $state<'older' | 'newer'>('newer');
	let wide = $state(true);

	// The scores stay out of $state (each pane draws its own); `status` turning
	// "ready" is what shows them.
	const loaded: { older?: alphaTab.model.Score; newer?: alphaTab.model.Score } = {};

	let current = $derived(changes[track]);
	/** Whether a revision has the shown track (a comparison only runs once both are loaded). */
	const has = (which: 'older' | 'newer') => track < (loaded[which]?.tracks.length ?? 0);

	async function load(revision: Revision) {
		const url = resolve('/api/tabs/[id]/revisions/[number]/file', {
			id: String(tabId),
			number: String(revision.number)
		});
		const response = await fetch(url);
		if (!response.ok) throw new Error(`revision ${revision.number} could not be loaded`);
		return new Uint8Array(await response.arrayBuffer());
	}

	onMount(() => {
		const media = window.matchMedia('(min-width: 60rem)');
		wide = media.matches;
		const onchange = () => (wide = media.matches);
		media.addEventListener('change', onchange);

		void Promise.all([load(older), load(newer)])
			.then(([olderBytes, newerBytes]) => {
				const settings = new alphaTab.Settings();
				const parsed = {
					older: parseScore(olderBytes, older.format, settings),
					newer: parseScore(newerBytes, newer.format, settings)
				};
				const found = compareScores(scoreJson(parsed.older), scoreJson(parsed.newer));
				Object.assign(loaded, parsed);
				changes = found;
				// The first track with changes, as Songsterr opens a comparison on it.
				track = Math.max(
					0,
					found.findIndex((each) => each.older.length || each.newer.length || each.settings)
				);
				status = 'ready';
			})
			.catch((error: Error) => {
				problem = `The comparison failed: ${error.message}.`;
				status = 'error';
			});
		return () => media.removeEventListener('change', onchange);
	});

	function summary(each: TrackChanges | undefined): string {
		if (!each) return '';
		const parts: string[] = [];
		if (each.older.length) parts.push(`revision ${older.number}: bars ${barList(each.older)}`);
		if (each.newer.length) parts.push(`revision ${newer.number}: bars ${barList(each.newer)}`);
		const bars = parts.length ? `Changed in ${parts.join('; ')}.` : 'No bars changed.';
		return each.settings ? `${bars} The track’s name, instrument, tuning or capo changed.` : bars;
	}

	const changedCount = (each: TrackChanges) =>
		Math.max(each.older.length, each.newer.length) + (each.settings ? 1 : 0);
</script>

<section
	class="compare"
	aria-label="Compare revisions"
	data-status={status}
	data-older={older.number}
	data-newer={newer.number}
	data-changed-older={current?.older.map((bar) => bar + 1).join(' ') ?? ''}
	data-changed-newer={current?.newer.map((bar) => bar + 1).join(' ') ?? ''}
>
	<div class="head">
		<h2>Revision {older.number} → revision {newer.number}</h2>
		{#if status === 'ready'}
			<label>
				<span class="visually-hidden">Track</span>
				<select aria-label="Track" bind:value={track}>
					{#each changes as each (each.track)}
						<option value={each.track}>
							{each.track + 1}. {each.name}{changedCount(each) ? ' (changed)' : ''}
						</option>
					{/each}
				</select>
			</label>
			{#if !wide}
				<div class="segmented" role="group" aria-label="Shown revision">
					<button type="button" aria-pressed={shown === 'older'} onclick={() => (shown = 'older')}>
						Revision {older.number}
					</button>
					<button type="button" aria-pressed={shown === 'newer'} onclick={() => (shown = 'newer')}>
						Revision {newer.number}
					</button>
				</div>
			{/if}
		{/if}
		<button type="button" class="close" onclick={onclose}>Close</button>
	</div>

	{#if status === 'loading'}
		<p class="muted">Loading both revisions…</p>
	{:else if status === 'error'}
		<p class="problem" role="alert">{problem}</p>
	{:else if loaded.older && loaded.newer}
		<p class="summary" role="status">{summary(current)}</p>
		<div class="panes" class:wide>
			{#if wide || shown === 'older'}
				{#if has('older')}
					<ScorePane
						label={`Revision ${older.number}`}
						score={loaded.older}
						{track}
						{paper}
						changed={current?.older ?? []}
					/>
				{:else}
					<p class="missing muted">Revision {older.number} does not have this track.</p>
				{/if}
			{/if}
			{#if wide || shown === 'newer'}
				{#if has('newer')}
					<ScorePane
						label={`Revision ${newer.number}`}
						score={loaded.newer}
						{track}
						{paper}
						changed={current?.newer ?? []}
					/>
				{:else}
					<p class="missing muted">Revision {newer.number} does not have this track.</p>
				{/if}
			{/if}
		</div>
	{/if}
</section>

<style>
	.compare {
		display: grid;
		gap: var(--gap);
		padding-top: var(--gap);
		border-top: 1px solid var(--border);
	}

	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--gap);
	}

	.close {
		margin-left: auto;
	}

	.segmented {
		display: inline-flex;
	}

	.segmented button {
		border-radius: 0;
	}

	.segmented button:first-child {
		border-radius: var(--radius) 0 0 var(--radius);
	}

	.segmented button:last-child {
		border-radius: 0 var(--radius) var(--radius) 0;
	}

	.segmented button + button {
		margin-left: -1px;
	}

	.summary,
	.problem {
		margin: 0;
	}

	.problem {
		color: var(--danger);
	}

	.panes {
		display: grid;
		gap: var(--gap);
		align-items: start;
	}

	.panes.wide {
		grid-template-columns: 1fr 1fr;
	}

	.missing {
		margin: 0;
		padding: 1rem;
		border: 1px dashed var(--border);
		border-radius: var(--radius);
	}
</style>
