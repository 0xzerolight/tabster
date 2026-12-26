import { describe, expect, it } from 'vitest';
import { editorFor, LINKED, reopened } from '#lib/editor/testing.js';
import { barMapOf } from './bar-map';

describe('barMapOf', () => {
	it('follows every bar when a note and the number of bars changed at once', () => {
		const editor = editorFor(LINKED);
		editor.caret = { ...editor.caret, bar: 0, beat: 1, string: 6 };
		editor.typeDigit(3, 0);
		editor.caret = { ...editor.caret, bar: 2 };
		editor.insertBar('after');
		const map = barMapOf(
			() => reopened(editorFor(LINKED).score),
			() => reopened(editor.score)
		);
		expect(map).toEqual([0, 1, 2, 4, 5, 6, 7, 8]);
	});
});
