import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { lostInWords, lostOnSave, type Lost } from './lost';
import type { Score } from './model';
import { guitarTex, loadTex, reopened } from './testing';

const { AutomationType } = alphaTab.model;
const NOTHING: Lost = { volume: 0, balance: 0, bank: 0, instrument: 0 };

/** Every change inside the tracks, as "track:bar:beat type=value". */
function changes(score: Score): string[] {
	return score.tracks.flatMap((track) =>
		track.staves.flatMap((staff) =>
			staff.bars.flatMap((bar) =>
				bar.voices.flatMap((voice) =>
					voice.beats.flatMap((beat) =>
						beat.automations.map(
							({ type, value }) =>
								`${track.index}:${bar.index}:${beat.index} ${AutomationType[type]}=${value}`
						)
					)
				)
			)
		)
	);
}

/** What a save really does: the changes that are gone from their places, by kind. */
function dropped(score: Score): Lost {
	const kept = changes(reopened(score));
	const gone = changes(score).filter((change) => !kept.includes(change));
	const count = (type: string) => gone.filter((change) => change.includes(` ${type}=`)).length;
	return {
		volume: count('Volume'),
		balance: count('Balance'),
		bank: count('Bank'),
		instrument: count('Instrument')
	};
}

const RICH = `${guitarTex(
	':4 3.1{volume 9 balance 3} 3.2 5.2{volume 12} r | 5.1{instrument 30} r r r | 7.1 r 6.1{instrument 26} r | 5.1{bank 8} r r r | 7.1{instrument 29 bank 8} r r r | 7.1 5.1{instrument 27 bank 8} r r'
)}
\\track "Bass" { instrument electricbassfinger } \\staff { tabs } \\tuning (G2 D2 A1 E1)
:4 3.1 r r r | 3.1{balance 12} r r r | 3.1 r r 3.1{volume 4} | 3.1 r r r | 3.1 r r r | 3.1 r r r`;

describe('lostOnSave', () => {
	it.each([
		['volume and balance changes', ':4 3.1{volume 9 balance 3} 3.2 5.2{volume 12} r | 5.1 r r r'],
		['instrument changes where bars start', ':4 3.1 r r r | 5.1{instrument 30} r r r'],
		['instrument changes inside bars', ':4 3.1 5.1{instrument 30} r r | r r r 5.1{instrument 26}'],
		['a bank change by itself', ':4 3.1 r r r | 5.1{bank 8} r r r'],
		['a bank change with its instrument', ':4 3.1 r r r | 5.1{instrument 30 bank 8} r r r'],
		['a bank change where the song starts', ':4 3.1{bank 8} r r r | 5.1 r r r'],
		['tempo changes', ':4 3.1 r r r | 5.1{tempo 90} r r r'],
		['nothing at all', ':4 3.1 5.1 r r | 5.1 r r r']
	])('names exactly what the Guitar Pro file leaves out: %s', (_what, bars) => {
		const score = loadTex(guitarTex(bars));
		expect(lostOnSave(score)).toEqual(dropped(score));
	});

	it('counts each kind over every track, and nothing once it was saved', () => {
		const score = loadTex(RICH);
		const lost = lostOnSave(score);
		expect(lost).toMatchObject({ volume: 3, balance: 2, bank: 1, instrument: 2 });
		expect(dropped(score)).toMatchObject({ volume: 3, balance: 2, instrument: 2 });
		expect(lostOnSave(reopened(score))).toEqual(NOTHING);
	});
});

describe('lostInWords', () => {
	it('is empty when nothing is lost', () => {
		expect(lostInWords(NOTHING)).toEqual([]);
	});

	it('names each kind there is', () => {
		expect(lostInWords({ volume: 3, balance: 1, bank: 1, instrument: 2 })).toEqual([
			'3 volume changes inside tracks are lost.',
			'1 balance change inside a track is lost.',
			'1 sound-bank change without a change of instrument is lost.',
			'2 instrument changes in the middle of a bar move to the start of their bar.'
		]);
	});
});
