<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
	import type { SaveState } from '#lib/player/persist.js';
	import type { TabPlayer } from '#lib/player/player.svelte.js';
	import {
		barOneTime,
		inPlayOrder,
		movePoint,
		nudgePoint,
		placePoint,
		removePoint,
		sameSync,
		syncKey
	} from '#lib/player/sync.js';
	import type { SyncPoint } from '#lib/types.js';

	// Syncs the playing attached source with the tab: where bar 1 starts in the
	// audio, and more points while listening ("Bar starts now" marks the barline
	// nearest the cursor at the audio's current time), listed to nudge or
	// delete. Each change applies at once and is saved with the source; Undo
	// takes back the last one, then the one before it.

	interface Props {
		player: TabPlayer;
		/** The sync points' save to the server. */
		saving: SaveState;
		onclose: () => void;
	}

	let { player, saving, onclose }: Props = $props();

	/** One click of the nudge buttons, in milliseconds. */
	const NUDGE = 10;

	let audio = $derived(player.syncSource);
	let points = $derived(inPlayOrder(audio?.sync ?? [], player.played));
	let first = $derived(player.played[0]);
	let barOne = $derived(barOneTime(points));
	/** Every point but bar 1's first time, which has its own field. */
	let listed = $derived(
		points.filter((point) => !(first && point.bar === first.bar && point.occurrence === 0))
	);
	let ready = $derived(player.status.audio === 'ready');

	/** The points before each change made here, with the source they are of. */
	let before = $state.raw<{ id: number; sync: SyncPoint[] }[]>([]);
	let undoable = $derived(before.findLast((entry) => entry.id === audio?.id) ?? null);

	/** Makes a change of the points, and keeps them as they were for Undo. */
	function change(apply: () => void) {
		const old = audio;
		apply();
		if (!old || !audio || sameSync(old.sync, audio.sync)) return;
		before = [...before, { id: old.id, sync: old.sync }];
	}

	const setPoints = (next: SyncPoint[]) => change(() => player.setSync(next));

	function undo() {
		const last = undoable;
		if (!last) return;
		before = before.filter((entry) => entry !== last);
		player.setSync(last.sync);
	}

	const seconds = (ms: number) => (ms / 1000).toFixed(3);
	const ordinal = (n: number) =>
		`${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`;
	const barName = (point: SyncPoint) =>
		`Bar ${point.bar + 1}${point.occurrence > 0 ? ` (${ordinal(point.occurrence + 1)} time)` : ''}`;

	/** The typed time in seconds as milliseconds; null when it is not a time. */
	function typed(input: HTMLInputElement): number | null {
		const value = input.valueAsNumber;
		return Number.isFinite(value) && value >= 0 ? Math.round(value * 1000) : null;
	}

	function setBarOne(input: HTMLInputElement) {
		const time = typed(input);
		if (time === null || !first) {
			input.value = seconds(barOne);
			return;
		}
		const point = { bar: first.bar, occurrence: first.occurrence, time };
		setPoints(placePoint(points, point, player.played));
	}

	function nudgeBarOne(delta: number) {
		if (!first) return;
		const key = syncKey(first);
		const current = points.some((point) => syncKey(point) === key)
			? points
			: placePoint(
					points,
					{ bar: first.bar, occurrence: first.occurrence, time: 0 },
					player.played
				);
		setPoints(nudgePoint(current, key, delta, player.played));
	}

	function move(point: SyncPoint, input: HTMLInputElement) {
		const time = typed(input);
		if (time === null) {
			input.value = seconds(point.time);
			return;
		}
		setPoints(movePoint(points, syncKey(point), time, player.played));
	}

	const SAVE_TEXT: Record<SaveState, string> = {
		idle: 'Saved',
		pending: 'Saving…',
		error: 'Not saved: the server could not be reached',
		conflict: 'Not saved: changed in another window, whose points are shown'
	};
</script>

