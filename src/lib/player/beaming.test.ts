import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { correctBeaming } from './beaming';
import { exportGp7 } from './gp7';

const { ScoreLoader } = alphaTab.importer;
const { JsonConverter } = alphaTab.model;

/** What Guitar Pro stores on every bar, whatever its metre: 4/4 in pairs of eighths. */
const PAIRS = '\\beaming (8 2 2 2 2)';

const load = (bars: string) =>
	ScoreLoader.loadAlphaTex(`\\track "Piano" { instrument acousticgrandpiano } \\staff { score }
${bars}`);

/** As alphaTab's worker gets it: a copy that works out the groups in force again. */
const copied = (score: alphaTab.model.Score) =>
	JsonConverter.jsObjectToScore(JsonConverter.scoreToJsObject(score), new alphaTab.Settings());

/** The groups in force in each bar, as "note value: sizes"; null where alphaTab uses its own. */
const groups = (score: alphaTab.model.Score) =>
	score.masterBars.map((bar) => {
		const { actualBeamingRules: rules } = bar as {
			actualBeamingRules?: { groups: Map<number, number[]> };
		};
		return rules
			? [...rules.groups].map(([value, sizes]) => `${value}: ${sizes.join(' ')}`).join()
			: null;
	});

const corrected = (bars: string) => {
	const score = load(bars);
	correctBeaming(score);
	return groups(copied(score));
};

describe('correctBeaming', () => {
	it('gives a bar whose groups do not fill it those of its metre', () => {
		expect(
			corrected(
				`\\ts (4 4) ${PAIRS} :1 C4 | \\ts (12 8) ${PAIRS} :1 C4 | :1 C4 | \\ts (5 4) ${PAIRS} :1 C4 | \\ts (7 8) ${PAIRS} :1 C4 | \\ts (7 16) ${PAIRS} :1 C4 |`
			)
		).toEqual(['8: 2 2 2 2', '8: 3 3 3 3', '8: 3 3 3 3', '8: 2 2 2 2 2', '8: 4 3', '16: 4 3']);
	});

	it('keeps groups that fill the bar, and brings them back after another metre', () => {
		expect(
			corrected(
				'\\ts (7 8) \\beaming (8 2 2 3) :1 C4 | \\ts (4 4) :1 C4 | :1 C4 | \\ts (7 8) :1 C4 |'
			)
		).toEqual(['8: 2 2 3', '8: 2 2 2 2', '8: 2 2 2 2', '8: 2 2 3']);
	});

	it('does not carry the groups of a 6/8 bar on into 3/4, which is as long', () => {
		const waltz = '\\ts (6 8) \\beaming (8 3 3) :1 C4 | \\ts (3 4) :1 C4 |';
		expect(corrected(waltz)).toEqual(['8: 3 3', '8: 2 2 2']);
		const settings = new alphaTab.Settings();
		const file = exportGp7(load(waltz), settings);
		expect(groups(ScoreLoader.loadScoreFromBytes(file, settings))).toEqual(['8: 3 3', '8: 2 2 2']);
	});

	it('leaves a song without groups of its own to alphaTab', () => {
		expect(corrected('\\ts (4 4) :1 C4 | \\ts (12 8) :1 C4 |')).toEqual([null, null]);
	});

	it('works the groups out again after an edit of the metre', () => {
		const score = load(`\\ts (12 8) ${PAIRS} :1 C4 | \\ts (6 8) :1 C4 |`);
		const settings = new alphaTab.Settings();
		correctBeaming(score);
		const before = JSON.stringify(JsonConverter.scoreToJson(score));
		correctBeaming(score);
		expect(JSON.stringify(JsonConverter.scoreToJson(score))).toBe(before);
		// 6/8 made 3/4, which is as long, and 12/8 the 4/4 its groups are of.
		const [first, second] = score.masterBars;
		second.timeSignatureNumerator = 3;
		second.timeSignatureDenominator = 4;
		first.timeSignatureNumerator = 4;
		first.timeSignatureDenominator = 4;
		score.finish(settings);
		correctBeaming(score);
		expect(groups(copied(score))).toEqual(['8: 2 2 2 2', '8: 2 2 2']);
	});
});
