import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { applyPaperColours, paperClass, paperShade, sameColours, type PaperColours } from './paper';

const dark: PaperColours = {
	mainGlyphColor: '#e6e6ec',
	scoreInfoColor: '#e6e6ec',
	secondaryGlyphColor: '#e6e6ec73',
	staffLineColor: '#6c6c78',
	barSeparatorColor: '#c4c4cc',
	barNumberColor: '#ff8a7e'
};

describe('paperShade', () => {
	it('is the choice, or the system’s mode when following it', () => {
		expect(paperShade('light', true)).toBe('light');
		expect(paperShade('dark', false)).toBe('dark');
		expect(paperShade('system', false)).toBe('light');
		expect(paperShade('system', true)).toBe('dark');
		expect(paperClass('dark')).toBe('paper-dark');
		expect(paperClass('light')).toBeNull();
	});
});

describe('applyPaperColours', () => {
	it('gives alphaTab the colours, alpha included', () => {
		const resources = new alphaTab.Settings().display.resources;
		applyPaperColours(resources, dark);
		expect(resources.mainGlyphColor.rgba).toBe('#E6E6EC');
		expect(resources.staffLineColor.rgba).toBe('#6C6C78');
		expect(resources.secondaryGlyphColor.a).toBe(0x73);
		expect(resources.barNumberColor.rgba).toBe('#FF8A7E');
	});

	it('compares colour sets', () => {
		expect(sameColours(dark, { ...dark })).toBe(true);
		expect(sameColours(dark, { ...dark, staffLineColor: '#a5a5a5' })).toBe(false);
		expect(sameColours(null, dark)).toBe(false);
	});
});
