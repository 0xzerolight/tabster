<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import Icon from '#lib/components/Icon.svelte';
	import { openModal } from '#lib/components/modal.js';
	import { placePanels } from '#lib/components/placement.js';

	// A modal sheet along the bottom of a small screen, for controls that do
	// not fit beside the main ones. Mounted means open, as Dialog. Popovers in
	// it open in the flow, under their buttons.

	interface Props {
		/** The sheet's heading and accessible name. */
		title: string;
		onclose: () => void;
		children: Snippet;
	}

	let { title, onclose, children }: Props = $props();

	const id = $props.id();
	let dialog: HTMLDialogElement;

	placePanels(() => 'inline');

	onMount(() => openModal(dialog));
</script>

<dialog
	bind:this={dialog}
	class="sheet"
	aria-labelledby={`${id}-title`}
	oncancel={(event) => {
		event.preventDefault();
		onclose();
	}}
	onclick={(event) => {
		// A tap on the backdrop (the dialog itself, outside its content) closes it.
		if (event.target === dialog) onclose();
	}}
>
	<div class="content">
		<header>
			<h2 id={`${id}-title`}>{title}</h2>
			<button type="button" class="ghost icon" aria-label="Close" onclick={onclose}>
				<Icon name="x" />
			</button>
		</header>
		{@render children()}
	</div>
</dialog>

<style>
	.sheet {
		width: 100%;
		max-width: 40rem;
		max-height: 85dvh;
		margin: auto auto 0;
		padding: 0;
		border: 1px solid var(--border);
		border-bottom: 0;
		border-radius: var(--radius-l) var(--radius-l) 0 0;
		background: var(--surface);
		color: var(--text);
		box-shadow: var(--shadow);
	}

	.sheet::backdrop {
		background: var(--backdrop);
	}

	.content {
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
		padding: 0.75rem 1rem calc(1.25rem + env(safe-area-inset-bottom));
	}

	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--gap);
	}
</style>
