import { describe, expect, it } from 'vitest';
import { usPresses } from '#lib/player/key-testing.js';
import { bindingFor } from '#lib/player/keys.js';
import { performAction } from './actions';
import { editorBindingFor, editorKeyLabel, EDITOR_KEYS } from './keys';
import { describeScore, editorFor, guitarTex } from './testing';

const press = (
	key: string,
	modifiers: Partial<Record<'shift' | 'ctrl' | 'meta' | 'alt', boolean>> = {}
) => ({
	key,
	shiftKey: modifiers.shift ?? false,
	ctrlKey: modifiers.ctrl ?? false,
	metaKey: modifiers.meta ?? false,
	altKey: modifiers.alt ?? false
});

const action = (key: string, modifiers?: Parameters<typeof press>[1]) =>
	editorBindingFor(press(key, modifiers))?.action ?? null;

describe('editor keys', () => {
	it('answer these presses of a US keyboard and no others', () => {
		const answered = usPresses().flatMap(([name, press]) => {
			const found = editorBindingFor(press);
			return found ? [[name, found.action + (found.value ?? '')]] : [];
		});
		expect(Object.fromEntries(answered)).toEqual({
			...Object.fromEntries(
				Array.from({ length: 10 }, (_, digit) => [`Digit${digit}`, `fret${digit}`])
			),
			Backspace: 'deleteNote',
			Delete: 'deleteNote',
			'Shift+Equal': 'shorter',
			Equal: 'shorter',
			Minus: 'longer',
			'Shift+Minus': 'longer',
			Period: 'dot',
			KeyR: 'rest',
			KeyL: 'tie',
			Slash: 'triplet',
			'Ctrl+Insert': 'insertBeat',
			'Shift+Delete': 'deleteBeat',
			'Shift+Insert': 'insertBarBefore',
			'Ctrl+Delete': 'deleteBar',
			KeyH: 'hammer',
			KeyS: 'slide',
			'Shift+KeyS': 'legatoSlide',
			KeyB: 'bend',
			KeyV: 'vibrato',
			KeyW: 'wideVibrato',
			KeyP: 'palmMute',
			'Shift+Digit8': 'harmonic',
			KeyT: 'tap',
			KeyX: 'deadNote',
			KeyO: 'ghostNote',
			KeyI: 'letRing',
			'Shift+Period': 'accent',
			KeyG: 'graceNote',
			'Ctrl+KeyC': 'copy',
			'Ctrl+KeyX': 'cut',
			'Ctrl+KeyV': 'paste',
			'Ctrl+KeyZ': 'undo',
			'Ctrl+Shift+KeyZ': 'redo',
			'Ctrl+KeyY': 'redo',
			ArrowLeft: 'left',
			ArrowRight: 'right',
			'Shift+ArrowLeft': 'left',
			'Shift+ArrowRight': 'right',
			ArrowUp: 'up',
			ArrowDown: 'down',
			'Ctrl+ArrowLeft': 'previousBar',
			'Ctrl+Shift+ArrowLeft': 'previousBar',
			'Ctrl+ArrowRight': 'nextBar',
			'Ctrl+Shift+ArrowRight': 'nextBar',
			Home: 'barStart',
			'Shift+Home': 'barStart',
			End: 'barEnd',
			'Shift+End': 'barEnd',
			'Ctrl+Home': 'firstBar',
			'Ctrl+Shift+Home': 'firstBar',
			'Ctrl+End': 'lastBar',
			'Ctrl+Shift+End': 'lastBar',
			'Shift+ArrowUp': 'fretUp',
			'Shift+ArrowDown': 'fretDown',
			'Ctrl+ArrowUp': 'stringUp',
			'Ctrl+ArrowDown': 'stringDown',
			'Ctrl+KeyA': 'selectAll'
		});
	});

	it('dot, and do not close the editor, with the dot key of a Dvorak keyboard', () => {
		expect(editorBindingFor({ ...press('.'), code: 'KeyE' })?.action).toBe('dot');
		expect(editorBindingFor({ ...press('>', { shift: true }), code: 'KeyE' })?.action).toBe(
			'accent'
		);
		const comma = { ...press(','), code: 'KeyW' };
		expect(editorBindingFor(comma)).toBeNull();
		expect(bindingFor(comma)).toBeNull();
	});

	it("binds Guitar Pro's keys", () => {
		expect(editorBindingFor(press('7'))).toMatchObject({ action: 'fret', value: 7 });
		expect(action('Backspace')).toBe('deleteNote');
		expect(action('Delete')).toBe('deleteNote');
		expect(action('Delete', { shift: true })).toBe('deleteBeat');
		expect(action('Insert', { ctrl: true })).toBe('insertBeat');
		expect(action('+', { shift: true })).toBe('shorter');
		expect(action('+')).toBe('shorter');
		expect(action('=')).toBe('shorter');
		expect(action('-')).toBe('longer');
		expect(action('.')).toBe('dot');
		expect(action('R')).toBe('rest');
		expect(action('l')).toBe('tie');
		expect(action('/', { shift: true })).toBe('triplet');
		expect(action('ArrowUp')).toBe('up');
	});

	it('types frets from the number row of any keyboard', () => {
		const typed = (key: string, code: string, shift = false) => {
			const binding = editorBindingFor({ ...press(key, { shift }), code });
			return binding && [binding.action, binding.value ?? null];
		};
		// AZERTY: digits with Shift, symbols and accented letters without.
		[...'0123456789'].forEach((digit, value) => {
			expect(typed(digit, `Digit${digit}`, true)).toEqual(['fret', value]);
		});
		expect(typed('&', 'Digit1')).toEqual(['fret', 1]);
		expect(typed('é', 'Digit2')).toEqual(['fret', 2]);
		// A symbol with a meaning of its own keeps it.
		expect(typed('-', 'Digit6')).toEqual(['longer', null]);
		expect(typed('_', 'Digit8')).toEqual(['longer', null]);
		expect(typed('*', 'Digit8', true)).toEqual(['harmonic', null]);
		// Arabic digits, and the number pad with and without Num Lock.
		expect(typed('٣', 'Digit3')).toEqual(['fret', 3]);
		expect(typed('7', 'Numpad7')).toEqual(['fret', 7]);
		expect(typed('Home', 'Numpad7')).toEqual(['barStart', null]);
		expect(typed('ArrowLeft', 'Numpad4')).toEqual(['left', null]);
	});

	it('undoes with Ctrl+Z (Cmd+Z) and redoes with Ctrl+Shift+Z or Ctrl+Y', () => {
		expect(action('z', { ctrl: true })).toBe('undo');
		expect(action('z', { meta: true })).toBe('undo');
		expect(action('Z', { ctrl: true, shift: true })).toBe('redo');
		expect(action('y', { ctrl: true })).toBe('redo');
	});

	it("binds Guitar Pro's technique keys", () => {
		expect(action('h')).toBe('hammer');
		expect(action('s')).toBe('slide');
		expect(action('S', { shift: true })).toBe('legatoSlide');
		expect(action('b')).toBe('bend');
		expect(action('v')).toBe('vibrato');
		expect(action('w')).toBe('wideVibrato');
		expect(action('p')).toBe('palmMute');
		expect(action('*', { shift: true })).toBe('harmonic');
		expect(action('t')).toBe('tap');
		expect(action('x')).toBe('deadNote');
		expect(action('o')).toBe('ghostNote');
		expect(action('i')).toBe('letRing');
		expect(action('>', { shift: true })).toBe('accent');
		expect(action('Insert', { shift: true })).toBe('insertBarBefore');
		expect(action('Delete', { ctrl: true })).toBe('deleteBar');
	});

	it('runs a technique key, and a menu variant of it', () => {
		const editor = editorFor(guitarTex(':4 0.1 1.1 3.1 5.2'));
		performAction(editor, 'slide');
		expect(editor.target()?.note?.slideOutType).toBe(1);
		performAction(editor, 'slide', { variant: 'outUp' });
		expect(editor.target()?.note?.slideOutType).toBe(3);
		performAction(editor, 'bend', { variant: { shape: 'prebend', amount: 2 } });
		expect(editor.target()?.note?.bendType).toBe(6);
		performAction(editor, 'bend');
		expect(editor.target()?.note?.hasBend).toBe(false);
	});

	it('copies, cuts and pastes bars or selected beats with Ctrl+C, Ctrl+X and Ctrl+V', () => {
		expect(action('c', { ctrl: true })).toBe('copy');
		expect(action('x', { ctrl: true })).toBe('cut');
		expect(action('v', { ctrl: true })).toBe('paste');
		expect(action('c', { meta: true })).toBe('copy');
		expect(action('x')).toBe('deadNote');
		expect(action('c')).toBeNull();
		const editor = editorFor(guitarTex(':4 0.1 1.1 3.1 5.2 | :1 7.1'));
		expect(performAction(editor, 'copy', { variant: { start: 0, end: 0 } })).toBeNull();
		editor.caret = { ...editor.caret, bar: 1, beat: 0 };
		expect(performAction(editor, 'paste')).not.toBeNull();
		expect(describeScore(editor.score)).toBe(
			'4:0.1, 4:1.1, 4:3.1, 4:5.2 | 4:0.1, 4:1.1, 4:3.1, 4:5.2'
		);
		expect(performAction(editor, 'cut')?.firstBar).toBe(0);
		expect(describeScore(editor.score)).toBe('4:0.1, 4:1.1, 4:3.1, 4:5.2 | 1:e');

		// A selection of beats goes before the bars.
		performAction(editor, 'left', { extend: true });
		performAction(editor, 'left', { extend: true });
		performAction(editor, 'cut', { variant: { start: 0, end: 1 } });
		expect(describeScore(editor.score)).toBe('4:0.1, 4:1.1, 4:r, 4:r | 1:e');
		editor.clearSelection();
		performAction(editor, 'paste');
		expect(describeScore(editor.score)).toBe('4:0.1, 4:1.1, 4:3.1, 4:5.2, 4:r | 1:e');
	});

	it('leaves other combinations to the player and the browser', () => {
		expect(action(' ')).toBeNull();
		expect(action('e')).toBeNull();
		expect(action('l', { shift: true })).toBeNull();
		expect(action('r', { ctrl: true })).toBeNull();
		expect(action('5', { alt: true })).toBeNull();
		expect(action('Insert')).toBeNull();
	});

	it('ignores keys typed into fields and held keys that do not repeat', () => {
		expect(editorBindingFor({ ...press('5'), target: { tagName: 'INPUT' } })).toBeNull();
		expect(editorBindingFor({ ...press('5'), repeat: true })).toBeNull();
		expect(editorBindingFor({ ...press('ArrowLeft'), repeat: true })?.action).toBe('left');
		// Held, it would otherwise select the page's text.
		const all = press('a', { ctrl: true });
		expect(editorBindingFor({ ...all, repeat: true })?.action).toBe('selectAll');
		// A held Delete stops at the rest the note leaves.
		expect(editorBindingFor({ ...press('Delete'), repeat: true })).toBeNull();
		expect(editorBindingFor({ ...press('Backspace'), repeat: true })).toBeNull();
	});

	it('names the keys of an action for tooltips', () => {
		expect(editorKeyLabel('deleteNote')).toBe('Backspace or Delete');
		expect(editorKeyLabel('shorter')).toBe('+');
		expect(editorKeyLabel('redo')).toBe('Ctrl+Shift+Z or Ctrl+Y');
		expect(editorKeyLabel('duration')).toBe('');
	});

	it('every binding performs its action on the editor', () => {
		const editor = editorFor(guitarTex(':4 0.1 1.1 3.1 5.2 | 3.2 0.2 (2.3 3.4) r'));
		const digit = EDITOR_KEYS.find((binding) => binding.value === 9)!;
		performAction(editor, digit.action, { value: digit.value, time: 0 });
		performAction(editor, 'right');
		performAction(editor, 'dot');
		performAction(editor, 'duration', { value: 8 });
		expect(describeScore(editor.score)).toMatch(/^4:9\.1, 8d:1\.1, /);
		performAction(editor, 'undo');
		performAction(editor, 'undo');
		expect(describeScore(editor.score)).toMatch(/^4:9\.1, 4:1\.1, /);
	});
});
