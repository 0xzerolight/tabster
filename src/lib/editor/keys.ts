// The editor's keys. Songsterr documents none besides E, so these are Guitar
// Pro 8's (Windows names; Ctrl is Cmd on a Mac). In the editor they take
// precedence over the player's keys (#lib/player/keys.ts), so T, S, P and L
// are techniques there, not the player's panels; keys the editor does not
// bind, Space among them, still reach the player. To add a key, add a binding
// here for an action of actions.ts.

import { isTypingTarget, normaliseKey, type KeyPress } from '#lib/player/keys.js';
import type { EditorAction } from './actions';

export interface EditorBinding {
	/** `KeyboardEvent.key`, lowercase for letters. */
	key: string;
	/** Shift must be up (false, the default), down (true), or either ('any', for symbols some layouts shift). */
	shift?: boolean | 'any';
	/** Ctrl (or Cmd) must be down. Without it, Ctrl and Cmd combinations stay the browser's. */
	ctrl?: boolean;
	/** Whether a held key repeats the action. */
	repeat?: boolean;
	action: EditorAction;
	/** The digit a number key types. */
	value?: number;
	/** How the key is written in tooltips and the help panel. */
	label: string;
}

const digits: EditorBinding[] = Array.from({ length: 10 }, (_, digit) => ({
	key: String(digit),
	// The number row of some layouts (AZERTY) types its digits with Shift.
	shift: 'any',
	action: 'fret',
	value: digit,
	label: '0–9'
}));

export const EDITOR_KEYS: readonly EditorBinding[] = [
	...digits,
	// Not repeated: after the note, a held key would go on with the beats.
	{ key: 'Backspace', action: 'deleteNote', label: 'Backspace' },
	{ key: 'Delete', action: 'deleteNote', label: 'Delete' },
	{ key: '+', shift: 'any', action: 'shorter', label: '+' },
	{ key: '=', action: 'shorter', label: '+' },
	{ key: '-', shift: 'any', action: 'longer', label: '−' },
	{ key: '_', shift: 'any', action: 'longer', label: '−' },
	{ key: '.', shift: 'any', action: 'dot', label: '.' },
	{ key: 'r', action: 'rest', label: 'R' },
	{ key: 'l', action: 'tie', label: 'L' },
	{ key: '/', shift: 'any', action: 'triplet', label: '/' },
	{ key: 'Insert', ctrl: true, action: 'insertBeat', label: 'Ctrl+Insert' },
	{ key: 'Delete', shift: true, action: 'deleteBeat', label: 'Shift+Delete' },
	{ key: 'Insert', shift: true, action: 'insertBarBefore', label: 'Shift+Insert' },
	{ key: 'Delete', ctrl: true, action: 'deleteBar', label: 'Ctrl+Delete' },
	{ key: 'h', action: 'hammer', label: 'H' },
	{ key: 's', action: 'slide', label: 'S' },
	{ key: 's', shift: true, action: 'legatoSlide', label: 'Shift+S' },
	{ key: 'b', action: 'bend', label: 'B' },
	{ key: 'v', action: 'vibrato', label: 'V' },
	{ key: 'w', action: 'wideVibrato', label: 'W' },
	{ key: 'p', action: 'palmMute', label: 'P' },
	{ key: '*', shift: 'any', action: 'harmonic', label: '*' },
	{ key: 't', action: 'tap', label: 'T' },
	{ key: 'x', action: 'deadNote', label: 'X' },
	{ key: 'o', action: 'ghostNote', label: 'O' },
	{ key: 'i', action: 'letRing', label: 'I' },
	{ key: '>', shift: 'any', action: 'accent', label: '>' },
	{ key: 'g', action: 'graceNote', label: 'G' },
	{ key: 'c', ctrl: true, action: 'copy', label: 'Ctrl+C' },
	{ key: 'x', ctrl: true, action: 'cut', label: 'Ctrl+X' },
	{ key: 'v', ctrl: true, action: 'paste', label: 'Ctrl+V' },
	{ key: 'z', ctrl: true, repeat: true, action: 'undo', label: 'Ctrl+Z' },
	{ key: 'z', ctrl: true, shift: true, repeat: true, action: 'redo', label: 'Ctrl+Shift+Z' },
	{ key: 'y', ctrl: true, repeat: true, action: 'redo', label: 'Ctrl+Y' },
	{ key: 'ArrowLeft', shift: 'any', repeat: true, action: 'left', label: '← (Shift selects)' },
	{ key: 'ArrowRight', shift: 'any', repeat: true, action: 'right', label: '→ (Shift selects)' },
	{ key: 'ArrowUp', repeat: true, action: 'up', label: '↑' },
	{ key: 'ArrowDown', repeat: true, action: 'down', label: '↓' },
	{
		key: 'ArrowLeft',
		ctrl: true,
		shift: 'any',
		repeat: true,
		action: 'previousBar',
		label: 'Ctrl+← (Shift selects)'
	},
	{
		key: 'ArrowRight',
		ctrl: true,
		shift: 'any',
		repeat: true,
		action: 'nextBar',
		label: 'Ctrl+→ (Shift selects)'
	},
	{ key: 'Home', shift: 'any', repeat: true, action: 'barStart', label: 'Home (Shift selects)' },
	{ key: 'End', shift: 'any', repeat: true, action: 'barEnd', label: 'End (Shift selects)' },
	{
		key: 'Home',
		ctrl: true,
		shift: 'any',
		repeat: true,
		action: 'firstBar',
		label: 'Ctrl+Home (Shift selects)'
	},
	{
		key: 'End',
		ctrl: true,
		shift: 'any',
		repeat: true,
		action: 'lastBar',
		label: 'Ctrl+End (Shift selects)'
	},
	{ key: 'ArrowUp', shift: true, repeat: true, action: 'fretUp', label: 'Shift+↑' },
	{ key: 'ArrowDown', shift: true, repeat: true, action: 'fretDown', label: 'Shift+↓' },
	{ key: 'ArrowUp', ctrl: true, repeat: true, action: 'stringUp', label: 'Ctrl+↑' },
	{ key: 'ArrowDown', ctrl: true, repeat: true, action: 'stringDown', label: 'Ctrl+↓' },
	// Repeated only so that a held key does not reach the browser, which would select the page.
	{ key: 'a', ctrl: true, repeat: true, action: 'selectAll', label: 'Ctrl+A' }
];

