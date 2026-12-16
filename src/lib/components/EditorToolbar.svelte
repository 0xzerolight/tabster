<script lang="ts">
	import Dialog from '#lib/components/Dialog.svelte';
	import Popover from '#lib/components/Popover.svelte';
	import { placePanels } from '#lib/components/placement.js';
	import { EDITOR_ACTIONS, type EditorAction } from '#lib/editor/actions.js';
	import { editorKeyLabel } from '#lib/editor/keys.js';
	import { DURATION_NAMES, DURATIONS } from '#lib/editor/model.js';
	import type { EditorPanel, EditorSession } from '#lib/editor/session.svelte.js';
	import { MAX_REPEAT_COUNT } from '#lib/editor/structure.js';
	import { DENOMINATORS, MAX_NUMERATOR, TEMPO_LIMITS } from '#lib/music.js';
	import { BEND_AMOUNTS, BEND_SHAPES, HARMONICS, SLIDES } from '#lib/editor/techniques.js';
	import { checkTrackSpec, type TrackSpec } from '#lib/editor/tracks.js';
	import { GM_PROGRAMS } from '#lib/music.js';
	import { standardTuning } from '#lib/tunings.js';
	import TrackFields from './TrackFields.svelte';

	// The tab editor's bar, shown under the header while the editor is open:
	// the caret, rhythm buttons, undo, the draft's state, saving a revision,
	// discarding the draft and the list of editor keys.

	interface Props {
		session: EditorSession;
		/** Which of the bar's panels is open (the page owns it, so Escape closes it). */
		panel: EditorPanel | null;
		ontoggle: (panel: EditorPanel) => void;
		onclose: () => void;
		/** Called after a revision was saved or the draft discarded. */
		onsaved: () => void;
		/** A phone: the tools in one row that scrolls sideways, and a fret pad for want of keys. */
		compact?: boolean;
	}

	let { session, panel, ontoggle, onclose, onsaved, compact = false }: Props = $props();

	// The row that scrolls sideways would clip a panel opening below its button.
	placePanels(() => (compact ? 'fixed' : 'below'));

	/** The fret pad's moves and delete, beside its digits. */
	const PAD: { action: EditorAction; text: string }[] = [
		{ action: 'left', text: '←' },
		{ action: 'up', text: '↑' },
		{ action: 'down', text: '↓' },
		{ action: 'right', text: '→' },
		{ action: 'deleteNote', text: '⌫' }
	];

	let note = $state('');
	let discarding = $state(false);
	/** The bar dialog that is open: time signature, tempo or repeat end. */
	let barDialog = $state<'time' | 'tempo' | 'repeat' | null>(null);
	let numerator = $state(4);
	let denominator = $state(4);
	let tempo = $state(120);
	let repeatCount = $state(2);
	/** The track dialog that is open: add, settings, instrument change or delete. */
	let trackDialog = $state<'add' | 'edit' | 'instrument' | 'delete' | null>(null);
	let trackForm = $state<TrackSpec>({ name: '', instrument: 25, tuning: [], capo: 0 });
	/** -1: no change at this bar. */
	let instrumentForm = $state(-1);
	let trackProblem = $state('');

	/** Opens a track dialog from the Track menu, filled in from the caret's track. */
	function openTrackDialog(which: 'add' | 'edit' | 'instrument' | 'delete') {
		onclose();
		const track = session.track;
		if (!track) return;
		trackProblem = '';
		if (which === 'add') {
			trackForm = { name: '', instrument: 25, tuning: standardTuning(6), capo: 0 };
		} else if (which === 'edit') {
			trackForm = { ...track.spec, tuning: [...track.spec.tuning] };
		} else if (which === 'instrument') {
			instrumentForm = track.instrumentChange ?? -1;
		}
		trackDialog = which;
	}

	function submitTrack(event: SubmitEvent) {
		event.preventDefault();
		const track = session.track;
		if (!track) return;
		if (trackDialog === 'instrument') {
			session.perform('instrumentChange', { variant: instrumentForm < 0 ? null : instrumentForm });
		} else if (trackDialog === 'delete') {
			session.perform('deleteTrack');
		} else {
			const form = $state.snapshot(trackForm);
			// A track without strings keeps none; the check wants a tuning.
			const checked = checkTrackSpec(
				track.fretted || trackDialog === 'add' ? form : { ...form, tuning: standardTuning(6) }
			);
			if ('error' in checked) {
				trackProblem = checked.error;
				return;
			}
			const spec = track.fretted || trackDialog === 'add' ? checked.spec : form;
			session.perform(trackDialog === 'add' ? 'addTrack' : 'editTrack', { variant: spec });
		}
		trackDialog = null;
	}

	/** Opens a bar dialog from the Bar menu, filled in from the caret's bar. */
	function openBarDialog(which: 'time' | 'tempo' | 'repeat') {
		onclose();
		const info = session.caret?.barInfo;
		if (info) {
			numerator = info.numerator;
			denominator = info.denominator;
			tempo = Math.round(info.tempo);
			repeatCount = info.repeatCount || 2;
		}
		barDialog = which;
	}

	function submitBar(event: SubmitEvent) {
		event.preventDefault();
		if (barDialog === 'time') {
			session.perform('timeSignature', { variant: { numerator, denominator } });
		} else if (barDialog === 'tempo') {
			session.perform('tempo', { value: tempo });
		} else if (barDialog === 'repeat') {
			session.perform('repeatEnd', { value: repeatCount });
		}
		barDialog = null;
	}

	const DURATION_SYMBOLS: Record<number, string> = {
		1: '1',
		2: '½',
		4: '¼',
		8: '⅛',
		16: '1/16',
		32: '1/32',
		64: '1/64'
	};

	const REPEAT_COUNTS = Array.from({ length: MAX_REPEAT_COUNT - 1 }, (_, index) => index + 2);

	const DRAFT_TEXT = {
		none: 'No changes',
		pending: 'Saving…',
		saved: 'Draft saved',
		error: 'Not saved, retrying…'
	} as const;

	/** A tooltip: what the button does, and its keys if it has any. */
	function hint(action: EditorAction, text: string = EDITOR_ACTIONS[action].label): string {
		const keys = editorKeyLabel(action);
		return keys ? `${text} (${keys})` : text;
	}

	function run(action: EditorAction, value?: number) {
		session.perform(action, { value });
	}

	/** A menu's choice: runs the action with the variant and closes the menu. */
	function choose(action: EditorAction, variant: unknown) {
		session.perform(action, { variant });
		onclose();
	}

	const has = (name: string) => caret?.techniques.includes(name) ?? false;
	const hasAny = (prefix: string) =>
		caret?.techniques.some((name) => name.startsWith(prefix)) ?? false;

	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (await session.saveRevision(note.trim())) {
			note = '';
			onclose();
			onsaved();
		}
	}

	async function discard() {
		if (await session.discardDraft()) {
			discarding = false;
			onsaved();
		}
	}

	/** Editor keys for the help panel: one row per action that has keys. */
	const KEY_ROWS = (Object.keys(EDITOR_ACTIONS) as EditorAction[])
		.map((action) => ({ keys: editorKeyLabel(action), label: EDITOR_ACTIONS[action].label }))
		.filter((row) => row.keys !== '');

	let caret = $derived(session.caret);
	/** What copy and cut take: the selected bars, or the caret's bar. */
	let barsText = $derived(
		session.selection
			? session.selection.start === session.selection.end
				? `bar ${session.selection.start + 1}`
				: `bars ${session.selection.start + 1}–${session.selection.end + 1}`
			: `bar ${caret?.bar ?? ''}`
	);
	let fillText = $derived(
		caret?.fill === 'short' ? 'Bar not full' : caret?.fill === 'long' ? 'Bar too full' : ''
	);
