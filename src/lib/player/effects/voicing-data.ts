// Written by scripts/sounds/calibrate.ts: do not edit.

import type { AmpSettings } from './amp';

/**
 * The amp sounds. Their valves are fitted to FreePats' recordings of its
 * electric guitar through an amp, but the overdriven one's, which are the
 * distortion's with the gain turned down. The jazz sound's speaker is the one
 * those recordings imply; the others play through a measured cabinet, a
 * Celestion Vintage 30 by a Shure SM57 (Jester's Brutal Pack, CC0).
 */
export const AMPS = {
	jazz: {
		drive: 0,
		tight: 30,
		push: 0,
		stages: 0,
		gain: 0,
		bias: 0,
		smooth: 8000,
		power: -12.1,
		sag: 0.1,
		lowCut: 40,
		highCut: 10000,
		steep: false,
		bands: [3.1, 3.5, 2.1, -5.5, -5.2, -6.7, -7, 0.4, 4, 9.6, 2.5]
	},
	clean: {
		drive: 0,
		tight: 30,
		push: 0,
		stages: 0,
		gain: 0,
		bias: 0,
		smooth: 8000,
		power: -12.1,
		sag: 0,
		lowCut: 160,
		highCut: 5000,
		steep: true,
		bands: [1.5, 7.4, 1, 0.3, -2.2, -2.1, -1.7, -0.2, -0.9, 6.3, -7.2]
	},
	overdrive: {
		drive: 20,
		tight: 80,
		push: 5.3,
		stages: 2,
		gain: 14,
		bias: 0.39,
		smooth: 17846,
		power: -7.7,
		sag: 0.58,
		lowCut: 160,
		highCut: 5000,
		steep: true,
		bands: [1.5, 7.4, 1, 0.3, -2.2, -2.1, -1.7, -0.2, -0.9, 6.3, -7.2]
	},
	distortion: {
		drive: 30,
		tight: 109,
		push: 5.3,
		stages: 3,
		gain: 20,
		bias: 0.39,
		smooth: 17846,
		power: -7.7,
		sag: 0.58,
		lowCut: 160,
		highCut: 5000,
		steep: true,
		bands: [1.5, 7.4, 1, 0.3, -2.2, -2.1, -1.7, -0.2, -0.9, 6.3, -7.2]
	}
} satisfies Record<string, AmpSettings>;
