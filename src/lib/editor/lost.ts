// What a tab loses when the editor saves it. A draft and an edited revision are
// Guitar Pro 7 files, and alphaTab 1.9 writes and reads no volume or balance
// change inside a track there, writes a sound-bank change only along with a
// change of instrument, and reads an instrument change at the start of its bar.
// Older Guitar Pro files, MusicXML and alphaTex have them.

import * as alphaTab from '@coderline/alphatab';
import type { Beat, Score } from './model';

/** How many changes of each kind go (volume, balance, bank) or move (instrument). */
export interface Lost {
	volume: number;
	balance: number;
	bank: number;
	instrument: number;
}

const { AutomationType } = alphaTab.model;

export function lostOnSave(score: Score): Lost {
	const lost: Lost = { volume: 0, balance: 0, bank: 0, instrument: 0 };
	for (const track of score.tracks)
		for (const staff of track.staves)
			for (const bar of staff.bars)
				for (const voice of bar.voices) for (const beat of voice.beats) count(beat, lost);
	return lost;
}

function count(beat: Beat, lost: Lost): void {
	const instrument = beat.automations.some(({ type }) => type === AutomationType.Instrument);
	for (const { type } of beat.automations) {
		if (type === AutomationType.Volume) lost.volume++;
		else if (type === AutomationType.Balance) lost.balance++;
		else if (type === AutomationType.Bank && !instrument) lost.bank++;
		else if (type === AutomationType.Instrument && beat.index > 0) lost.instrument++;
	}
}

/** A sentence for each kind there is; none when a save loses nothing. */
export function lostInWords({ volume, balance, bank, instrument }: Lost): string[] {
	const inside = (count: number, what: string) =>
		count === 1
			? `1 ${what} change inside a track is lost.`
			: `${count} ${what} changes inside tracks are lost.`;
	const words: string[] = [];
	if (volume) words.push(inside(volume, 'volume'));
	if (balance) words.push(inside(balance, 'balance'));
	if (bank === 1) words.push('1 sound-bank change without a change of instrument is lost.');
	else if (bank) words.push(`${bank} sound-bank changes without a change of instrument are lost.`);
	if (instrument === 1)
		words.push('1 instrument change in the middle of a bar moves to the start of its bar.');
	else if (instrument)
		words.push(
			`${instrument} instrument changes in the middle of a bar move to the start of their bar.`
		);
	return words;
}
