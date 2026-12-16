<script lang="ts">
	import { invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import DeleteTabDialog from '#lib/components/DeleteTabDialog.svelte';
	import EditTabDialog from '#lib/components/EditTabDialog.svelte';
	import FolderImportDialog from '#lib/components/FolderImportDialog.svelte';
	import LibraryFilters from '#lib/components/LibraryFilters.svelte';
	import LibraryTable from '#lib/components/LibraryTable.svelte';
	import NewTabDialog from '#lib/components/NewTabDialog.svelte';
	import Pager from '#lib/components/Pager.svelte';
	import PlaylistDialog from '#lib/components/PlaylistDialog.svelte';
	import SearchBox from '#lib/components/SearchBox.svelte';
	import UploadList from '#lib/components/UploadList.svelte';
	import { hasFilters, NO_FILTERS, searchString } from '#lib/query.js';
	import type { LibraryItem } from '#lib/types.js';
	import {
		ACCEPTED_FILES,
		droppedFiles,
		pickedFiles,
		pickedFolder,
		uploadTab,
		type DroppedEntry,
		type PickedFile,
		type UploadEntry
	} from '#lib/upload.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let uploads = $state<UploadEntry[]>([]);
	let editing = $state<LibraryItem | null>(null);
	let deleting = $state<LibraryItem | null>(null);
	let collecting = $state<LibraryItem | null>(null);
	let creating = $state(false);
	let importing = $state(false);
	let fileInput: HTMLInputElement;
	let folderInput: HTMLInputElement;
	/** Said when a chosen or dropped folder holds no tab files. */
	let notice = $state('');

	// Uploads run one file at a time, in the order they were added.
	let queue = Promise.resolve();
	let nextKey = 0;

	const refresh = () => invalidate('app:library');

	function upload(files: PickedFile[], fromFolder = false) {
		notice = fromFolder && !files.length ? 'No tab files in that folder.' : '';
		for (const { file, name } of files) {
			const key = nextKey++;
			uploads.push({ key, name, state: 'waiting' });
			queue = queue.then(async () => {
				const entry = uploads.find((candidate) => candidate.key === key);
				if (!entry) return;
				entry.state = 'uploading';
				const result = await uploadTab(resolve('/api/tabs'), file);
				entry.state = result.status;
				if (result.status !== 'rejected') entry.id = result.id;
				if (result.status !== 'imported') entry.reason = result.reason;
				if (!uploads.some((other) => other.state === 'waiting')) await refresh();
			});
		}
	}

	function onpick() {
		if (fileInput.files?.length) upload(pickedFiles(fileInput.files));
		fileInput.value = '';
	}

	function onpickfolder() {
		if (folderInput.files) upload(pickedFolder(folderInput.files), true);
		folderInput.value = '';
	}

	// Drop anywhere on the page. The counter keeps the overlay steady while the
	// pointer moves between child elements, which fire their own enter and leave.
	let dragDepth = $state(0);
	const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false;

	function ondragenter(event: DragEvent) {
		if (!carriesFiles(event)) return;
		event.preventDefault();
		dragDepth++;
	}

	function ondragover(event: DragEvent) {
		if (!carriesFiles(event)) return;
		event.preventDefault();
		if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
	}

	function ondragleave(event: DragEvent) {
		if (!carriesFiles(event)) return;
		dragDepth = Math.max(0, dragDepth - 1);
	}

	function ondrop(event: DragEvent) {
		if (!carriesFiles(event) || !event.dataTransfer) return;
		event.preventDefault();
		dragDepth = 0;
		// The entries must be taken during the event; a dropped folder is then walked.
		const entries = [...event.dataTransfer.items]
			.filter((item) => item.kind === 'file')
			.map((item) => item.webkitGetAsEntry() as DroppedEntry | null);
		if (entries.some((entry) => entry?.isDirectory)) {
			void droppedFiles(entries.filter((entry) => entry !== null)).then((files) =>
				upload(files, true)
			);
		} else if (event.dataTransfer.files.length) {
			upload(pickedFiles(event.dataTransfer.files));
		}
	}
</script>

<svelte:window {ondragenter} {ondragover} {ondragleave} {ondrop} />

<svelte:head>
	<title>Library · tabster</title>
</svelte:head>

<section class="library">
	<div class="toolbar">
		<h1>Library</h1>
		{#if !data.libraryEmpty}
			<span class="muted total">{data.page.total} {data.page.total === 1 ? 'tab' : 'tabs'}</span>
			<div class="search">
				<SearchBox query={data.query} />
			</div>
		{/if}
		<div class="upload">
			<button type="button" onclick={() => (creating = true)}>New tab</button>
			<button
				type="button"
				title="Import the tab files of a folder on the server"
				onclick={() => (importing = true)}
			>
				Import folder
			</button>
			<button type="button" class="primary" onclick={() => fileInput.click()}>Upload</button>
			<button
				type="button"
				title="Upload the tab files of a folder on this computer, subfolders included"
				onclick={() => folderInput.click()}
			>
				Upload folder
			</button>
			<span class="muted hint">or drop files or folders here</span>
		</div>
		<input
			class="visually-hidden"
			type="file"
			multiple
			accept={ACCEPTED_FILES}
			aria-label="Upload tab files"
			tabindex="-1"
			bind:this={fileInput}
			onchange={onpick}
		/>
		<input
			class="visually-hidden"
			type="file"
			webkitdirectory
			aria-label="Upload a folder of tab files"
			tabindex="-1"
			bind:this={folderInput}
			onchange={onpickfolder}
		/>
	</div>

	{#if !data.libraryEmpty}
		<LibraryFilters query={data.query} options={data.filters} />
	{/if}

	{#if notice}<p class="muted notice" role="status">{notice}</p>{/if}

	{#if uploads.length}
		<UploadList entries={uploads} onclear={() => (uploads = [])} />
	{/if}

	{#if data.libraryEmpty}
		<div class="empty">
			<h2>Your library is empty</h2>
			<p class="muted">
				Upload Guitar Pro (.gp, .gp3–.gp5, .gpx), MusicXML, Capella or alphaTex files with the
				Upload button, or drop them anywhere on this page. New tab starts an empty one in the
				editor.
			</p>
		</div>
	{:else if data.page.total === 0}
		<div class="empty">
			{#if hasFilters(data.query)}
				<p>
					No tabs match {data.query.q.trim() ? `“${data.query.q}” and ` : ''}these filters.
				</p>
				<a href={resolve(`/${searchString({ ...data.query, ...NO_FILTERS, page: 1 })}`)}>
					Clear the filters
				</a>
			{:else}
				<p>No tabs match “{data.query.q}”.</p>
				<a href={resolve(`/${searchString({ ...data.query, q: '', page: 1 })}`)}>
					Clear the search
				</a>
			{/if}
		</div>
	{:else}
		<LibraryTable
			items={data.page.items}
			query={data.query}
			onedit={(item: LibraryItem) => {
				editing = item;
			}}
			ondelete={(item: LibraryItem) => {
				deleting = item;
			}}
			onplaylist={(item: LibraryItem) => {
				collecting = item;
			}}
			onmarked={refresh}
		/>
		<Pager query={data.query} page={data.page} />
	{/if}
</section>

{#if dragDepth > 0}
	<div class="drop" aria-hidden="true">
		<p>Drop tab files to upload them</p>
	</div>
{/if}

{#if importing}
	<FolderImportDialog onclose={() => (importing = false)} onfinished={refresh} />
{/if}

{#if creating}
	<NewTabDialog onclose={() => (creating = false)} />
{/if}

{#if editing}
	<EditTabDialog
		item={editing}
		onclose={() => (editing = null)}
		onsaved={async () => {
			editing = null;
			await refresh();
		}}
	/>
{/if}

{#if collecting}
	<PlaylistDialog
		tabId={collecting.id}
		title={collecting.title}
		onclose={() => (collecting = null)}
	/>
{/if}

{#if deleting}
	<DeleteTabDialog
		item={deleting}
		onclose={() => (deleting = null)}
		ondeleted={async () => {
			deleting = null;
			await refresh();
		}}
	/>
{/if}

<style>
	.library {
		display: flex;
		flex-direction: column;
		gap: var(--gap);
		max-width: 72rem;
		margin: 0 auto;
		padding: 1rem;
	}

	.toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--gap);
	}

	.total {
		font-size: 0.9rem;
	}

	.search {
		flex: 1;
		min-width: 12rem;
		max-width: 28rem;
	}

	.upload {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--gap);
		margin-left: auto;
	}

	.hint {
		font-size: 0.85rem;
	}

	.notice {
		margin: 0;
	}

	.empty {
		padding: 3rem 1rem;
		text-align: center;
	}

	.empty h2 {
		margin-bottom: 0.5rem;
	}

	.empty p {
		max-width: 32rem;
		margin: 0 auto 0.5rem;
	}

	.drop {
		position: fixed;
		inset: 0;
		display: grid;
		place-items: center;
		background: color-mix(in srgb, var(--bg) 85%, transparent);
		border: 3px dashed var(--accent);
		pointer-events: none;
		z-index: 10;
	}

	.drop p {
		font-size: 1.3rem;
		font-weight: 650;
		color: var(--accent);
	}

	@media (max-width: 700px) {
		.hint {
			display: none;
		}

		.search {
			order: 1;
			flex-basis: 100%;
			max-width: none;
		}
	}
</style>
