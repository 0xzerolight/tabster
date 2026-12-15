<script lang="ts">
	import { resolve } from '$app/paths';
	import type { ApiError, LibraryItem } from '#lib/types.js';
	import Dialog from './Dialog.svelte';

	interface Props {
		item: LibraryItem;
		onclose: () => void;
		/** Called after the server deleted the tab. */
		ondeleted: () => void;
	}

	let { item, onclose, ondeleted }: Props = $props();

	let deleting = $state(false);
	let problem = $state('');

	async function remove() {
		deleting = true;
		problem = '';
		try {
			const response = await fetch(resolve('/api/tabs/[id]', { id: String(item.id) }), {
				method: 'DELETE'
			});
			// Already gone counts as done.
			if (!response.ok && response.status !== 404) {
				const body = (await response.json().catch(() => null)) as ApiError | null;
				problem = body?.message ?? `The server answered ${response.status}.`;
				return;
			}
			ondeleted();
		} catch {
			problem = 'The server could not be reached.';
		} finally {
			deleting = false;
		}
	}
</script>

<Dialog title="Delete tab?" {onclose}>
	<p>
		“{item.title}”{item.artist ? ` by ${item.artist}` : ''} and all its revisions will be deleted. This
		cannot be undone.
	</p>
	{#if problem}
		<p class="problem" role="alert">{problem}</p>
	{/if}
	<div class="buttons">
		<button type="button" onclick={onclose}>Cancel</button>
		<button type="button" class="danger" onclick={remove} disabled={deleting}>Delete</button>
	</div>
</Dialog>

<style>
	p {
		margin: 0 0 var(--gap);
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
