<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import type { ApiError, FolderImport } from '#lib/types.js';
	import Dialog from './Dialog.svelte';

	// "Import folder": copies the tab files of the server's import folder
	// (TABSTER_IMPORT_DIR) into the library. The import runs on the server; this
	// dialog starts it and polls its progress, and can be closed and reopened
	// meanwhile. Without the variable it says how to set it.

	interface Props {
		onclose: () => void;
		/** After an import finished, so the library can refresh. */
		onfinished: () => unknown;
	}

	let { onclose, onfinished }: Props = $props();

	interface Status {
		folder: string | null;
		job: FolderImport | null;
	}

	let status = $state<Status | null>(null);
	let problem = $state('');
	let starting = $state(false);

	const POLL_MS = 400;
	let running = $derived(status?.job?.state === 'scanning' || status?.job?.state === 'importing');

	async function failure(response: Response): Promise<string> {
		const body = (await response.json().catch(() => null)) as ApiError | null;
		return body?.message ?? `The server answered ${response.status}.`;
	}

	async function load(): Promise<Status | null> {
		try {
			const response = await fetch(resolve('/api/import-folder'));
			if (!response.ok) throw new Error(await failure(response));
			return (await response.json()) as Status;
		} catch (error) {
			problem = (error as Error).message;
			return null;
		}
	}

	let timer: ReturnType<typeof setTimeout> | undefined;
	let closed = false;

	/** Polls while an import runs; refreshes the library when one finishes. */
	async function poll() {
		const wasRunning = running;
		const next = await load();
		if (closed) return;
		if (next) status = next;
		if (running) timer = setTimeout(() => void poll(), POLL_MS);
		else if (wasRunning) await onfinished();
	}

	onMount(() => {
		void poll();
		return () => {
			closed = true;
			clearTimeout(timer);
		};
	});

	async function start() {
		starting = true;
		problem = '';
		try {
			const response = await fetch(resolve('/api/import-folder'), { method: 'POST' });
			if (!response.ok) throw new Error(await failure(response));
			status = (await response.json()) as Status;
			clearTimeout(timer);
			timer = setTimeout(() => void poll(), POLL_MS);
		} catch (error) {
			problem = (error as Error).message;
		} finally {
			starting = false;
		}
	}

	const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
</script>

<Dialog title="Import folder" {onclose}>
	{#if status === null}
		{#if !problem}<p class="muted" role="status">Loading…</p>{/if}
	{:else if status.folder === null}
		<p>Importing a folder needs a folder on the server for tabster to read:</p>
		<ol>
			<li>
				Set <code>TABSTER_IMPORT_DIR</code> to that folder, in <code>.env</code> or the server’s environment.
			</li>
			<li>
				In Docker, mount the folder into the container (read-only is enough) and point the variable
				at the mount, for example <code>/import</code>.
			</li>
			<li>Restart tabster, then come back here.</li>
		</ol>
		<p class="muted">Until then, Upload and Upload folder take files from this computer.</p>
	{:else}
		{@const job = status.job}
		<p>
			Copies every tab file in <code class="folder">{status.folder}</code> and its subfolders into the
			library. The files there are left as they are; ones already in the library are reported as duplicates.
		</p>
		<section
			class="progress"
			aria-label="Import progress"
			data-state={job?.state ?? 'idle'}
			data-total={job?.total ?? 0}
			data-done={job?.done ?? 0}
			data-imported={job?.imported ?? 0}
			data-duplicates={job?.duplicates ?? 0}
			data-rejected={job?.rejected ?? 0}
			data-skipped={job?.skipped ?? 0}
		>
			{#if job?.state === 'scanning'}
				<p role="status">Looking for tab files…</p>
			{:else if job?.state === 'importing'}
				<progress max={job.total} value={job.done}></progress>
				<p role="status">
					Imported {job.done} of {job.total}…
					{#if job.current}<span class="muted current">{job.current}</span>{/if}
				</p>
			{:else if job}
				{#if job.state === 'failed'}<p class="problem" role="alert">{job.error}</p>{/if}
				<p class="summary" role="status">
					{plural(job.imported, 'tab', 'tabs')} imported, {plural(
						job.duplicates,
						'duplicate',
						'duplicates'
					)}, {job.rejected} rejected{job.skipped
						? `; ${plural(job.skipped, 'other file', 'other files')} left alone`
						: ''}.
				</p>
				{#if job.entries?.length}
					<ul class="entries" aria-label="Files not imported">
						{#each job.entries as entry, index (index)}
							<li class={entry.status}>
								<span class="path">{entry.path}</span>
								<span class="state">{entry.status === 'duplicate' ? 'Duplicate' : 'Rejected'}</span>
								<span class="reason">
									{entry.reason}
									{#if entry.id !== undefined}
										<a href={resolve('/tab/[id]', { id: String(entry.id) })}>Open</a>
									{/if}
								</span>
							</li>
						{/each}
					</ul>
				{/if}
			{/if}
		</section>
	{/if}
	{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
	<div class="buttons">
		<button type="button" onclick={onclose}>Close</button>
		{#if status?.folder}
			<button type="button" class="primary" disabled={starting || running} onclick={start}>
				{status.job ? 'Import again' : 'Start import'}
			</button>
		{/if}
	</div>
</Dialog>

<style>
	p,
	ol {
		margin: 0 0 var(--gap);
	}

	ol {
		padding-left: 1.25rem;
	}

	li + li {
		margin-top: 0.25rem;
	}

	code {
		font-family: var(--mono);
		font-size: 0.85em;
	}

	.folder {
		overflow-wrap: anywhere;
	}

	progress {
		width: 100%;
		accent-color: var(--accent);
	}

	.current {
		display: block;
		overflow: hidden;
		font-family: var(--mono);
		font-size: 0.8rem;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.summary {
		font-weight: 600;
	}

	.entries {
		max-height: 14rem;
		margin: 0 0 var(--gap);
		padding: 0;
		overflow-y: auto;
		list-style: none;
	}

	.entries li {
		display: flex;
		flex-wrap: wrap;
		gap: 0.15rem 0.6rem;
		margin: 0;
		padding: 0.3rem 0;
		border-top: 1px solid var(--border);
		font-size: 0.85rem;
	}

	.path {
		font-family: var(--mono);
		overflow-wrap: anywhere;
	}

	.state {
		font-weight: 600;
	}

	.duplicate .state {
		color: var(--accent);
	}

	.rejected .state {
		color: var(--danger);
	}

	.reason {
		flex-basis: 100%;
		color: var(--text-2);
	}

	.problem {
		color: var(--danger);
	}

	.buttons {
		display: flex;
		justify-content: flex-end;
		gap: 0.5rem;
	}
</style>
