<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import type { TrackSpec } from '#lib/editor/tracks.js';
	import { DENOMINATORS, MAX_NUMERATOR, TEMPO_LIMITS } from '#lib/music.js';
	import { standardTuning, TITLE_MAX_LENGTH } from '#lib/tunings.js';
	import type { ApiError, Tab } from '#lib/types.js';
	import Dialog from './Dialog.svelte';
	import TrackFields from './TrackFields.svelte';

	// "New tab" on the library page: a title, one fretted track, the opening
	// tempo and time signature. The server makes the tab with a few empty bars
	// as revision 1, and the tab opens in the editor.

	interface Props {
		onclose: () => void;
	}

	let { onclose }: Props = $props();

	/** Guitar Pro's default for a new track: steel-string guitar in standard tuning. */
	let track = $state<TrackSpec>({ name: '', instrument: 25, tuning: standardTuning(6), capo: 0 });
	let tempo = $state(120);
	let numerator = $state(4);
	let denominator = $state(4);
	let creating = $state(false);
	let problem = $state('');

	async function onsubmit(event: SubmitEvent) {
		event.preventDefault();
		const form = new FormData(event.currentTarget as HTMLFormElement);
		const field = (name: string) => {
			const value = form.get(name);
			return typeof value === 'string' ? value : '';
		};
		creating = true;
		problem = '';
		try {
			const response = await fetch(resolve('/api/tabs'), {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					title: field('title'),
					artist: field('artist'),
					track,
					tempo,
					timeSignature: { numerator, denominator }
				})
			});
			const body = (await response.json().catch(() => null)) as Tab | ApiError | null;
			if (!response.ok || !body || !('id' in body)) {
				problem =
					(body && 'message' in body ? body.message : null) ??
					`The server answered ${response.status}.`;
				return;
			}
			await goto(resolve('/tab/[id]?edit', { id: String(body.id) }));
		} catch {
			problem = 'The server could not be reached.';
		} finally {
			creating = false;
		}
	}
</script>

<Dialog title="New tab" {onclose}>
	<form {onsubmit}>
		<label>
			Title
			<input type="text" name="title" required maxlength={TITLE_MAX_LENGTH} />
		</label>
		<label>
			Artist
			<input type="text" name="artist" maxlength={TITLE_MAX_LENGTH} />
		</label>
		<TrackFields bind:spec={track} named={false} />
		<div class="row">
			<label>
				Tempo (BPM)
				<input
					type="number"
					min={TEMPO_LIMITS.min}
					max={TEMPO_LIMITS.max}
					required
					bind:value={tempo}
				/>
			</label>
			<label>
				Beats per bar
				<input type="number" min="1" max={MAX_NUMERATOR} required bind:value={numerator} />
			</label>
			<label>
				Note value
				<select bind:value={denominator}>
					{#each DENOMINATORS as value (value)}
						<option {value}>{value}</option>
					{/each}
				</select>
			</label>
		</div>
		{#if problem}
			<p class="problem" role="alert">{problem}</p>
		{/if}
		<div class="buttons">
			<button type="button" onclick={onclose}>Cancel</button>
			<button type="submit" class="primary" disabled={creating}>Create</button>
		</div>
	</form>
</Dialog>

<style>
	form {
		display: grid;
		gap: var(--gap);
	}

	label {
		display: grid;
		gap: 0.25rem;
		font-size: 0.9rem;
		color: var(--text-2);
	}

	input,
	select {
		width: 100%;
		color: var(--text);
	}

	.row {
		display: flex;
		gap: var(--gap);
	}

	.row label {
		flex: 1 1 0;
	}

	.problem {
		margin: 0;
		color: var(--danger);
	}

	.buttons {
		display: flex;
		justify-content: flex-end;
		gap: 0.5rem;
	}
</style>
