import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { utf16 } from '#lib/server/testing.js';
import { parseScore } from './player.svelte';

describe('parseScore in the page', () => {
	it.each(['LE', 'BE'] as const)('reads alphaTex saved as UTF-16 %s', (order) => {
		const bytes = utf16('\\title "Café"\n3.3.4 5.3 7.3 8.3', order);
		const score = parseScore(bytes, 'alphatex', new alphaTab.Settings());
		expect(score.title).toBe('Café');
		expect(score.tracks[0].staves[0].bars[0].voices[0].beats).toHaveLength(4);
	});
});
