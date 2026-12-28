<script lang="ts">
	import { tick } from 'svelte';
	import { invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { navigating } from '$app/state';
	import DeleteTabDialog from '#lib/components/DeleteTabDialog.svelte';
	import EditTabDialog from '#lib/components/EditTabDialog.svelte';
	import FolderImportDialog from '#lib/components/FolderImportDialog.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import LibraryFilters from '#lib/components/LibraryFilters.svelte';
	import LibraryTable from '#lib/components/LibraryTable.svelte';
	import NewTabDialog from '#lib/components/NewTabDialog.svelte';
	import Pager from '#lib/components/Pager.svelte';
	import PlaylistDialog from '#lib/components/PlaylistDialog.svelte';
	import Popover from '#lib/components/Popover.svelte';
	import SearchBox from '#lib/components/SearchBox.svelte';
	import UploadList from '#lib/components/UploadList.svelte';
	import { imported } from '#lib/offline/connection.svelte.js';
	import {
		DEFAULT_SAVED_FILTERS,
		filterString,
		hasFilters,
		libraryQuery,
		NO_FILTERS,
		searchString,
		type SavedFilters
	} from '#lib/query.js';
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

	/** The filters the library opens with, those chosen since the page's data came included. */
	let savedFilters = $derived(data.savedFilters);

	/** Saves a choice of filters; one the server does not take still filters this listing. */
	function saveFilters(change: Partial<SavedFilters>) {
		savedFilters = { ...savedFilters, ...change };
		fetch(resolve('/api/preferences/library'), {
			method: 'PATCH',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(change)
		}).catch(() => {});
	}

	/**
	 * The listing asked for last: the one that is loading, otherwise the one shown.
	 * A filter, a search, an order or a page is added to this one, so that a choice made
	 * before the last one's answer is here keeps that one.
	 */
	let wanted = $derived(
		navigating.to?.route.id === '/'
			? libraryQuery(navigating.to.url.searchParams, savedFilters)
			: data.query
	);

	let uploads = $state<UploadEntry[]>([]);
	let editing = $state<LibraryItem | null>(null);
	let deleting = $state<LibraryItem | null>(null);
	let collecting = $state<LibraryItem | null>(null);
	let creating = $state(false);
	let importing = $state(false);
	/** The "Add tabs" menu. */
	let adding = $state(false);
	const add = (start: () => void) => {
		adding = false;
		start();
	};
	let fileInput: HTMLInputElement;
	let folderInput: HTMLInputElement;
	/** Said when a chosen or dropped folder holds no tab files. */
	let notice = $state('');
	/** What an upload says: the notice, the list of uploads. */
	let feedback: HTMLDivElement;

	// Uploads run one file at a time, in the order they were added.
	let queue = Promise.resolve();
	let nextKey = 0;

	const refresh = () => invalidate('app:library');

	function onimported() {
		imported();
		return refresh();
	}

	/** Null once another page was opened. */
	let card: HTMLElement | null = null;

	/** Gives the focus to a control when what had it is gone from the page. */
	function refocus(control: HTMLElement | null | undefined) {
		if (document.activeElement === document.body) control?.focus({ preventScroll: true });
	}

	/**
	 * Lists the tabs again. When none is left the focus goes to the search, or to
	 * "Add tabs" in an empty library.
	 */
	async function relist() {
		await refresh();
		await tick();
		if (card && !data.page.total) {
			refocus(card.querySelector<HTMLElement>('.search input, .add button'));
		}
	}

	/** After a tab was deleted from its row: the focus goes to the row now in that place, or the last. */
	async function ondeleted() {
		const place = data.page.items.findIndex((item) => item.id === deleting?.id);
		deleting = null;
		await relist();
		if (!card) return;
		const buttons = card.querySelectorAll<HTMLElement>('tbody .delete');
		refocus(buttons[Math.min(place, buttons.length - 1)]);
	}

	function upload(files: PickedFile[], fromFolder = false) {
		notice = fromFolder && !files.length ? 'No tab files in that folder.' : '';
		void showFeedback();
		for (const { file, name } of files) {
			const key = nextKey++;
			uploads.push({ key, name, state: 'waiting' });
			queue = queue.then(async () => {
				const entry = uploads.find((candidate) => candidate.key === key);
				if (!entry) return;
				entry.state = 'uploading';
				const result = await uploadTab(resolve('/api/tabs'), file, data.maxFileBytes);
				entry.state = result.status;
				if (result.status !== 'rejected') entry.id = result.id;
				if (result.status !== 'imported') entry.reason = result.reason;
				if (!uploads.some((other) => other.state === 'waiting')) await refresh();
			});
		}
	}

	/** Shows what an upload says, which is at the top: files may be dropped further down the page. */
	async function showFeedback() {
		await tick();
		feedback.scrollIntoView({ block: 'nearest' });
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
	<title>Library · Tabster</title>
</svelte:head>

<div class="page">
	<section class="card" bind:this={card}>
		<div class="head">
			<h1>Library</h1>
			{#if !data.libraryEmpty}
				<span class="count">{data.page.total} {data.page.total === 1 ? 'tab' : 'tabs'}</span>
				<div class="search">
					<SearchBox query={wanted} />
				</div>
			{/if}
			<div class="add">
				<Popover
					title="Add tabs"
					kind="primary"
					align="end"
					open={adding}
					ontoggle={() => (adding = !adding)}
					onclose={() => (adding = false)}
				>
					{#snippet button()}
						<Icon name="plus" />
						Add tabs
						<Icon name="chevron-down" size={14} />
					{/snippet}
					<ul class="menu">
						<li>
							<button type="button" onclick={() => add(() => fileInput.click())}>
								<Icon name="upload" />
								Upload files…
							</button>
						</li>
						<li>
							<button
								type="button"
								title="The tab files of a folder on this computer, subfolders included"
								onclick={() => add(() => folderInput.click())}
							>
								<Icon name="folder" />
								Upload a folder…
							</button>
						</li>
						<li>
							<button
								type="button"
								title="The tab files of a folder on the server"
								onclick={() => add(() => (importing = true))}
							>
								<Icon name="server" />
								Import a server folder…
							</button>
						</li>
					</ul>
					<hr class="menu-rule" />
					<ul class="menu">
						<li>
							<button type="button" onclick={() => add(() => (creating = true))}>
								<Icon name="file-plus" />
								New blank tab…
							</button>
						</li>
					</ul>
					<p class="menu-label">or drop files or folders anywhere on this page</p>
				</Popover>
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
			<div class="band">
				<LibraryFilters query={wanted} options={data.filters} onsave={saveFilters} />
			</div>
		{/if}

		<div bind:this={feedback}>
			{#if notice}<p class="band muted" role="status">{notice}</p>{/if}
			{#if uploads.length}
				<UploadList entries={uploads} onclear={() => (uploads = [])} />
			{/if}
		</div>

		{#if data.libraryEmpty}
			<div class="empty">
				<Icon name="music" size={28} />
				<h2>Your library is empty</h2>
				<p class="muted">
					Add Guitar Pro (.gp, .gp3–.gp5, .gpx), MusicXML, Capella or alphaTex files with Add tabs,
					or drop them anywhere on this page. A new blank tab starts in the editor.
				</p>
			</div>
		{:else if data.page.total === 0}
			<div class="empty">
				{#if hasFilters(data.query)}
					<p>
						No tabs match {data.query.q.trim() ? `“${data.query.q}” and ` : ''}these filters.
					</p>
					<a
						href={resolve(`/${filterString({ ...wanted, ...NO_FILTERS, page: 1 })}`)}
						onclick={() => saveFilters(DEFAULT_SAVED_FILTERS)}
					>
						Clear the filters
					</a>
				{:else}
					<p>No tabs match “{data.query.q}”.</p>
					<a href={resolve(`/${searchString({ ...wanted, q: '', page: 1 })}`)}>
						Clear the search
					</a>
				{/if}
			</div>
		{:else}
			<LibraryTable
				items={data.page.items}
				query={data.query}
				{wanted}
				onedit={(item: LibraryItem) => {
					editing = item;
				}}
				ondelete={(item: LibraryItem) => {
					deleting = item;
				}}
				onplaylist={(item: LibraryItem) => {
					collecting = item;
				}}
				onmarked={relist}
			/>
			<Pager query={data.query} {wanted} page={data.page} />
		{/if}
	</section>
</div>

{#if dragDepth > 0}
	<div class="drop" aria-hidden="true">
		<p>Drop tab files to upload them</p>
	</div>
{/if}

{#if importing}
	<FolderImportDialog onclose={() => (importing = false)} onfinished={onimported} />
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
	<DeleteTabDialog item={deleting} onclose={() => (deleting = null)} {ondeleted} />
{/if}

<style>
	.card {
		border: 1px solid var(--border);
		border-radius: var(--radius-l);
		background: var(--surface);
	}

	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 0.75rem;
		padding: 0.75rem 1rem;
	}

	.count {
		color: var(--text-3);
	}

	.search {
		flex: 1;
		min-width: 12rem;
		max-width: 22rem;
		margin-left: 0.5rem;
	}

	.add {
		margin-left: auto;
	}

	.band {
		padding: 0.5rem 1rem;
		border-top: 1px solid var(--border);
	}

	.empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.5rem;
		padding: 4rem 1rem;
		border-top: 1px solid var(--border);
		color: var(--text-3);
		text-align: center;
	}

	.empty h2,
	.empty p:not(.muted) {
		color: var(--text);
	}

	.empty p {
		max-width: 32rem;
	}

	.drop {
		position: fixed;
		inset: 0.75rem;
		z-index: 30;
		display: grid;
		place-items: center;
		border: 2px dashed var(--accent);
		border-radius: var(--radius-l);
		background: color-mix(in srgb, var(--bg) 88%, transparent);
		pointer-events: none;
	}

	.drop p {
		color: var(--accent);
		font-size: var(--size-xl);
		font-weight: 650;
	}

	/* A phone: the card is the page. */
	@media (max-width: 40em) {
		.page {
			padding: 0;
		}

		.card {
			border-width: 0 0 1px;
			border-radius: 0;
		}

		.head,
		.band {
			padding-inline: 0.75rem;
		}

		.search {
			order: 1;
			flex-basis: 100%;
			min-width: 0;
			max-width: none;
			margin-left: 0;
		}
	}
</style>
