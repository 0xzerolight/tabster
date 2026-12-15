<script lang="ts">
	import { onMount, type Snippet } from 'svelte';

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
	onMount(() => {
		dialog.showModal();
		return () => dialog.close();
	});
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
	{@render children()}
</dialog>

<style>
	dialog {
		width: min(28rem, calc(100vw - 2rem));
		padding: 1rem 1.25rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
		color: var(--text);
	}

	dialog::backdrop {
		background: color-mix(in srgb, var(--bg) 70%, transparent);
	}

	h2 {
		margin-bottom: 0.75rem;
	}
</style>
