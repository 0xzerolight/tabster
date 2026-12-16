<script lang="ts">
	import { resolve } from '$app/paths';
	import { AUDIO_EXTENSIONS, AUDIO_FORMATS } from '#lib/extensions.js';
	import { MAX_FILE_BYTES, megabytes, tooLargeReason } from '#lib/limits.js';
	import type { ApiError, AudioSource } from '#lib/types.js';
	import { youtubeVideoId } from '#lib/youtube.js';
	import Dialog from './Dialog.svelte';

	// The audio attached to a tab: attach a file or a YouTube link, rename,
	// remove. The player plays the tab against any of them (the source picker).

	interface Props {
		tabId: number;
		audio: AudioSource[];
		onclose: () => void;
		/** After a source was attached, renamed or removed. */
		onchange: () => unknown;
	}

	let { tabId, audio, onclose, onchange }: Props = $props();

	let kind = $state<'file' | 'youtube'>('file');
	let busy = $state(false);
	let problem = $state('');

	const listUrl = () => resolve('/api/tabs/[id]/audio', { id: String(tabId) });
	const oneUrl = (entry: AudioSource) =>
		resolve('/api/tabs/[id]/audio/[audioId]', { id: String(tabId), audioId: String(entry.id) });

	/** Sends a request; true when it worked, else the problem is shown. */
	async function send(url: string, init: RequestInit): Promise<boolean> {
		busy = true;
		problem = '';
		try {
			const response = await fetch(url, init);
			if (!response.ok) {
				const body = (await response.json().catch(() => null)) as ApiError | null;
				problem = body?.message ?? `The server answered ${response.status}.`;
				return false;
			}
			await onchange();
			return true;
		} catch {
			problem = 'The server could not be reached.';
			return false;
		} finally {
			busy = false;
		}
	}

	async function attach(event: SubmitEvent) {
		event.preventDefault();
		const form = event.currentTarget as HTMLFormElement;
		const data = new FormData(form);
		const text = (name: string) => {
			const value = data.get(name);
			return typeof value === 'string' ? value : '';
		};
		const label = text('label');
		let sent: boolean;
		if (kind === 'file') {
			const file = data.get('file');
			if (!(file instanceof File) || file.size === 0) {
				problem = 'Choose an audio file.';
				return;
			}
			if (file.size > MAX_FILE_BYTES) {
				problem = tooLargeReason();
				return;
			}
			const body = new FormData();
			body.append('file', file);
			body.append('label', label);
			sent = await send(listUrl(), { method: 'POST', body });
		} else {
			const link = text('youtube');
			if (!youtubeVideoId(link)) {
				problem = 'This is not a link to a YouTube video.';
				return;
			}
			sent = await send(listUrl(), {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ youtube: link, label })
			});
		}
		if (sent) form.reset();
	}

	async function rename(entry: AudioSource, input: HTMLInputElement) {
		const label = input.value.replace(/\s+/g, ' ').trim();
		if (!label || label === entry.label) {
			input.value = entry.label;
			return;
		}
		const sent = await send(oneUrl(entry), {
			method: 'PATCH',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ label })
		});
		if (!sent) input.value = entry.label;
	}

	function remove(entry: AudioSource) {
		if (!confirm(`Remove “${entry.label}” from this tab? Its sync points go with it.`)) return;
		void send(oneUrl(entry), { method: 'DELETE' });
	}
</script>

<Dialog title="Audio" {onclose}>
	<p class="intro">
		Play the tab against a recording: an audio file or a YouTube video. Choose it in the player’s
		audio source; sync it there so the cursor follows the music.
	</p>
	{#if audio.length}
		<ul class="list" aria-label="Attached audio">
			{#each audio as entry (entry.id)}
				<li>
					<input
						type="text"
						aria-label={`Label of ${entry.label}`}
						value={entry.label}
						maxlength="100"
						disabled={busy}
						onchange={(event) => rename(entry, event.currentTarget)}
					/>
					<span class="kind">
						{entry.kind === 'youtube' ? 'YouTube' : megabytes(entry.size ?? 0)}
					</span>
					<button
						type="button"
						class="danger"
						aria-label={`Remove ${entry.label}`}
						disabled={busy}
						onclick={() => remove(entry)}
					>
						Remove
					</button>
				</li>
			{/each}
		</ul>
	{:else}
		<p class="hint">No audio attached yet.</p>
	{/if}

	<form onsubmit={attach}>
		<div class="segmented" role="group" aria-label="Attach">
			<button type="button" aria-pressed={kind === 'file'} onclick={() => (kind = 'file')}>
				Audio file
			</button>
			<button type="button" aria-pressed={kind === 'youtube'} onclick={() => (kind = 'youtube')}>
				YouTube link
			</button>
		</div>
		<label>
			Label
			<input type="text" name="label" maxlength="100" placeholder="Original, Backing track…" />
		</label>
		{#if kind === 'file'}
			<label>
				Audio file
				<input type="file" name="file" accept={['audio/*', ...AUDIO_EXTENSIONS].join(',')} />
			</label>
			<p class="hint">{AUDIO_FORMATS}; up to {megabytes(MAX_FILE_BYTES)}.</p>
		{:else}
			<label>
				YouTube link
				<input
					type="text"
					name="youtube"
					inputmode="url"
					autocomplete="off"
					placeholder="https://www.youtube.com/watch?v=…"
				/>
			</label>
			<p class="hint">The video plays from YouTube, so the player needs the internet for it.</p>
		{/if}
		{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
		<div class="buttons">
			<button type="submit" class="primary" disabled={busy}>Attach</button>
			<button type="button" onclick={onclose}>Close</button>
		</div>
	</form>
</Dialog>

<style>
	p {
		margin: 0;
	}

	.intro {
		margin-bottom: var(--gap);
	}

	.list {
		display: grid;
		gap: 0.4rem;
		margin: 0 0 var(--gap);
		padding: 0;
		list-style: none;
	}

	.list li {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	.list input {
		flex: 1;
		min-width: 0;
	}

	.kind,
	.hint {
		color: var(--text-2);
		font-size: 0.85rem;
	}

	.kind {
		white-space: nowrap;
	}

	form {
		display: grid;
		gap: var(--gap);
		padding-top: var(--gap);
		border-top: 1px solid var(--border);
	}

	label {
		display: grid;
		gap: 0.25rem;
		color: var(--text-2);
		font-size: 0.9rem;
	}

	input {
		color: var(--text);
	}

	.segmented {
		display: inline-flex;
		justify-self: start;
	}

	.segmented button {
		border-radius: 0;
	}

	.segmented button:first-child {
		border-radius: var(--radius) 0 0 var(--radius);
	}

	.segmented button:last-child {
		margin-left: -1px;
		border-radius: 0 var(--radius) var(--radius) 0;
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
