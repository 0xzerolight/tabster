<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
	import Popover from '#lib/components/Popover.svelte';
	import type { TabPlayer } from '#lib/player/player.svelte.js';
	import { VOLUME_LIMITS } from '#lib/player/state.js';

	// Volume, mute and solo per track, the master volume and the clicks' volume.

	interface Props {
		player: TabPlayer;
		open: boolean;
		ontoggle: () => void;
		onclose: () => void;
		/** While audio other than the synth plays: the mixer has nothing to mix. */
		disabled?: boolean;
	}

	let { player, open, ontoggle, onclose, disabled = false }: Props = $props();

	let soloed = $derived(player.mixer.some((mix) => mix.solo));
</script>

<Popover
	title="Mixer"
	{open}
	{ontoggle}
	{onclose}
	{disabled}
	align="end"
	label="Mixer"
	hint={disabled ? 'Mixer (synth only)' : 'Volume, mute and solo for each track'}
	kind="ghost"
>
	{#snippet button()}
		<Icon name="mixer" />
		<span class="dock-label" aria-hidden="true">Mixer</span>
	{/snippet}
	<table>
		<tbody>
			{#each player.tracks as track (track.index)}
				{@const mix = player.mixer[track.index]}
				<tr class:silent={mix.mute || (soloed && !mix.solo)}>
					<th scope="row">{track.name}</th>
					<td>
						<input
							type="range"
							aria-label={`Volume: ${track.name}`}
							min={VOLUME_LIMITS.min}
							max={VOLUME_LIMITS.max}
							value={mix.volume}
							oninput={(event) =>
								player.setTrackVolume(track.index, Number(event.currentTarget.value))}
						/>
					</td>
					<td>
						<button
							type="button"
							class="toggle"
							aria-label={`Mute ${track.name}`}
							aria-pressed={mix.mute}
							title="Mute (M for the shown track)"
							onclick={() => player.setMute(track.index, !mix.mute)}
						>
							M
						</button>
					</td>
					<td>
						<button
							type="button"
							class="toggle"
							aria-label={`Solo ${track.name}`}
							aria-pressed={mix.solo}
							title="Solo (Alt+M for the shown track)"
							onclick={() => player.setSolo(track.index, !mix.solo)}
						>
							S
						</button>
					</td>
				</tr>
			{/each}
		</tbody>
	</table>
	<label class="master">
		<span>Master volume</span>
		<input
			type="range"
			min={VOLUME_LIMITS.min}
			max={VOLUME_LIMITS.max}
			value={player.preferences.masterVolume}
			oninput={(event) => player.setMasterVolume(Number(event.currentTarget.value))}
		/>
	</label>
	<label class="master" title="The metronome and the count-in">
		<span>Click volume</span>
		<input
			type="range"
			min={VOLUME_LIMITS.min}
			max={VOLUME_LIMITS.max}
			value={player.preferences.clickVolume}
			oninput={(event) => player.setClickVolume(Number(event.currentTarget.value))}
		/>
	</label>
</Popover>

<style>
	table {
		width: auto;
	}

	th,
	td {
		padding: 0.1875rem 0.25rem;
		border: 0;
	}

	th {
		max-width: 10rem;
		overflow: hidden;
		color: var(--text);
		font-size: var(--size-m);
		font-weight: 500;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	tr.silent th {
		color: var(--text-3);
	}

	input[type='range'] {
		width: 7rem;
	}

	/* In the phone's sheet the names give way, so that every button is in it. */
	:global(.panel.inline) table {
		width: 100%;
		table-layout: fixed;
	}

	:global(.panel.inline) td {
		width: 2.25rem;
	}

	:global(.panel.inline) td:has(input) {
		width: clamp(4.5rem, 28vw, 7.5rem);
	}

	:global(.panel.inline) td input {
		width: 100%;
	}

	.toggle {
		width: 1.75rem;
		min-height: 1.625rem;
		padding: 0;
		font-size: var(--size-s);
		font-weight: 600;
	}

	.master {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.5rem 0.25rem 0.125rem;
		border-top: 1px solid var(--border);
		color: var(--text-2);
	}

	.master + .master {
		padding-top: 0;
		border-top: 0;
	}
</style>
