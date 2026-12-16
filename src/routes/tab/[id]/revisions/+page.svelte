<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import Dialog from '#lib/components/Dialog.svelte';
	import RevisionCompare from '#lib/components/RevisionCompare.svelte';
	import type { ApiError, Revision, RevisionSource } from '#lib/types.js';
	import type { PageProps } from './$types';

	// Every revision of a tab: compare one with the one before it, restore it
	// as the newest, download its file or delete it (never the only one).

	let { data }: PageProps = $props();
	let tab = $derived(data.tab);
	let revisions = $derived(data.revisions);

	/** The newer revision of the pair being compared. */
	let comparing = $state<number | null>(null);
	let deleting = $state<Revision | null>(null);
	let busy = $state(false);
	let message = $state('');
	let problem = $state('');

	const SOURCES: Record<RevisionSource, string> = {
		upload: 'Upload',
		edit: 'Editor',
		restore: 'Restore'
	};

	// Formatted in UTC so the server's and the browser's rendering agree.
	const dateFormat = new Intl.DateTimeFormat('en-GB', {
		day: 'numeric',
		month: 'short',
		year: 'numeric',
		hour: '2-digit',
		minute: '2-digit',
		timeZone: 'UTC'
	});

	function size(bytes: number): string {
		if (bytes < 1024) return `${bytes} bytes`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
	}

	/** The revision before this one (the next older that still exists). */
	const before = (revision: Revision) =>
		revisions[revisions.findIndex((each) => each.id === revision.id) + 1] ?? null;

	/** What becomes current when this current revision is deleted: the one before, else the one after. */
	const successor = (revision: Revision) =>
		before(revision) ?? revisions[revisions.findIndex((each) => each.id === revision.id) - 1];

	let pair = $derived.by(() => {
		const newer = revisions.find((each) => each.number === comparing);
		const older = newer && before(newer);
		return newer && older ? { newer, older } : null;
	});

	const fileUrl = (revision: Revision) =>
		resolve('/api/tabs/[id]/revisions/[number]/file', {
			id: String(tab.id),
			number: String(revision.number)
		});

	async function send(url: string, init: RequestInit): Promise<Response | null> {
		busy = true;
		problem = '';
		message = '';
		try {
			const response = await fetch(url, init);
			if (response.ok) return response;
			const body = (await response.json().catch(() => null)) as ApiError | null;
			problem = body?.message ?? `The server answered ${response.status}.`;
		} catch {
			problem = 'The server could not be reached.';
		} finally {
			busy = false;
		}
		return null;
	}

	async function restore(revision: Revision) {
		const response = await send(resolve('/api/tabs/[id]/revisions', { id: String(tab.id) }), {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ from: 'revision', revision: revision.number })
		});
		if (!response) return;
		const restored = (await response.json()) as Revision;
		await invalidateAll();
		message = `Revision ${revision.number} is restored as revision ${restored.number}.`;
	}

	async function remove(revision: Revision) {
		const wasCurrent = revision.id === tab.revision.id;
		const url = resolve('/api/tabs/[id]/revisions/[number]', {
			id: String(tab.id),
			number: String(revision.number)
		});
		const response = await send(url, { method: 'DELETE' });
		deleting = null;
		if (!response) return;
		const { current } = (await response.json()) as { current: Revision };
		if (comparing === revision.number || pair?.older.number === revision.number) comparing = null;
		await invalidateAll();
		message = wasCurrent
			? `Revision ${revision.number} is deleted; revision ${current.number} is current now.`
			: `Revision ${revision.number} is deleted.`;
	}
</script>

<svelte:head>
	<title>Revisions · {tab.title} · tabster</title>
</svelte:head>

