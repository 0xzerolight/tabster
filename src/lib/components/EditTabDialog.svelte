<script lang="ts">
	import { resolve } from '$app/paths';
	import { DIFFICULTIES, DIFFICULTY_LABELS, isDifficulty } from '#lib/marks.js';
	import type { ApiError, LibraryItem, TabPatch } from '#lib/types.js';
	import Dialog from './Dialog.svelte';

	interface Props {
		item: LibraryItem;
		onclose: () => void;
		/** Called after the server saved the changes. */
		onsaved: () => void;
	}

	let { item, onclose, onsaved }: Props = $props();

	let saving = $state(false);
	let problem = $state('');

	async function onsubmit(event: SubmitEvent) {
		event.preventDefault();
		const form = new FormData(event.currentTarget as HTMLFormElement);
		const field = (name: string) => {
			const value = form.get(name);
			return typeof value === 'string' ? value : '';
		};
		const difficulty = field('difficulty');
		const patch: TabPatch = {
			title: field('title'),
			artist: field('artist'),
			album: field('album'),
			difficulty: isDifficulty(difficulty) ? difficulty : null
		};
		saving = true;
		problem = '';
		try {
			const response = await fetch(resolve('/api/tabs/[id]', { id: String(item.id) }), {
				method: 'PATCH',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(patch)
			});
			if (!response.ok) {
				const body = (await response.json().catch(() => null)) as ApiError | null;
				problem = body?.message ?? `The server answered ${response.status}.`;
				return;
			}
			onsaved();
		} catch {
			problem = 'The server could not be reached.';
		} finally {
			saving = false;
		}
	}
</script>

<Dialog title="Edit tab" {onclose}>
	<form {onsubmit}>
		<label>
			Title
			<input type="text" name="title" value={item.title} required maxlength="500" />
		</label>
		<label>
			Artist
			<input type="text" name="artist" value={item.artist} maxlength="500" />
		</label>
		<label>
			Album
			<input type="text" name="album" value={item.album} maxlength="500" />
		</label>
		<label>
			Difficulty
			<select name="difficulty" value={item.difficulty ?? ''}>
				<option value="">Not set</option>
				{#each DIFFICULTIES as level (level)}
					<option value={level}>{DIFFICULTY_LABELS[level]}</option>
				{/each}
			</select>
		</label>
		{#if problem}
			<p class="problem" role="alert">{problem}</p>
		{/if}
		<div class="buttons">
			<button type="button" onclick={onclose}>Cancel</button>
			<button type="submit" class="primary" disabled={saving}>Save</button>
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
		color: var(--text);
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
