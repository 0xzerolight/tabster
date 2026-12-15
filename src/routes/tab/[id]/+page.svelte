<script lang="ts">
	import { resolve } from '$app/paths';
	import { instrumentName } from '#lib/music.js';
	import type { PageProps } from './$types';

	// A placeholder until the player is built: the tab's metadata and tracks.
	let { data }: PageProps = $props();
	let tab = $derived(data.tab);
</script>

<svelte:head>
	<title>{tab.title} · tabster</title>
</svelte:head>

<article>
	<a class="back" href={resolve('/')}>← Library</a>
	<h1>{tab.title}</h1>
	{#if tab.artist || tab.album}
		<p class="byline muted">
			{tab.artist}{tab.artist && tab.album ? ' · ' : ''}{tab.album}
		</p>
	{/if}

	<p class="notice">The player is not built yet.</p>

	<h2>Tracks</h2>
	<div class="scroller">
		<table>
			<thead>
				<tr>
					<th>Track</th>
					<th>Instrument</th>
					<th>Tuning</th>
					<th>Capo</th>
				</tr>
			</thead>
			<tbody>
				{#each tab.tracks as track (track.position)}
					<tr>
						<td>{track.name}</td>
						<td>{instrumentName(track.instrument, track.isPercussion)}</td>
						<td>
							{#if track.stringCount > 0}
								{track.tuningName ?? ''}
								<span class="notes muted">{track.tuning.join(' ')}</span>
							{:else}
								–
							{/if}
						</td>
						<td>{track.capo > 0 ? `Fret ${track.capo}` : '–'}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>

	<p class="muted facts">
		{data.format} · {tab.revision.tempo} BPM · {tab.revision.barCount}
		{tab.revision.barCount === 1 ? 'bar' : 'bars'} · revision {tab.revision.number}
		of {tab.revisionCount}
	</p>
</article>

<style>
	article {
		display: flex;
		flex-direction: column;
		gap: var(--gap);
		max-width: 56rem;
		margin: 0 auto;
		padding: 1rem;
	}

	.back {
		font-size: 0.9rem;
	}

	.byline {
		margin: -0.5rem 0 0;
	}

	.notice {
		margin: 0;
		padding: 0.6rem 0.8rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface-2);
	}

	.scroller {
		overflow-x: auto;
	}

	.notes {
		font-family: var(--mono);
		font-size: 0.85rem;
		white-space: nowrap;
	}

	.facts {
		margin: 0;
		font-size: 0.9rem;
	}
</style>