{#if audio}
	<section class="sync" aria-label="Sync editor">
		<header>
			<h2>Sync “{audio.label}”</h2>
			<p class="muted">
				Set where bar 1 starts. If the cursor drifts, play and press “Bar starts now” as a bar
				begins; then nudge the points until the cursor sits on the music.
			</p>
			<span class="save" class:failure={saving === 'error' || saving === 'conflict'} role="status">
				{SAVE_TEXT[saving]}
			</span>
			<button type="button" class="primary" onclick={onclose}>Done</button>
		</header>
		<div class="tools">
			<label class="time">
				Bar 1 starts at
				<input
					type="number"
					min="0"
					step="0.001"
					aria-label="Bar 1 starts at (seconds)"
					value={seconds(barOne)}
					onchange={(event) => setBarOne(event.currentTarget)}
				/>
				s
			</label>
			<button
				type="button"
				aria-label="Bar 1 earlier"
				title={`${NUDGE} ms earlier`}
				class="icon"
				onclick={() => nudgeBarOne(-NUDGE)}
			>
				<Icon name="minus" />
			</button>
			<button
				type="button"
				aria-label="Bar 1 later"
				title={`${NUDGE} ms later`}
				class="icon"
				onclick={() => nudgeBarOne(NUDGE)}
			>
				<Icon name="plus" />
			</button>
			<button
				type="button"
				disabled={!ready}
				title="Bar 1 starts at the audio’s current time"
				onclick={() => change(() => player.markBar(true))}
			>
				Bar 1 starts now
			</button>
			<button
				type="button"
				disabled={!ready}
				title="The barline nearest the cursor is at the audio’s current time (Enter repeats it)"
				onclick={() => change(() => player.markBar())}
			>
				Bar starts now
			</button>
			<button
				type="button"
				disabled={!undoable}
				title="Take back the last change of the sync points"
				onclick={undo}
			>
				<Icon name="undo" />
				Undo
			</button>
		</div>
		{#if listed.length}
			<ol class="points" aria-label="Sync points">
				{#each listed as point (syncKey(point))}
					<li>
						<span class="bar">{barName(point)}</span>
						<input
							type="number"
							min="0"
							step="0.001"
							aria-label={`${barName(point)} starts at (seconds)`}
							value={seconds(point.time)}
							onchange={(event) => move(point, event.currentTarget)}
						/>
						<button
							type="button"
							class="icon"
							aria-label={`${barName(point)} earlier`}
							title={`${NUDGE} ms earlier`}
							onclick={() => setPoints(nudgePoint(points, syncKey(point), -NUDGE, player.played))}
						>
							<Icon name="minus" />
						</button>
						<button
							type="button"
							class="icon"
							aria-label={`${barName(point)} later`}
							title={`${NUDGE} ms later`}
							onclick={() => setPoints(nudgePoint(points, syncKey(point), NUDGE, player.played))}
						>
							<Icon name="plus" />
						</button>
						<button
							type="button"
							class="ghost icon"
							aria-label={`Delete ${barName(point)}`}
							title="Delete this point"
							onclick={() => setPoints(removePoint(points, syncKey(point)))}
						>
							<Icon name="trash" />
						</button>
					</li>
				{/each}
			</ol>
		{:else}
			<p class="muted empty">No more points: the tab’s tempo is assumed from bar 1 on.</p>
		{/if}
	</section>
{/if}

<style>
	.sync {
		display: grid;
		gap: 0.5rem;
		padding: 0.625rem 1rem;
		border-bottom: 1px solid var(--border);
		background: var(--surface);
	}

	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem var(--gap);
	}

	h2 {
		font-size: var(--size-m);
	}

	header p {
		flex: 1 1 20rem;
		font-size: var(--size-s);
	}

	.save {
		color: var(--text-3);
		font-size: var(--size-s);
	}

	.failure {
		color: var(--danger);
	}

	.tools,
	.points li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.375rem;
	}

	.time {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		color: var(--text-2);
	}

	input[type='number'] {
		width: 6.5rem;
		color: var(--text);
		font-family: var(--mono);
	}

	.points {
		/* Rows close together in a list that scrolls: no taps past the buttons' own edges. */
		--tap-y: 0px;
		display: grid;
		gap: 0.25rem;
		max-height: 9rem;
		margin: 0;
		padding: 0;
		overflow: auto;
		list-style: none;
	}

	.bar {
		min-width: 8.5rem;
		color: var(--text-2);
	}

	.empty {
		font-size: var(--size-s);
	}

	/* A phone on its side: the notation and the video keep most of the height. */
	@media (max-height: 31.25em) {
		.sync {
			max-height: 40dvh;
			overflow: auto;
		}

		header p {
			display: none;
		}
	}
</style>
