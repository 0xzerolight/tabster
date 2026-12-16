<script lang="ts">
	import { resolve } from '$app/paths';
	import type { UploadEntry, UploadState } from '#lib/upload.js';

	interface Props {
		entries: UploadEntry[];
		onclear: () => void;
	}

	let { entries, onclear }: Props = $props();

	const LABELS: Record<UploadState, string> = {
		waiting: 'Waiting',
		uploading: 'Uploading…',
		imported: 'Imported',
		duplicate: 'Duplicate',
		rejected: 'Rejected'
	};

	let pending = $derived(
		entries.filter((entry) => entry.state === 'waiting' || entry.state === 'uploading').length
	);
	let counts = $derived(
		(['imported', 'duplicate', 'rejected'] as const)
			.map((state) => [state, entries.filter((entry) => entry.state === state).length] as const)
			.filter(([, count]) => count > 0)
			.map(([state, count]) => `${count} ${LABELS[state].toLowerCase()}`)
			.join(', ')
	);
</script>

<section aria-labelledby="uploads-heading">
	<header>
		<h2 id="uploads-heading">Uploads</h2>
		<span class="muted" aria-live="polite">
			{pending > 0 ? `${pending} to go` : ''}{pending > 0 && counts ? ' · ' : ''}{counts}
		</span>
		<button type="button" onclick={onclear} disabled={pending > 0}>Clear</button>
	</header>
	<ul>
		{#each entries as entry (entry.key)}
			<li class={entry.state}>
				<span class="name">{entry.name}</span>
				<span class="state">{LABELS[entry.state]}</span>
				{#if entry.reason}
					<span class="reason">{entry.reason}</span>
				{/if}
				{#if entry.id !== undefined}
					<a href={resolve('/tab/[id]', { id: String(entry.id) })}>Open</a>
				{/if}
			</li>
		{/each}
	</ul>
</section>

<style>
	section {
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
		padding: 0.5rem 0.75rem;
	}

	header {
		display: flex;
		align-items: center;
		gap: var(--gap);
	}

	header span {
		flex: 1;
		font-size: 0.9rem;
	}

	header button {
		padding: 0.2rem 0.55rem;
		font-size: 0.85rem;
	}

	ul {
		list-style: none;
		margin: 0.5rem 0 0;
		padding: 0;
		max-height: 14rem;
		overflow-y: auto;
	}

	li {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.25rem 0.75rem;
		padding: 0.3rem 0;
		border-top: 1px solid var(--border);
		font-size: 0.9rem;
	}

	.name {
		font-family: var(--mono);
		font-size: 0.85rem;
		overflow-wrap: anywhere;
	}

	.state {
		font-weight: 600;
	}

	.reason {
		flex-basis: 100%;
		color: var(--text-2);
	}

	.waiting .state,
	.uploading .state {
		color: var(--text-2);
	}

	.imported .state {
		color: var(--ok);
	}

	.duplicate .state {
		color: var(--accent);
	}

	.rejected .state {
		color: var(--danger);
	}
</style>
