<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import Dialog from '#lib/components/Dialog.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import LocalTime from '#lib/components/LocalTime.svelte';
	import RevisionCompare from '#lib/components/RevisionCompare.svelte';
	import { tooLargeReason } from '#lib/limits.js';
	import { ACCEPTED_FILES } from '#lib/upload.js';
	import type { ApiError, Revision, RevisionSource } from '#lib/types.js';
	import type { PageProps } from './$types';

	// Every revision of a tab: compare one with the one before it, restore it
	// as the newest, download its file or delete it (never the only one). A file
	// corrected in another program is uploaded as the next one.

	let { data }: PageProps = $props();
	let tab = $derived(data.tab);
	let revisions = $derived(data.revisions);

	/** The newer revision of the pair being compared. */
	let comparing = $state<number | null>(null);
	let deleting = $state<Revision | null>(null);
	let busy = $state(false);
	let message = $state('');
	let problem = $state('');
	let picker = $state<HTMLInputElement>();

	const SOURCES: Record<RevisionSource, string> = {
		upload: 'Upload',
		edit: 'Editor',
		restore: 'Restore'
	};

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

	const revisionsUrl = () => resolve('/api/tabs/[id]/revisions', { id: String(tab.id) });

	async function upload(event: Event & { currentTarget: HTMLInputElement }) {
		const input = event.currentTarget;
		const file = input.files?.[0];
		if (!file) return;
		if (file.size > data.maxFileBytes) {
			message = '';
			problem = tooLargeReason(data.maxFileBytes);
		} else {
			const body = new FormData();
			body.append('file', file);
			const response = await send(revisionsUrl(), { method: 'POST', body });
			if (response) {
				const uploaded = (await response.json()) as Revision;
				await invalidateAll();
				message = `“${file.name}” is revision ${uploaded.number} now.`;
			}
		}
		// The same file can be chosen again.
		input.value = '';
	}

	async function restore(revision: Revision) {
		const response = await send(revisionsUrl(), {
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
	<title>Revisions · {tab.title} · Tabster</title>
</svelte:head>

<div class="page">
	<section class="revisions" aria-label="Revisions">
		<a
			class="button ghost back"
			href={resolve('/tab/[id]', { id: String(tab.id) })}
			aria-label="Back to the tab"
		>
			<Icon name="arrow-left" />
			{tab.title}
		</a>
		<header class="page-head">
			<h1>Revisions</h1>
			<span class="muted">
				{revisions.length === 1 ? '1 revision' : `${revisions.length} revisions`}{tab.artist
					? ` · ${tab.artist}`
					: ''}
			</span>
			<button
				type="button"
				class="upload"
				disabled={busy}
				title="A corrected file becomes this tab's next revision; its audio, marks and playlists stay"
				onclick={() => picker?.click()}
			>
				<Icon name="upload" />
				Upload a new revision…
			</button>
			<input
				class="visually-hidden"
				type="file"
				accept={ACCEPTED_FILES}
				aria-label="Upload a new revision"
				tabindex="-1"
				bind:this={picker}
				onchange={upload}
			/>
		</header>

		{#if data.hasDraft}
			<p class="muted note">
				This tab also has an unsaved draft in the editor; uploading, restoring or deleting a
				revision leaves it as it is.
			</p>
		{/if}
		{#if message}<p class="note" role="status">{message}</p>{/if}
		{#if problem}<p class="note problem" role="alert">{problem}</p>{/if}

		<div class="card">
			<div class="scroller">
				<table class="rows">
					<thead>
						<tr>
							<th>Revision</th>
							<th>Date</th>
							<th class="wide">Source</th>
							<th>Note</th>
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
								<td class="date"><LocalTime value={revision.createdAt} clock /></td>
								<td class="wide">{SOURCES[revision.source]}</td>
								<td class={['remark', !revision.note && 'wide']}>{revision.note}</td>
								<td class="wide size">{size(revision.size)}</td>
								<td class="actions">
									<div class="row-buttons">
										<button
											type="button"
											class="ghost"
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
											class="ghost"
											disabled={busy || current}
											title={current
												? 'This is the current revision'
												: `Copy revision ${revision.number} as the newest revision`}
											onclick={() => restore(revision)}
										>
											Restore
										</button>
										<a class="button ghost" href={fileUrl(revision)} download>Download</a>
										<button
											type="button"
											class="ghost delete"
											disabled={busy || revisions.length === 1}
											title={revisions.length === 1
												? 'A tab keeps at least one revision'
												: undefined}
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
		</div>

		{#if pair}
			{#key `${pair.older.id}:${pair.newer.id}`}
				<RevisionCompare
					tabId={tab.id}
					older={pair.older}
					newer={pair.newer}
					onclose={() => (comparing = null)}
				/>
			{/key}
		{/if}
	</section>
</div>

{#if deleting}
	{@const target = deleting}
	<Dialog title={`Delete revision ${target.number}?`} onclose={() => (deleting = null)}>
		<p>
			Its file moves to the archive folder on the server.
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
		max-width: 96rem;
	}

	.upload {
		margin-left: auto;
	}

	.note {
		margin-bottom: 1rem;
	}

	.scroller {
		overflow-x: auto;
		border-radius: calc(var(--radius-l) - 1px);
	}

	tr.comparing,
	tr.comparing:hover {
		background: var(--accent-soft);
	}

	.number {
		color: var(--text);
		font-weight: 600;
		white-space: nowrap;
	}

	.badge {
		margin-left: 0.375rem;
		background: var(--accent-soft);
		color: var(--accent);
	}

	/* The row is tinted already: a second tint would dull the words on it. */
	.comparing .badge,
	.comparing [aria-pressed='true'],
	.comparing [aria-pressed='true']:hover:not(:disabled) {
		background: var(--surface);
	}

	.date,
	.size {
		white-space: nowrap;
	}

	.actions {
		width: 1%;
		padding-right: 0.5rem;
	}

	.row-buttons {
		display: flex;
		justify-content: flex-end;
		gap: 0.125rem;
	}

	.delete:hover:not(:disabled) {
		color: var(--danger);
	}

	/* A narrow window: a revision's number, date and buttons, its note on a line of its own. */
	@media (max-width: 56.25em) {
		.wide,
		thead {
			display: none;
		}

		tr {
			display: flex;
			flex-wrap: wrap;
			align-items: baseline;
			gap: 0.25rem var(--gap);
			padding: 0.5rem 0.75rem 0.25rem;
			border-bottom: 1px solid var(--border);
		}

		tbody tr:last-child {
			border-bottom: 0;
		}

		td {
			height: auto;
			padding: 0;
			border: 0;
		}

		.remark {
			flex: 1 1 100%;
			order: 1;
			overflow-wrap: anywhere;
		}

		.actions {
			width: auto;
			margin-left: auto;
		}
	}

	/* A phone: the buttons under the rest. */
	@media (max-width: 40em) {
		.actions {
			flex: 1 1 100%;
			order: 1;
			margin-left: 0;
		}

		.row-buttons {
			flex-wrap: wrap;
			justify-content: flex-start;
			margin-left: -0.625rem;
		}
	}
</style>
