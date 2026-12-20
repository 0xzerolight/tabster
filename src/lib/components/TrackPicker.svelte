<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
	import Popover from '#lib/components/Popover.svelte';
	import { keyLabel } from '#lib/player/keys.js';
	import type { TrackSound } from '#lib/player/banks.js';
	import type { TabPlayer, TrackInfo } from '#lib/player/player.svelte.js';
	import type { SoundChoice } from '#lib/player/state.js';

	// The shown track and the list to switch it (one track at a time, as on
	// Songsterr), with auto-switch: the button names the track drawn, which
	// during playback may stand in for the chosen one. A track that may sound
	// as an instrument no file can name (a twelve-string guitar, a mandolin, a
	// ukulele) has that choice beside it, and a drum track its kit.

	interface Props {
		player: TabPlayer;
		open: boolean;
		ontoggle: () => void;
		onclose: () => void;
	}

	let { player, open, ontoggle, onclose }: Props = $props();

	let current = $derived(player.tracks[player.shown] ?? player.tracks[player.state.track]);

	const SOUND_NAMES: Record<TrackSound, string> = {
		twelve: '12-string guitar',
		unison: 'Mandolin',
		ukulele: 'Ukulele',
		standard: 'Standard kit',
		jazz: 'Jazz kit',
		brush: 'Brush kit'
	};

	/** What `Automatic` plays on a track: what its name or tuning says it is. */
	function usual(track: TrackInfo): string {
		return track.usual ? SOUND_NAMES[track.usual].toLowerCase() : 'as written';
	}

	function focus(node: HTMLElement) {
		node.focus();
	}
</script>

<Popover
	title="Tracks"
	{open}
	{ontoggle}
	{onclose}
	hint={`Tracks (${keyLabel('tracks')})`}
	disabled={player.tracks.length === 0}
>
	{#snippet button()}
		<Icon name={current?.isPercussion ? 'drum' : 'tracks'} />
		<span class="visually-hidden">Track:</span>
		<span class="name">{current?.name ?? 'Tracks'}</span>
		{#if current?.detail}
			<span class="tuning" aria-hidden="true">{current.detail}</span>
		{/if}
		<Icon name="chevron-down" size={14} />
	{/snippet}
	<ul class="menu">
		{#each player.tracks as track (track.index)}
			{@const selected = track.index === player.state.track}
			<li class={[track.sounds.length > 0 && 'voiced']}>
				{#if selected}
					<button type="button" aria-current="true" use:focus onclick={onclose}>
						<span class="name">{track.name}</span>
						<span class="detail">{track.detail}</span>
					</button>
				{:else}
					<button
						type="button"
						onclick={() => {
							player.showTrack(track.index);
							onclose();
						}}
					>
						<span class="name">{track.name}</span>
						<span class="detail">{track.detail}</span>
					</button>
				{/if}
				{#if track.sounds.length > 0}
					<label class="sound">
						<span aria-hidden="true">{track.isPercussion ? 'Kit' : 'Sound'}</span>
						<select
							aria-label={`Sound of ${track.name}`}
							value={track.choice}
							onchange={(event) =>
								player.setTrackSound(track.index, event.currentTarget.value as SoundChoice)}
						>
							<option value="auto">Automatic ({usual(track)})</option>
							<option value="own">As written</option>
							{#each track.sounds as sound (sound)}
								<option value={sound}>{SOUND_NAMES[sound]}</option>
							{/each}
						</select>
					</label>
				{/if}
			</li>
		{/each}
	</ul>
	<hr class="menu-rule" />
	<label class="auto">
		<input
			type="checkbox"
			checked={player.preferences.autoSwitch}
			onchange={(event) => player.setAutoSwitch(event.currentTarget.checked)}
		/>
		<span>
			Switch tracks automatically
			<span class="detail">
				While this track rests during playback, show another of its kind that plays
			</span>
		</span>
	</label>
</Popover>

<style>
	.name {
		max-width: 12rem;
		overflow: hidden;
		font-weight: 600;
		text-overflow: ellipsis;
	}

	.tuning {
		max-width: 9rem;
		overflow: hidden;
		color: var(--text-3);
		font-weight: 400;
		text-overflow: ellipsis;
	}

	.menu {
		min-width: 15rem;
	}

	.menu button {
		justify-content: space-between;
		gap: 1.5rem;
	}

	.menu .name {
		font-weight: 500;
	}

	/* A track with a choice of sound: the choice under its row. */
	.voiced {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		padding-bottom: 0.25rem;
	}

	.sound {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0 0.5rem;
		color: var(--text-3);
		font-size: var(--size-s);
	}

	.sound select {
		flex: 1;
		min-width: 0;
		color: var(--text);
		font-size: var(--size-s);
	}

	.detail {
		color: var(--text-3);
		font-size: var(--size-s);
		font-weight: 400;
	}

	.auto {
		display: flex;
		align-items: flex-start;
		gap: 0.5rem;
		max-width: 19rem;
		padding: 0.25rem 0.5rem;
	}

	.auto input {
		margin-top: 0.2rem;
	}

	.auto .detail {
		display: block;
	}

	/* A narrow screen: the name alone. */
	@media (max-width: 900px) {
		.tuning {
			display: none;
		}
	}
</style>