/**
 * The keys on a drum track: X, which writes a hit in drum tabs, does so. The
 * others stay bound, so that one a drum track has no use for (drums.ts) does
 * nothing rather than reach the player.
 */
export const DRUM_KEYS: readonly EditorBinding[] = [
	{ key: 'x', action: 'hit', label: 'X' },
	...EDITOR_KEYS.filter((binding) => binding.action !== 'deadNote')
];

/**
 * The digit of a number key that typed something else: "&" on an AZERTY
 * keyboard, "١" on an Arabic one. Not with Shift, whose symbols are their own.
 */
function numberKey(press: KeyPress): string | null {
	if (press.key.length !== 1 || press.shiftKey) return null;
	return /^(?:Digit|Numpad)(\d)$/.exec(press.code ?? '')?.[1] ?? null;
}

/** The binding a key press triggers in the editor, or null (then the player's keys apply). */
export function editorBindingFor(
	press: KeyPress,
	bindings: readonly EditorBinding[] = EDITOR_KEYS
): EditorBinding | null {
	if (press.isComposing || press.altKey || isTypingTarget(press.target)) return null;
	const ctrl = press.ctrlKey || press.metaKey;
	const find = (key: string | null) =>
		bindings.find(
			(candidate) =>
				candidate.key === key &&
				(candidate.ctrl ?? false) === ctrl &&
				(candidate.shift === 'any' || (candidate.shift ?? false) === press.shiftKey)
		);
	const binding = find(normaliseKey(press)) ?? find(numberKey(press));
	if (!binding || (press.repeat && !binding.repeat)) return null;
	return binding;
}

/** An action's keys for a tooltip: "Backspace or Delete"; empty when it has none. */
export function editorKeyLabel(
	action: EditorAction,
	bindings: readonly EditorBinding[] = EDITOR_KEYS
): string {
	const labels = [
		...new Set(bindings.filter((binding) => binding.action === action).map((b) => b.label))
	];
	return labels.join(' or ');
}
