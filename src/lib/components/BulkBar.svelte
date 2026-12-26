<script lang="ts">
	import { inTurn, type BulkAction, type BulkProgress, type BulkTask } from '#lib/bulk.js';
	import type { LibraryItem } from '#lib/types.js';
	import BulkDialog from './BulkDialog.svelte';
	import Icon, { type IconName } from './Icon.svelte';

	// What can be done with the library's selected tabs. The bar stays at the
	// window's bottom edge while any are selected, counts a change as it goes
	// through them, and then says how many were done and names the ones that failed.

	interface Props {
		/** The selected tabs, in the table's order. */
		items: LibraryItem[];
		/** The listing they are in: the last change's result goes with it. */
		address: string;
		/** Deselects them all. */
		onclear: () => void;
		/** After a change went through them, to list the tabs again. */
		onchanged: () => unknown;
	}

	let { items, address, onclear, onchanged }: Props = $props();

	const ACTIONS: { action: BulkAction; label: string; icon: IconName }[] = [
		{ action: 'details', label: 'Set artist/album', icon: 'edit' },
		{ action: 'difficulty', label: 'Set difficulty', icon: 'gauge' },
		{ action: 'playlist', label: 'Add to playlist', icon: 'playlist' },
		{ action: 'delete', label: 'Delete', icon: 'trash' }
	];

	// While a change runs its buttons are aria-disabled, not disabled: the closed
	// dialog gives the focus back to the one that opened it.

	/** The dialog that is open, with the tabs selected when it opened. */
	let asking = $state.raw<{ action: BulkAction; items: LibraryItem[] } | null>(null);
	let running = $state.raw<{ task: BulkTask; progress: BulkProgress } | null>(null);
	let result = $derived.by<{ task: BulkTask; progress: BulkProgress } | null>(() => {
		void address;
		return null;
	});

	const count = (number: number) => `${number} ${number === 1 ? 'tab' : 'tabs'}`;

	async function run(task: BulkTask, tabs: LibraryItem[]) {
		asking = null;
		result = null;
		const progress = await inTurn(tabs, task.change, (step) => {
			running = { task, progress: step };
		});
		try {
			await onchanged();
		} finally {
			running = null;
			result = { task, progress };
		}
	}

	function dismiss() {
		result = null;
		onclear();
	}
</script>

{#if items.length || running || result}
	<section aria-label="Selected tabs">
		<div class="said">
			<div role="status" aria-busy={running !== null}>
				{#if running}
					{@const { total, done, failed } = running.progress}
					<p>
						{running.task.doing}: {done} of {total} done{failed.length
							? `, ${failed.length} failed`
							: ''}…
					</p>
				{:else}
					{#if result}
						{@const { done, failed } = result.progress}
						<p>
							{count(done)}
							{result.task.did}{failed.length ? `, ${failed.length} failed:` : '.'}
						</p>
						{#if failed.length}
							<ul class="problem">
								{#each failed as failure (failure.id)}
									<li>“{failure.title}”: {failure.reason}</li>
								{/each}
							</ul>
						{/if}
					{/if}
					{#if items.length}<p class="count">{items.length} selected</p>{/if}
				{/if}
			</div>
			{#if !running}
				<button
					type="button"
					class="ghost icon"
					aria-label={items.length ? 'Clear the selection' : 'Dismiss'}
					title={items.length ? 'Clear the selection' : 'Dismiss'}
					onclick={dismiss}
				>
					<Icon name="x" />
				</button>
			{/if}
		</div>
		{#if items.length}
			<div class="actions">
				{#each ACTIONS as { action, label, icon } (action)}
					<button
						type="button"
						class={{ danger: action === 'delete' }}
						aria-disabled={running !== null}
						onclick={() => {
							if (!running) asking = { action, items };
						}}
					>
						<Icon name={icon} />
						{label}
					</button>
				{/each}
			</div>
		{/if}
	</section>
{/if}

{#if asking}
	{@const { action, items: tabs } = asking}
	<BulkDialog
		{action}
		items={tabs}
		onclose={() => (asking = null)}
		onrun={(task: BulkTask) => void run(task, tabs)}
	/>
{/if}

<style>
	/* Stuck to the window's edge, past the page's own padding there. */
	section {
		position: sticky;
		bottom: -1.5rem;
		container-type: inline-size;
		z-index: 10;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem 1rem;
		padding: 0.5rem 1rem;
		border-top: 1px solid var(--border-strong);
		border-radius: 0 0 var(--radius-l) var(--radius-l);
		background: var(--surface);
	}

	.said {
		display: flex;
		align-items: center;
		gap: 0.25rem;
		min-width: 0;
	}

	.said button {
		align-self: flex-start;
	}

	.count {
		font-weight: 600;
	}

	ul {
		max-height: min(8rem, 25vh);
		margin: 0.25rem 0;
		padding-left: 1.125rem;
		overflow-y: auto;
		overflow-wrap: anywhere;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	/* A phone: the count over the buttons, two in a row. */
	@media (max-width: 40em) {
		section {
			bottom: 0;
			padding: 0.375rem 0.75rem 0.625rem;
			border-radius: 0;
		}

		.said {
			flex-basis: 100%;
			justify-content: space-between;
		}

		.actions {
			display: grid;
			flex: 1;
			grid-template-columns: 1fr 1fr;
		}
	}

	/* Large text on a phone: one row that scrolls sideways, so the bar leaves room for the list. */
	@container (max-width: 17.5rem) {
		.actions {
			display: flex;
			flex-wrap: nowrap;
			overflow-x: auto;
			padding: 0.25rem;
		}

		.actions button {
			flex: none;
		}
	}
</style>
