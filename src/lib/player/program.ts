// The instrument a track starts with, which a change on its first beat may
// make another one than the track names: files made in Guitar Pro often do so,
// and the one the track names is never heard then.

import * as alphaTab from '@coderline/alphatab/core';

type Automation = alphaTab.model.Automation;
type Track = alphaTab.model.Track;

export const isInstrumentChange = (automation: Automation) =>
	automation.type === alphaTab.model.AutomationType.Instrument;

/** The General MIDI program a track starts with. */
export function openingProgram(track: Track): number {
	const beat = track.staves[0]?.bars[0]?.voices[0]?.beats[0];
	return beat?.automations.find(isInstrumentChange)?.value ?? track.playbackInfo.program;
}
