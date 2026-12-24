<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { openModal } from '#lib/components/modal.js';

	interface Props {
		/** The dialog's heading. */
		title: string;
		/** Called when the dialog closes by Escape or by the form's cancel button. */
		onclose: () => void;
		children: Snippet;
	}

	let { title, onclose, children }: Props = $props();

	let dialog: HTMLDialogElement;

	// Mounted means open: the parent renders the dialog only while it is wanted.
	onMount(() => openModal(dialog));
</script>

<dialog
	bind:this={dialog}
	aria-labelledby="dialog-title"
	oncancel={(event) => {
		event.preventDefault();
		onclose();
	}}
>
	<h2 id="dialog-title">{title}</h2>
	<div class="body">
		{@render children()}
	</div>
</dialog>

<style>
	dialog {
		width: min(28rem, calc(100vw - 2rem));
		max-height: calc(100dvh - 2rem);
		padding: 1.125rem 1.25rem 1.25rem;
		border: 1px solid var(--border);
		border-radius: var(--radius-l);
		background: var(--surface);
		color: var(--text);
		box-shadow: var(--shadow);
	}

	dialog::backdrop {
		background: var(--backdrop);
	}

	h2 {
		margin-bottom: 0.875rem;
	}

	/* One rhythm for whatever a dialog holds: text, fields, its buttons. The column
	   is the dialog's width, never its widest field's. */
	.body {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--gap);
	}
</style>
