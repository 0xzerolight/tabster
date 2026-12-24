<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';

	// Why a small control (a star, a tick, a menu) went back to what it was: over
	// the foot of the window, because beside the control there is no room for words.

	interface Props {
		message: string;
		ondismiss: () => void;
	}

	let { message, ondismiss }: Props = $props();
</script>

<span class="save-problem" role="alert">
	{message}
	<button type="button" class="ghost icon" aria-label="Dismiss" onclick={ondismiss}>
		<Icon name="x" size={14} />
	</button>
</span>

<style>
	/* Above the player's transport. */
	.save-problem {
		position: fixed;
		bottom: calc(5rem + env(safe-area-inset-bottom));
		left: 50%;
		z-index: 40;
		display: flex;
		align-items: center;
		gap: 0.5rem;
		width: max-content;
		max-width: calc(100vw - 1.5rem);
		padding: 0.25rem 0.25rem 0.25rem 0.875rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
		color: var(--danger);
		font-size: var(--size-m);
		font-weight: 500;
		text-align: left;
		white-space: normal;
		box-shadow: var(--shadow);
		transform: translateX(-50%);
	}
</style>