<section class="revisions" aria-label="Revisions">
	<header>
		<a
			class="back"
			href={resolve('/tab/[id]', { id: String(tab.id) })}
			aria-label="Back to the tab"
		>
			←
		</a>
		<div>
			<h1>Revisions</h1>
			<p class="muted">{tab.title}{tab.artist ? ` · ${tab.artist}` : ''}</p>
		</div>
	</header>

	{#if data.hasDraft}
		<p class="muted note">
			This tab also has an unsaved draft in the editor; restoring or deleting a revision leaves it
			as it is.
		</p>
	{/if}
	{#if message}<p class="message" role="status">{message}</p>{/if}
	{#if problem}<p class="problem" role="alert">{problem}</p>{/if}

	<div class="scroller">
		<table>
			<thead>
				<tr>
					<th>Revision</th>
					<th>Date</th>
					<th class="wide">Source</th>
					<th class="wide">Note</th>
					<th class="wide">Size</th>
					<th><span class="visually-hidden">Actions</span></th>
				</tr>
			</thead>
			<tbody>
				{#each revisions as revision (revision.id)}
					{@const current = revision.id === tab.revision.id}
					{@const previous = before(revision)}
					<tr
						data-revision={revision.number}
						data-current={current ? 'yes' : 'no'}
						class:comparing={comparing === revision.number}
					>
						<td class="number">
							{revision.number}
							{#if current}<span class="badge">Current</span>{/if}
						</td>
						<td class="date">{dateFormat.format(new Date(revision.createdAt))}</td>
						<td class="wide">{SOURCES[revision.source]}</td>
						<td class="wide">{revision.note}</td>
						<td class="wide size">{size(revision.size)}</td>
						<td class="actions">
							<div class="row-buttons">
								<button
									type="button"
									disabled={!previous}
									aria-pressed={comparing === revision.number}
									title={previous
										? `Compare with revision ${previous.number}`
										: 'The first revision has nothing before it'}
									onclick={() =>
										(comparing = comparing === revision.number ? null : revision.number)}
								>
									Compare
								</button>
								<button
									type="button"
									disabled={busy || current}
									title={current
										? 'This is the current revision'
										: `Copy revision ${revision.number} as the newest revision`}
									onclick={() => restore(revision)}
								>
									Restore
								</button>
								<a class="button" href={fileUrl(revision)} download>Download</a>
								<button
									type="button"
									class="danger"
									disabled={busy || revisions.length === 1}
									title={revisions.length === 1 ? 'A tab keeps at least one revision' : undefined}
									onclick={() => (deleting = revision)}
								>
									Delete
								</button>
							</div>
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>

	{#if pair}
		{#key `${pair.older.id}:${pair.newer.id}`}
			<RevisionCompare
				tabId={tab.id}
				older={pair.older}
				newer={pair.newer}
				paper={data.paper}
				onclose={() => (comparing = null)}
			/>
		{/key}
	{/if}
</section>

{#if deleting}
	{@const target = deleting}
	<Dialog title={`Delete revision ${target.number}?`} onclose={() => (deleting = null)}>
		<p>
			Its file is removed for good.
			{#if target.id === tab.revision.id}
				It is the current revision, so revision {successor(target)?.number} becomes current.
			{/if}
		</p>
		<div class="buttons">
			<button type="button" onclick={() => (deleting = null)}>Cancel</button>
			<button type="button" class="primary" disabled={busy} onclick={() => remove(target)}>
				Delete revision {target.number}
			</button>
		</div>
	</Dialog>
{/if}

<style>
	.revisions {
		display: flex;
		flex-direction: column;
		gap: var(--gap);
		max-width: 96rem;
		margin: 0 auto;
		padding: 1rem;
	}

	header {
		display: flex;
		align-items: center;
		gap: var(--gap);
	}

	header p {
		margin: 0;
	}

	.back {
		font-size: 1.3rem;
		color: var(--text);
	}

	.note,
	.message,
	.problem {
		margin: 0;
	}

	.problem {
		color: var(--danger);
	}

	.scroller {
		overflow-x: auto;
	}

	td {
		vertical-align: middle;
	}

	tr.comparing td {
		background: var(--surface-2);
	}

	.number {
		font-weight: 600;
		white-space: nowrap;
	}

	.badge {
		margin-left: 0.35rem;
		padding: 0.05rem 0.45rem;
		border-radius: var(--radius);
		background: var(--accent);
		color: var(--accent-text);
		font-size: 0.75rem;
		font-weight: 600;
	}

	.date,
	.size {
		white-space: nowrap;
		color: var(--muted);
	}

	.row-buttons {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 0.3rem;
	}

	.row-buttons button,
	.row-buttons .button {
		padding: 0.2rem 0.55rem;
		font-size: 0.85rem;
	}

	.row-buttons .button {
		color: var(--text);
	}

	.buttons {
		display: flex;
		justify-content: flex-end;
		gap: 0.5rem;
	}

	@media (max-width: 700px) {
		.wide {
			display: none;
		}

		.date {
			white-space: normal;
		}
	}

	/* A phone: each revision's number and date over its buttons. */
	@media (max-width: 640px) {
		thead {
			display: none;
		}

		tr {
			display: flex;
			flex-wrap: wrap;
			align-items: baseline;
			gap: 0.3rem var(--gap);
			padding: 0.5rem 0.25rem;
			border-bottom: 1px solid var(--border);
		}

		td {
			padding: 0;
			border: 0;
		}

		.actions {
			flex: 1 1 100%;
		}

		.row-buttons {
			justify-content: flex-start;
		}

		.row-buttons button,
		.row-buttons .button {
			min-height: 2.25rem;
			padding: 0.2rem 0.75rem;
		}
	}
</style>
