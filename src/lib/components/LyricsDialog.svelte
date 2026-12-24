<script lang="ts">
	import { untrack } from 'svelte';
	import Dialog from '#lib/components/Dialog.svelte';
	import { MAX_LYRIC_LINES } from '#lib/editor/names.js';
	import type { EditorSession } from '#lib/editor/session.svelte.js';

	// The lyrics of the caret's track: one text a line (a verse), each sung from
	// a bar of its own.

	interface Props {
		session: EditorSession;
		onclose: () => void;
	}

	let { session, onclose }: Props = $props();

	let lines = $state(
		untrack(() => session.lyrics()).map(({ text, startBar }) => ({ text, from: startBar + 1 }))
	);

	const given = ({ text, from }: { text: string; from: number }) => ({ text, startBar: from - 1 });

	/** How many syllables of each line find no note. */
	let left = $derived(lines.map((line) => session.wordsLeft(given(line))));

	function submit(event: SubmitEvent) {
		event.preventDefault();
		session.perform('lyrics', { variant: lines.map(given) });
		onclose();
	}
</script>

<Dialog title="Lyrics" {onclose}>
	<form class="form" onsubmit={submit}>
		<p class="hint">
			One syllable goes to each note of this track. A space or a hyphen starts the next one, “+”
			keeps two words on one note, “_” skips a note.
		</p>
		{#each lines as line, index (index)}
			<div class="line">
				<label class="field">
					Line {index + 1}
					<textarea rows="3" placeholder="Hap-py birth-day to you" bind:value={line.text}
					></textarea>
				</label>
				<label class="field from">
					From bar
					<input
						type="number"
						aria-label="Line {index + 1} from bar"
						min="1"
						max={session.barCount}
						required
						bind:value={line.from}
					/>
				</label>
				{#if left[index]}
					<p class="hint" role="status">
						{left[index]}
						{left[index] === 1 ? 'syllable has' : 'syllables have'} no note left and will be dropped.
					</p>
				{/if}
			</div>
		{/each}
		{#if lines.length < MAX_LYRIC_LINES}
			<button type="button" class="add" onclick={() => lines.push({ text: '', from: 1 })}>
				Add a line
			</button>
		{/if}
		<div class="buttons">
			<button type="button" onclick={onclose}>Cancel</button>
			<button type="submit" class="primary">Apply</button>
		</div>
	</form>
</Dialog>

<style>
	.line {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 5rem;
		gap: 0.375rem var(--gap);
	}

	.from {
		align-self: start;
	}

	.line .hint {
		grid-column: 1 / -1;
	}

	.add {
		justify-self: start;
	}
</style>