</script>

<section class={['editor', compact && 'compact']} aria-label="Tab editor">
	<div class="status">
		{#if session.loading}
			<p class="muted" role="status">Loading…</p>
		{:else if !session.editable}
			<p class="muted" role="status">
				The editor cannot edit this track yet: only fretted instruments (guitar, bass, ukulele…) can
				be edited. Pick another track.
			</p>
		{:else if caret}
			<output class="caret" aria-label="Caret">
				Bar {caret.bar} · Beat {caret.beat} · String {caret.string} · {caret.fret === null
					? 'No note'
					: `Fret ${caret.fret}${caret.tied ? ' (tied)' : ''}`}
				{#if fillText}<span class="warning">· {fillText}</span>{/if}
			</output>
			<output class="caret muted" aria-label="Bar">
				{caret.barInfo.numerator}/{caret.barInfo.denominator} · {Math.round(caret.barInfo.tempo)} BPM
				{#if caret.barInfo.repeatStart}· Repeat start{/if}
				{#if caret.barInfo.repeatCount}· Repeat ×{caret.barInfo.repeatCount}{/if}
				{#if session.track?.instrumentChange != null}
					· {GM_PROGRAMS[session.track.instrumentChange]} from here
				{/if}
			</output>
		{/if}
		<div class="draft">
			<span
				class="state"
				class:failure={session.draftState === 'error'}
				role="status"
				title={`Revision ${session.revision.number} is the saved one; edits go to a draft first.`}
			>
				{#if !session.hasDraft}
					Revision {session.revision.number}
				{:else if session.draftProblem}
					Not saved
				{:else}
					{DRAFT_TEXT[session.draftState]}
				{/if}
			</span>
			<Popover
				title="Save revision"
				open={panel === 'save'}
				ontoggle={() => ontoggle('save')}
				{onclose}
				align="end"
				hint="Save the draft as the tab's next revision"
				disabled={!session.hasDraft || session.busy}
			>
				{#snippet button()}Save revision{/snippet}
				<form onsubmit={save}>
					<label>
						Note <span class="muted">(optional)</span>
						<input type="text" bind:value={note} maxlength="500" placeholder="What changed" />
					</label>
					<button type="submit" class="primary" disabled={session.busy}>
						Save as revision {session.revision.number + 1}
					</button>
				</form>
			</Popover>
			<button
				type="button"
				class="danger"
				disabled={!session.hasDraft || session.busy}
				onclick={() => (discarding = true)}
			>
				Discard draft
			</button>
			<Popover
				title="Editor keys"
				open={panel === 'keys'}
				ontoggle={() => ontoggle('keys')}
				{onclose}
				align="end"
				label="Editor keys"
				hint="Editor keys"
			>
				{#snippet button()}?{/snippet}
				<dl>
					<dt>E</dt>
					<dd>Open or close the editor</dd>
					<dt>Click</dt>
					<dd>Put the caret on a beat or a note</dd>
					{#each KEY_ROWS as row (row.label)}
						<dt>{row.keys}</dt>
						<dd>{row.label}</dd>
					{/each}
					<dt>Space</dt>
					<dd>Play or pause</dd>
				</dl>
			</Popover>
		</div>
	</div>
	{#if session.track && !session.loading}
		<div class="tools">
			{#if caret && session.editable}
				<div class="group" role="group" aria-label="Rhythm">
					<div class="segmented" role="group" aria-label="Duration">
						{#each DURATIONS as duration (duration)}
							<button
								type="button"
								aria-label={DURATION_NAMES[duration]}
								aria-pressed={caret.duration === duration}
								title={`${DURATION_NAMES[duration]} (${editorKeyLabel('shorter')} shorter, ${editorKeyLabel('longer')} longer)`}
								onclick={() => run('duration', duration)}
							>
								{DURATION_SYMBOLS[duration]}
							</button>
						{/each}
					</div>
					<button
						type="button"
						aria-pressed={caret.dotted}
						title={hint('dot')}
						onclick={() => run('dot')}
					>
						Dotted
					</button>
					<button
						type="button"
						aria-pressed={caret.triplet}
						title={hint('triplet')}
						onclick={() => run('triplet')}
					>
						Triplet
					</button>
					<button
						type="button"
						aria-pressed={caret.rest}
						title={hint('rest', 'Make the beat a rest')}
						onclick={() => run('rest')}
					>
						Rest
					</button>
					<button
						type="button"
						aria-pressed={caret.tied}
						title={hint('tie')}
						onclick={() => run('tie')}
					>
						Tie
					</button>
				</div>
				<div class="group" role="group" aria-label="Techniques">
					<button
						type="button"
						aria-pressed={has('hammer')}
						title={hint('hammer')}
						onclick={() => run('hammer')}
					>
						H/P
					</button>
					<Popover
						title="Slide"
						open={panel === 'slide'}
						ontoggle={() => ontoggle('slide')}
						{onclose}
						label="Slide"
						hint={`Slides (${editorKeyLabel('slide')} shift, ${editorKeyLabel('legatoSlide')} legato)`}
					>
						{#snippet button()}<span class:on={hasAny('slide:')}>Slide ▾</span>{/snippet}
						<div class="menu">
							{#each SLIDES as slide (slide.kind)}
								<button
									type="button"
									aria-pressed={has(`slide:${slide.kind}`)}
									onclick={() => choose('slide', slide.kind)}
								>
									{slide.label}
								</button>
							{/each}
						</div>
					</Popover>
					<Popover
						title="Bend"
						open={panel === 'bend'}
						ontoggle={() => ontoggle('bend')}
						{onclose}
						label="Bend"
						hint={hint('bend')}
					>
						{#snippet button()}<span class:on={hasAny('bend:')}>Bend ▾</span>{/snippet}
						<table class="bends">
							<tbody>
								{#each BEND_SHAPES as shape (shape.shape)}
									<tr>
										<th scope="row">{shape.label}</th>
										{#each BEND_AMOUNTS as amount (amount.amount)}
											<td>
												<button
													type="button"
													aria-label={`${shape.label}, ${amount.label === 'Full' ? 'full' : `${amount.label} tone`}`}
													aria-pressed={has(`bend:${shape.shape}:${amount.amount}`)}
													onclick={() =>
														choose('bend', { shape: shape.shape, amount: amount.amount })}
												>
													{amount.label}
												</button>
											</td>
										{/each}
									</tr>
								{/each}
							</tbody>
						</table>
						<button type="button" disabled={!hasAny('bend:')} onclick={() => choose('bend', null)}>
							No bend
						</button>
					</Popover>
					<Popover
						title="Vibrato"
						open={panel === 'vibrato'}
						ontoggle={() => ontoggle('vibrato')}
						{onclose}
						label="Vibrato"
						hint={`Vibrato (${editorKeyLabel('vibrato')}; wide ${editorKeyLabel('wideVibrato')})`}
					>
						{#snippet button()}<span class:on={hasAny('vibrato:')}>Vibrato ▾</span>{/snippet}
						<div class="menu">
							<button
								type="button"
								aria-pressed={has('vibrato:slight')}
								onclick={() => choose('vibrato', 'slight')}
							>
								Vibrato
							</button>
							<button
								type="button"
								aria-pressed={has('vibrato:wide')}
								onclick={() => choose('vibrato', 'wide')}
							>
								Wide vibrato
							</button>
						</div>
					</Popover>
					<button
						type="button"
						aria-pressed={has('palmMute')}
						title={hint('palmMute')}
						onclick={() => run('palmMute')}
					>
						P.M.
					</button>
					<Popover
						title="Harmonic"
						open={panel === 'harmonic'}
						ontoggle={() => ontoggle('harmonic')}
						{onclose}
						label="Harmonic"
						hint={`Harmonics (${editorKeyLabel('harmonic')} natural)`}
					>
						{#snippet button()}<span class:on={hasAny('harmonic:')}>Harm. ▾</span>{/snippet}
						<div class="menu">
							{#each HARMONICS as harmonic (harmonic.kind)}
								<button
									type="button"
									aria-pressed={has(`harmonic:${harmonic.kind}`)}
									onclick={() => choose('harmonic', harmonic.kind)}
								>
									{harmonic.label}
								</button>
							{/each}
						</div>
					</Popover>
					<button
						type="button"
						aria-pressed={has('tap')}
						title={hint('tap')}
						onclick={() => run('tap')}
					>
						Tap
					</button>
					<button
						type="button"
						aria-pressed={has('dead')}
						title={hint('deadNote')}
						aria-label="Dead note"
						onclick={() => run('deadNote')}
					>
						X
					</button>
					<button
						type="button"
						aria-pressed={has('ghost')}
						title={hint('ghostNote')}
						aria-label="Ghost note"
						onclick={() => run('ghostNote')}
					>
						( )
					</button>
					<button
						type="button"
						aria-pressed={has('letRing')}
						title={hint('letRing')}
						onclick={() => run('letRing')}
					>
						Let ring
					</button>
					<Popover
						title="Accent"
						open={panel === 'accent'}
						ontoggle={() => ontoggle('accent')}
						{onclose}
						label="Accent"
						hint={hint('accent')}
					>
						{#snippet button()}<span class:on={hasAny('accent:')}>&gt; ▾</span>{/snippet}
						<div class="menu">
							<button
								type="button"
								aria-pressed={has('accent:normal')}
								onclick={() => choose('accent', 'normal')}
							>
								Accent
							</button>
							<button
								type="button"
								aria-pressed={has('accent:heavy')}
								onclick={() => choose('accent', 'heavy')}
							>
								Heavy accent
							</button>
						</div>
					</Popover>
				</div>
				<div class="group" role="group" aria-label="Beats">
					<button type="button" title={hint('insertBeat')} onclick={() => run('insertBeat')}>
						Insert beat
					</button>
					<button type="button" title={hint('deleteBeat')} onclick={() => run('deleteBeat')}>
						Delete beat
					</button>
				</div>
				<div class="group" role="group" aria-label="Bars">
					<Popover
						title="Bar"
						open={panel === 'bar'}
						ontoggle={() => ontoggle('bar')}
						{onclose}
						label="Bar"
						hint="Bars: insert, delete, time signature, tempo, repeats"
					>
						{#snippet button()}Bar ▾{/snippet}
						<div class="menu">
							<button
								type="button"
								title={hint('insertBarBefore')}
								onclick={() => choose('insertBarBefore', undefined)}
							>
								Insert bar before
							</button>
							<button type="button" onclick={() => choose('insertBarAfter', undefined)}>
								Insert bar after
							</button>
							<button
								type="button"
								class="danger"
								title={hint('deleteBar')}
								onclick={() => choose('deleteBar', undefined)}
							>
								Delete bar
							</button>
							<hr />
							<button type="button" title={hint('copy')} onclick={() => choose('copy', undefined)}>
								Copy {barsText}
							</button>
							<button type="button" title={hint('cut')} onclick={() => choose('cut', undefined)}>
								Cut {barsText}
							</button>
							<button
								type="button"
								title={hint('paste')}
								disabled={session.clipboardBars === 0}
								onclick={() => choose('paste', undefined)}
							>
								Paste{session.clipboardBars
									? ` ${session.clipboardBars} ${session.clipboardBars === 1 ? 'bar' : 'bars'}`
									: ''}
							</button>
							<hr />
							<button type="button" onclick={() => openBarDialog('time')}>Time signature…</button>
							<button type="button" onclick={() => openBarDialog('tempo')}>Tempo…</button>
							<hr />
							<button
								type="button"
								aria-pressed={caret.barInfo.repeatStart}
								onclick={() => choose('repeatStart', undefined)}
							>
								Repeat start
							</button>
							<button
								type="button"
								aria-pressed={caret.barInfo.repeatCount > 0}
								onclick={() => openBarDialog('repeat')}
							>
								Repeat end…
							</button>
						</div>
					</Popover>
				</div>
			{/if}
			<div class="group" role="group" aria-label="Track">
				<Popover
					title="Track"
					open={panel === 'track'}
					ontoggle={() => ontoggle('track')}
					{onclose}
					label="Track"
					hint="Tracks: add one, its settings, an instrument change, delete it"
				>
					{#snippet button()}Track ▾{/snippet}
					<div class="menu">
						<button type="button" onclick={() => openTrackDialog('add')}>Add track…</button>
						<button type="button" onclick={() => openTrackDialog('edit')}> Track settings… </button>
						<button
							type="button"
							disabled={session.track?.percussion}
							aria-pressed={session.track?.instrumentChange != null}
							onclick={() => openTrackDialog('instrument')}
						>
							Instrument change…
						</button>
						<hr />
						<button
							type="button"
							class="danger"
							disabled={(session.track?.count ?? 1) < 2}
							onclick={() => openTrackDialog('delete')}
						>
							Delete track
						</button>
					</div>
				</Popover>
			</div>
			<div class="group" role="group" aria-label="History">
				<button
					type="button"
					title={hint('undo')}
					disabled={!session.canUndo}
					onclick={() => run('undo')}
				>
					Undo
				</button>
				<button
					type="button"
					title={hint('redo')}
					disabled={!session.canRedo}
					onclick={() => run('redo')}
				>
					Redo
				</button>
			</div>
		</div>
	{/if}
	{#if compact && caret && session.editable && !session.loading}
		<div class="pad" role="group" aria-label="Fret pad">
			{#each { length: 10 }, digit (digit)}
				<button
					type="button"
					title={digit === 1 || digit === 2
						? `Fret ${digit}; tap a second digit soon after for 10 to 24`
						: `Fret ${digit}`}
					onclick={() => run('fret', digit)}
				>
					{digit}
				</button>
			{/each}
			{#each PAD as { action, text } (action)}
				<button
					type="button"
					aria-label={EDITOR_ACTIONS[action].label}
					title={EDITOR_ACTIONS[action].label}
					onclick={() => run(action)}
				>
					{text}
				</button>
			{/each}
		</div>
	{/if}
	{#if session.draftProblem}
		<p class="failure problem" role="alert">{session.draftProblem}</p>
	{/if}
	{#if session.error}
		<p class="failure problem" role="alert">{session.error}</p>
	{/if}
</section>

{#if barDialog}
	<Dialog
		title={barDialog === 'time' ? 'Time signature' : barDialog === 'tempo' ? 'Tempo' : 'Repeat end'}
		onclose={() => (barDialog = null)}
	>
		<form class="bar-form" onsubmit={submitBar}>
			{#if barDialog === 'time'}
				<p class="muted">From bar {caret?.bar} to the next change of time signature.</p>
				<div class="row">
					<label>
						Beats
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
			{:else if barDialog === 'tempo'}
				<label>
					Beats per minute at bar {caret?.bar}
					<input
						type="number"
						min={TEMPO_LIMITS.min}
						max={TEMPO_LIMITS.max}
						required
						bind:value={tempo}
					/>
				</label>
			{:else}
				<label>
					Times played, repeat ending at bar {caret?.bar}
					<select bind:value={repeatCount}>
						<option value={0}>No repeat end</option>
						{#each REPEAT_COUNTS as count (count)}
							<option value={count}>{count}</option>
						{/each}
					</select>
				</label>
			{/if}
			<div class="buttons">
				<button type="button" onclick={() => (barDialog = null)}>Cancel</button>
				<button type="submit" class="primary">Apply</button>
			</div>
		</form>
	</Dialog>
{/if}

{#if trackDialog && session.track}
	{@const track = session.track}
	<Dialog
		title={trackDialog === 'add'
			? 'Add track'
			: trackDialog === 'edit'
				? 'Track settings'
				: trackDialog === 'instrument'
					? 'Instrument change'
					: 'Delete track?'}
		onclose={() => (trackDialog = null)}
	>
		<form class="bar-form" onsubmit={submitTrack}>
			{#if trackDialog === 'add'}
				<TrackFields bind:spec={trackForm} />
			{:else if trackDialog === 'edit'}
				<TrackFields
					bind:spec={trackForm}
					stringed={track.fretted}
					instrumentShown={!track.percussion}
				/>
				{#if track.fretted && trackForm.tuning.length < track.spec.tuning.length}
					<p class="muted">
						Notes on the strings taken away (the lowest) are deleted; frets stay as they are.
					</p>
				{/if}
			{:else if trackDialog === 'instrument'}
				<label>
					Instrument from bar {track.bar} on
					<select bind:value={instrumentForm}>
						<option value={-1}>No change at this bar</option>
						{#each GM_PROGRAMS as name, program (program)}
							<option value={program}>{name}</option>
						{/each}
					</select>
				</label>
			{:else}
				<p>
					“{track.spec.name}” and its notes in every bar are removed from the draft. Undo brings it
					back.
				</p>
			{/if}
			{#if trackProblem}<p class="failure" role="alert">{trackProblem}</p>{/if}
			<div class="buttons">
				<button type="button" onclick={() => (trackDialog = null)}>Cancel</button>
				<button type="submit" class={trackDialog === 'delete' ? 'danger' : 'primary'}>
					{trackDialog === 'add'
						? 'Add track'
						: trackDialog === 'delete'
							? 'Delete track'
							: 'Apply'}
				</button>
			</div>
		</form>
	</Dialog>
{/if}

{#if discarding}
	<Dialog title="Discard the draft?" onclose={() => (discarding = false)}>
		<p class="discard">
			Every edit since revision {session.revision.number} will be lost. The tab stays as revision
			{session.revision.number}.
		</p>
		<div class="buttons">
			<button type="button" onclick={() => (discarding = false)}>Cancel</button>
			<button type="button" class="danger" disabled={session.busy} onclick={discard}>
				Discard
			</button>
		</div>
	</Dialog>
{/if}

<style>
	.editor {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		padding: 0.4rem 1rem 0.5rem;
		border-bottom: 1px solid var(--border);
		background: var(--surface);
	}

	.status,
	.tools,
	.draft {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
	}

	.status {
		gap: 0.4rem var(--gap);
	}

	.status p,
	.problem {
		margin: 0;
	}

	.caret {
		font-family: var(--mono);
		font-size: 0.9rem;
		white-space: nowrap;
	}

	.warning,
	.failure {
		color: var(--danger);
	}

	.draft {
		margin-left: auto;
	}

	.tools button {
		padding: 0.3rem 0.65rem;
	}

	/* A phone: one row of tools to scroll sideways, and the fret pad under it. */
	.compact {
		padding: 0.3rem 0.75rem 0.4rem;
	}

	.compact .tools {
		flex-wrap: nowrap;
		overflow-x: auto;
		padding-bottom: 0.25rem;
		scrollbar-width: thin;
	}

	.compact .group {
		flex: none;
		flex-wrap: nowrap;
	}

	.pad {
		display: grid;
		grid-template-columns: repeat(10, 1fr);
		gap: 0.3rem;
	}

	.pad button {
		min-height: 2.5rem;
		padding: 0;
		font-family: var(--mono);
	}

	@media (min-width: 641px) {
		.pad {
			grid-template-columns: repeat(15, 1fr);
		}
	}

	/* Related controls together, a rule between groups. */
	.group {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.3rem;
		padding-right: 0.5rem;
		border-right: 1px solid var(--border);
	}

	.group:last-child {
		border-right: 0;
	}

	/* A menu button whose variant the caret's note has. */
	.on {
		text-decoration: underline 2px var(--accent);
		text-underline-offset: 3px;
	}

	.menu {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}

	.menu button {
		justify-content: flex-start;
	}

	hr {
		width: 100%;
		margin: 0.15rem 0;
		border: 0;
		border-top: 1px solid var(--border);
	}

	.bar-form p {
		margin: 0;
		font-size: 0.9rem;
	}

	.row {
		display: flex;
		gap: var(--gap);
	}

	.row label {
		flex: 1;
	}

	.bends {
		width: auto;
	}

	.bends th,
	.bends td {
		padding: 0.15rem 0.2rem;
		border: 0;
		white-space: nowrap;
	}

	.tools .bends button {
		min-width: 2.6rem;
		padding: 0.2rem 0.4rem;
	}

	.state {
		font-size: 0.85rem;
		white-space: nowrap;
	}

	.problem {
		font-size: 0.9rem;
	}

	.segmented {
		display: inline-flex;
	}

	.tools .segmented button {
		min-width: 2.4rem;
		padding-inline: 0.5rem;
		border-radius: 0;
	}

	.segmented button:first-child {
		border-radius: var(--radius) 0 0 var(--radius);
	}

	.segmented button:last-child {
		border-radius: 0 var(--radius) var(--radius) 0;
	}

	.segmented button + button {
		margin-left: -1px;
	}

	form,
	label {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}

	label {
		font-size: 0.9rem;
	}

	dl {
		display: grid;
		width: min(26rem, calc(100vw - 3rem));
		grid-template-columns: max-content 1fr;
		gap: 0.3rem 0.8rem;
		margin: 0;
		font-size: 0.9rem;
	}

	dt {
		font-family: var(--mono);
		white-space: nowrap;
	}

	dd {
		margin: 0;
	}

	.discard {
		margin: 0 0 var(--gap);
	}

	.buttons {
		display: flex;
		justify-content: flex-end;
		gap: 0.5rem;
	}
</style>
