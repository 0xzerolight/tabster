<script lang="ts">
	import { ACCENT_LABELS, ACCENTS, THEME_LABELS, THEMES, type Theme } from '#lib/appearance.js';
	import { getAppearance } from '#lib/appearance.svelte.js';
	import Icon, { type IconName } from '#lib/components/Icon.svelte';

	// The theme (system, light, dark) and the highlight colour, saved for every
	// browser as soon as one is picked. Shown in the header's menu and in the
	// player's View menu.

	const appearance = getAppearance();
	const id = $props.id();

	const THEME_ICONS: Record<Theme, IconName> = { system: 'monitor', light: 'sun', dark: 'moon' };
</script>

<div class="appearance">
	<div class="row">
		<span id={`${id}-theme`}>Theme</span>
		<div class="segmented" role="group" aria-labelledby={`${id}-theme`}>
			{#each THEMES as theme (theme)}
				<button
					type="button"
					aria-pressed={appearance.theme === theme}
					aria-label={THEME_LABELS[theme]}
					title={theme === 'system' ? 'As the system: light or dark' : THEME_LABELS[theme]}
					onclick={() => appearance.set({ theme })}
				>
					<Icon name={THEME_ICONS[theme]} size={14} />
				</button>
			{/each}
		</div>
	</div>
	<div class="row">
		<span id={`${id}-accent`}>Highlight</span>
		<div class="swatches" role="group" aria-labelledby={`${id}-accent`}>
			{#each ACCENTS as accent (accent)}
				<button
					type="button"
					class="swatch"
					data-accent={accent}
					aria-pressed={appearance.accent === accent}
					aria-label={ACCENT_LABELS[accent]}
					title={ACCENT_LABELS[accent]}
					onclick={() => appearance.set({ accent })}
				></button>
			{/each}
		</div>
	</div>
	{#if appearance.failed}
		<p class="failure" role="alert">The server could not save this.</p>
	{/if}
</div>

<style>
	.appearance {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}

	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1.5rem;
		padding-left: 0.5rem;
	}

	.segmented button {
		width: 2rem;
		padding: 0;
	}

	.swatches {
		display: flex;
		gap: 0.375rem;
		padding-right: 0.125rem;
	}

	/* Each swatch shows its own colour, whichever is chosen. */
	.swatch {
		width: 1.375rem;
		min-height: 1.375rem;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: var(--swatch);
	}

	/* Room for a finger, as far as the dots' gaps allow (see --tap-x in app.css). */
	@media (pointer: coarse) {
		.swatch {
			position: relative;
		}

		.swatch::after {
			position: absolute;
			inset: -0.5rem -0.1875rem;
			content: '';
		}
	}

	.swatch[data-accent='blue'] {
		--swatch: var(--blue);
	}

	.swatch[data-accent='green'] {
		--swatch: var(--green);
	}

	.swatch[data-accent='rust'] {
		--swatch: var(--rust);
	}

	.swatch:hover:not(:disabled),
	.swatch[aria-pressed='true'],
	.swatch[aria-pressed='true']:hover:not(:disabled) {
		background: var(--swatch);
	}

	.swatch[aria-pressed='true'] {
		outline: 2px solid var(--swatch);
		outline-offset: 2px;
	}

	.failure {
		padding-left: 0.5rem;
		color: var(--danger);
		font-size: var(--size-s);
	}
</style>
