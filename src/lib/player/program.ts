// The instrument a track starts with, which a change on its first beat may
// make another one than the track names: files made in Guitar Pro often do so,
// and the one the track names is never heard then. And the one it plays at a
// beat further on, after every change before it.

import * as alphaTab from '@coderline/alphatab/core';

type Automation = alphaTab.model.Automation;
type Beat = alphaTab.model.Beat;
type Track = alphaTab.model.Track;

export const isInstrumentChange = (automation: Automation) =>
	automation.type === alphaTab.model.AutomationType.Instrument;

/** The General MIDI program a track starts with. */
export function openingProgram(track: Track): number {
	const beat = track.staves[0]?.bars[0]?.voices[0]?.beats[0];
	return beat?.automations.find(isInstrumentChange)?.value ?? track.playbackInfo.program;
}

/** The General MIDI program a track plays at a beat: that of the last change written up to there. */
export function programAt(beat: Beat): number {
	const { index, staff } = beat.voice.bar;
	const { staves, playbackInfo } = staff.track;
	for (let bar = index; bar >= 0; bar--) {
		const changed = staves
			.flatMap((each) => each.bars[bar]?.voices ?? [])
			.flatMap((voice) => voice.beats)
			.filter((each) => bar < index || each.playbackStart <= beat.playbackStart)
			.sort((a, b) => a.playbackStart - b.playbackStart)
			.findLast((each) => each.automations.some(isInstrumentChange));
		if (changed) return changed.automations.findLast(isInstrumentChange)!.value;
	}
	return playbackInfo.program;
}
