<script lang="ts">
	import Popover from '#lib/components/Popover.svelte';
	import type { TabPlayer } from '#lib/player/player.svelte.js';
	import { VOLUME_LIMITS } from '#lib/player/state.js';

	// Volume, mute and solo per track, and the master volume.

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
	hint={disabled ? 'Mixer (synth only)' : 'Mixer'}
>
	{#snippet button()}Mixer{/snippet}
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
</Popover>

<style>
	table {
		width: auto;
	}

	th,
	td {
		padding: 0.25rem 0.35rem;
		border: 0;
	}

	th {
		max-width: 10rem;
		overflow: hidden;
		color: var(--text);
		font-size: 0.9rem;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	tr.silent th {
		color: var(--muted);
	}

	input[type='range'] {
		width: 7rem;
	}

	.toggle {
		width: 2rem;
		padding: 0.2rem;
		font-family: var(--mono);
		font-size: 0.8rem;
	}

	.master {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		padding-top: 0.5rem;
		border-top: 1px solid var(--border);
	}
</style>
