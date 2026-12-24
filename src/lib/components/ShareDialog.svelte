<script lang="ts">
	import { resolve } from '$app/paths';
	import type { EditorSession } from '#lib/editor/session.svelte.js';
	import type { ApiError, Share } from '#lib/types.js';
	import Dialog from './Dialog.svelte';

	// Share a tab: a link with an unguessable token that opens a read-only
	// player for this tab only, and revoking it. The link shows the saved
	// revision, so a tab with a draft offers to save that first.

	interface Props {
		tabId: number;
		/** The tab's live link, if it has one. */
		share: Share | null;
		/** The tab's editor, which has its draft. */
		editor: EditorSession | null;
		onclose: () => void;
		/** After a link was made or revoked. */
		onchange: () => unknown;
	}

	let { tabId, share, editor, onclose, onchange }: Props = $props();

	/** The link as made or revoked here, once it was; the page's data until then. */
	let changed = $state<{ share: Share | null } | null>(null);
	let current = $derived(changed ? changed.share : share);
	let busy = $state(false);
	let problem = $state('');
	let copied = $state(false);
	let input = $state<HTMLInputElement>();
	/** The draft was saved here, as this revision. */
	let saved = $state<number | null>(null);

	let url = $derived(
		current ? new URL(resolve('/s/[token]', { token: current.token }), location.origin).href : ''
	);

	const endpoint = () => resolve('/api/tabs/[id]/share', { id: String(tabId) });

	async function send(method: 'POST' | 'DELETE') {
		busy = true;
		problem = '';
		copied = false;
		try {
			const response = await fetch(endpoint(), { method });
			if (!response.ok && !(method === 'DELETE' && response.status === 404)) {
				const body = (await response.json().catch(() => null)) as ApiError | null;
				problem = body?.message ?? `The server answered ${response.status}.`;
				return;
			}
			changed = { share: method === 'POST' ? ((await response.json()) as Share) : null };
			await onchange();
		} catch {
			problem = 'The server could not be reached.';
		} finally {
			busy = false;
		}
	}

	async function saveDraft(from: EditorSession) {
		busy = true;
		problem = '';
		if (await from.saveRevision()) saved = from.revision.number;
		else problem = from.error ?? '';
		busy = false;
	}

	async function copy() {
		// The clipboard needs a secure context (https or localhost); elsewhere the
		// link is selected for the owner to copy.
		try {
			await navigator.clipboard.writeText(url);
			copied = true;
		} catch {
			input?.select();
		}
	}
</script>

<Dialog title="Share this tab" {onclose}>
	{#if current}
		<p>
			Anyone with this link can open this tab in a read-only player: play it and use the practice
			tools, but not edit it, see your library or change anything.
		</p>
		<div class="link">
			<input
				type="text"
				readonly
				aria-label="Share link"
				value={url}
				bind:this={input}
				onfocus={(event) => event.currentTarget.select()}
			/>
			<button type="button" onclick={copy}>{copied ? 'Copied' : 'Copy'}</button>
		</div>
		<p class="hint">
			Behind a reverse proxy, exposing <code>/s/</code> with <code>/_app/</code>,
			<code>/font/</code> and <code>/sounds/</code> is enough for the link to work.
		</p>
	{:else}
		<p>
			Make a link that opens this tab in a read-only player: play it and use the practice tools,
			nothing else. You can revoke it at any time.
		</p>
	{/if}
	{#if editor?.hasDraft}
		<div class="draft">
			<p>
				This tab has an unsaved draft. The link shows revision {editor.revision.number}, without the
				draft’s edits.
				{#if editor.olderDraft}
					The draft was made from another revision: open it in the editor before you save it.
				{/if}
			</p>
			{#if !editor.olderDraft}
				<button type="button" disabled={busy || editor.busy} onclick={() => saveDraft(editor)}>
					Save revision
				</button>
			{/if}
		</div>
	{:else if saved !== null}
		<p role="status">The draft is saved: the link shows revision {saved}.</p>
	{/if}
	{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
	<div class="buttons">
		{#if current}
			<button type="button" class="danger" disabled={busy} onclick={() => send('DELETE')}>
				Revoke link
			</button>
		{:else}
			<button type="button" class="primary" disabled={busy} onclick={() => send('POST')}>
				Create link
			</button>
		{/if}
		<button type="button" onclick={onclose}>Close</button>
	</div>
</Dialog>

<style>
	.draft {
		display: grid;
		justify-items: start;
		gap: 0.625rem;
		padding: 0.625rem 0.75rem;
		border-radius: var(--radius);
		background: var(--surface-2);
	}

	.link {
		display: flex;
		gap: 0.5rem;
	}

	.link input {
		flex: 1;
		min-width: 0;
		font-family: var(--mono);
	}
</style>
