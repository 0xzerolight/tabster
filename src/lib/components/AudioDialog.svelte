<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { AUDIO_EXTENSIONS, AUDIO_FORMATS } from '#lib/extensions.js';
	import { megabytes, tooLargeReason } from '#lib/limits.js';
	import type { ApiError, AudioSource } from '#lib/types.js';
	import { youtubeVideoId } from '#lib/youtube.js';
	import Dialog from './Dialog.svelte';
	import Icon from './Icon.svelte';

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

	/** The largest file the server takes, from the layout's data. */
	let maxFileBytes = $derived(page.data.maxFileBytes as number);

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
			if (file.size > maxFileBytes) {
				problem = tooLargeReason(maxFileBytes);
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
		const file =
			entry.kind === 'file' ? ' The file moves to the archive folder on the server.' : '';
		const question = `Remove “${entry.label}” from this tab? Its sync points go with it.${file}`;
		if (!confirm(question)) return;
		void send(oneUrl(entry), { method: 'DELETE' });
	}
</script>

<Dialog title="Audio" {onclose}>
	<p>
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
						class="ghost icon"
						aria-label={`Remove ${entry.label}`}
						title="Remove"
						disabled={busy}
						onclick={() => remove(entry)}
					>
						<Icon name="trash" />
					</button>
				</li>
			{/each}
		</ul>
	{:else}
		<p class="hint">No audio attached yet.</p>
	{/if}

	<form class="form" onsubmit={attach}>
		<div class="segmented" role="group" aria-label="Attach">
			<button type="button" aria-pressed={kind === 'file'} onclick={() => (kind = 'file')}>
				Audio file
			</button>
			<button type="button" aria-pressed={kind === 'youtube'} onclick={() => (kind = 'youtube')}>
				YouTube link
			</button>
		</div>
		<label class="field">
			Label
			<input type="text" name="label" maxlength="100" placeholder="Original, Backing track…" />
		</label>
		{#if kind === 'file'}
			<label class="field">
				Audio file
				<input type="file" name="file" accept={['audio/*', ...AUDIO_EXTENSIONS].join(',')} />
			</label>
			<p class="hint">
				{AUDIO_FORMATS}{Number.isFinite(maxFileBytes) ? `; up to ${megabytes(maxFileBytes)}` : ''}.
			</p>
		{:else}
			<label class="field">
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
	.list {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 0.375rem;
		margin: 0;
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

	.kind {
		color: var(--text-3);
		font-size: var(--size-s);
		white-space: nowrap;
	}

	form {
		padding-top: var(--gap);
		border-top: 1px solid var(--border);
	}

	.segmented {
		justify-self: start;
	}
</style>
