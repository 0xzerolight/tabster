import * as alphaTab from '@coderline/alphatab';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { SOUND_FILES, soundFilesFor } from '../sound-files';
import { SOUNDFONT, SOUNDS, TRIMS } from '../sound-set';
import { songExporter, songMidi, type SongExporter } from '../synth-export';
import { AGE_CONTROLLER, BANKS, LEGATO_AGE, LEGATO_SKIP, MAX_TAKES } from '../banks';
import { effectsOf, installEffects, recordedAt, silentOutput } from './hook';
import { CEILING } from './limiter';
import { voicingOf } from './voicings';

// The effects inside alphaTab's synthesizer, with Tabster's SoundFont: these
// play through every internal of alphaTab's that hook.ts wraps.

// Each test renders the song through the whole synthesizer: under 2 s here,
// but a shared CI runner can take three times as long.
vi.setConfig({ testTimeout: 30_000 });

const SAMPLE_RATE = 44100;
const soundFont = new Uint8Array(
	readFileSync(new URL(`../../../../static${SOUNDFONT}`, import.meta.url))
);
const mix = {
	sampleRate: SAMPLE_RATE,
	masterVolume: 1,
	trackVolume: new Map<number, number>(),
	trackPitch: new Map<number, number>()
};

const GUITAR = `\\track "Guitar" { instrument 30 }
\\staff { tabs }
\\tuning (E4 B3 G3 D3 A2 E2)
`;
const BASS = `\\track "Bass" { instrument 33 }
\\staff { tabs }
\\tuning (G2 D2 A1 E1)
`;
/** A bar of a guitar over a bass, a bent note among the guitar's. */
const DUO = `\\tempo 120
${GUITAR}:4 (0.6 2.5 2.4) 5.3{b (0 4)} (3.6 5.5) r |
${BASS}:4 0.4 0.4 3.4 r |`;

function song(alphaTex: string) {
	const settings = new alphaTab.Settings();
	return { settings, score: alphaTab.importer.ScoreLoader.loadAlphaTex(alphaTex, settings) };
}

/** The same, the guitar an acoustic one: no amp, so nothing but the effects' own doing changes its sound. */
const ACOUSTIC_DUO = DUO.replace('instrument 30', 'instrument 25');

function exporterOf(alphaTex: string, dry = false, volume = 1): SongExporter {
	const { score, settings } = song(alphaTex);
	return songExporter(score, settings, [soundFont], { ...mix, masterVolume: volume }, SOUNDS, {
		dry
	});
}

function join(chunks: Float32Array[]): Float32Array {
	const out = new Float32Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
	let at = 0;
	for (const chunk of chunks) {
		out.set(chunk, at);
		at += chunk.length;
	}
	return out;
}

function rendered(exporter: SongExporter): Float32Array {
	const chunks: Float32Array[] = [];
	for (let chunk = exporter.render(500); chunk; chunk = exporter.render(500)) {
		chunks.push(chunk.samples);
	}
	return join(chunks);
}

/**
 * alphaTab's player synthesizer, and what it plays from where it is to the
 * end: a request for each buffer the output has room for, as the player's
 * worker makes them. `heard` tells it that the output has played them.
 */
function livePlayer() {
	const chunks: Float32Array[] = [];
	let ready = () => {};
	let request = () => {};
	let samplesPlayed: (frames: number) => void = () => {};
	const none = { on: () => () => {}, off: () => {} };
	const output = {
		...silentOutput(SAMPLE_RATE),
		ready: { ...none, on: (handler: () => void) => ((ready = handler), () => {}) },
		sampleRequest: { ...none, on: (handler: () => void) => ((request = handler), () => {}) },
		samplesPlayed: {
			...none,
			on: (handler: (frames: number) => void) => ((samplesPlayed = handler), () => {})
		},
		addSamples: (samples: Float32Array) => chunks.push(samples)
	} as unknown as alphaTab.synth.ISynthOutput;
	const synth = new alphaTab.synth.AlphaSynth(output, 500);
	ready();
	/** What it plays from now on, for so many buffers at most. */
	const played = (buffers = Infinity) => {
		const from = chunks.length;
		expect(synth.play()).toBe(true);
		do request();
		while (chunks[chunks.length - 1].length > 0 && chunks.length - from < buffers);
		return join(chunks.slice(from));
	};
	const heard = (audio: Float32Array) => samplesPlayed(audio.length / 2);
	return { synth, played, heard };
}

const peak = (audio: Float32Array) =>
	audio.reduce((max, value) => Math.max(max, Math.abs(value)), 0);

function farthest(a: Float32Array, b: Float32Array): number {
	let most = 0;
	for (let i = 0; i < Math.min(a.length, b.length); i++)
		most = Math.max(most, Math.abs(a[i] - b[i]));
	return most;
}

describe('the synthesizer’s effects', () => {
	it('gather each track’s voices without changing the sound', () => {
		const plain = exporterOf(ACOUSTIC_DUO, true);
		effectsOf(plain.synthesizer).enabled = false;
		const untouched = rendered(plain);
		const gathered = rendered(exporterOf(ACOUSTIC_DUO, true));
		expect(peak(untouched)).toBeGreaterThan(0.05);
		expect(gathered.length).toBe(untouched.length);
		expect(farthest(gathered, untouched)).toBeLessThan(1e-6);
	});

	it('put the song in a room that rings on after its last note', () => {
		const dry = rendered(exporterOf(DUO, true));
		const wet = rendered(exporterOf(DUO));
		expect(wet.length).toBeGreaterThan(dry.length + SAMPLE_RATE);
		const tail = wet.subarray(dry.length + 4096, dry.length + SAMPLE_RATE);
		expect(peak(tail)).toBeGreaterThan(1e-5);
		expect(peak(wet.subarray(wet.length - 2048))).toBeLessThan(peak(tail) / 10);
	});

	it('keep a tab that is too loud under full scale', () => {
		expect(peak(rendered(exporterOf(DUO, true, 6)))).toBeGreaterThan(1);
		expect(peak(rendered(exporterOf(DUO, false, 6)))).toBeLessThanOrEqual(CEILING + 1e-6);
	});

	it('leave the metronome out of the room', () => {
		const clicks = (room: boolean) => {
			const { score, settings } = song(`\\tempo 120\n${GUITAR}:1 r | :1 r |`);
			const { midi, generator } = songMidi(score, settings, SOUNDS);
			const options = new alphaTab.synth.AudioExportOptions();
			options.sampleRate = SAMPLE_RATE;
			options.metronomeVolume = 1;
			options.soundFonts = [soundFont];
			const exporter = new alphaTab.synth.AlphaSynth(silentOutput(SAMPLE_RATE), 500).exportAudio(
				options,
				midi,
				generator.syncPoints,
				generator.transpositionPitches
			);
			const effects = effectsOf((exporter as unknown as { _synth: unknown })._synth);
			effects.room = room;
			effects.limiter = false;
			const chunks: Float32Array[] = [];
			for (let chunk = exporter.render(500); chunk; chunk = exporter.render(500)) {
				chunks.push(chunk.samples);
			}
			return join(chunks);
		};
		const dry = clicks(false);
		expect(peak(dry)).toBeGreaterThan(0.01);
		expect(clicks(true)).toEqual(dry);
	});

	it('fall silent when alphaTab seeks', () => {
		const exporter = exporterOf(DUO);
		exporter.render(400);
		const synthesizer = exporter.synthesizer as {
			synthesizeSilent(frames: number): void;
			synthesize(buffer: Float32Array, offset: number, frames: number): unknown;
		};
		synthesizer.synthesizeSilent(64);
		const after = new Float32Array(2 * 64 * 50);
		for (let at = 0; at < after.length; at += 128) synthesizer.synthesize(after, at, 64);
		expect(peak(after)).toBe(0);
	});

	it('sound the same in the player’s synthesizer as in an export', () => {
		const { score, settings } = song(DUO);
		const { midi } = songMidi(score, settings, SOUNDS);
		const { synth, played } = livePlayer();
		synth.loadSoundFont(soundFont, false);
		synth.loadMidiFile(midi);

		const live = played();
		const exported = rendered(exporterOf(DUO));
		expect(live.length).toBeGreaterThan(SAMPLE_RATE);
		expect(peak(live)).toBeGreaterThan(0.05);
		expect(live).toEqual(exported.subarray(0, live.length));
	});

	it('start anew on the next play, whether the song was stopped or played to its end', () => {
		// Strings in the hall, and a guitar through its amp whose whammy bar dives
		// and stays down; both rest in the first bar and sound to the very end.
		const { score, settings } = song(`\\tempo 120
\\track "Strings" { instrument 49 }
\\staff { score }
:1 r | (C4 E4 G4 C5) | (C4 E4 G4 C5) |
${GUITAR}:1 r | 5.3{tbe (0 0 60 -12)} | :2 5.3{v} 5.3{b (0 4)} |`);
		const { midi } = songMidi(score, settings, SOUNDS);
		const { synth, played, heard } = livePlayer();
		const files = soundFilesFor(new Set([30, 49]), new Set());
		files.forEach((file, index) =>
			synth.loadSoundFont(
				new Uint8Array(readFileSync(new URL(`../../../../static${file}`, import.meta.url))),
				index > 0
			)
		);
		synth.loadMidiFile(midi);

		const first = played();
		const rest = 2 * 2 * SAMPLE_RATE;
		expect(peak(first.subarray(0, rest))).toBe(0);
		expect(peak(first)).toBeGreaterThan(0.05);
		heard(first);
		expect(synth.state).toBe(alphaTab.synth.PlayerState.Paused);
		const second = played();
		expect(second.length).toBe(first.length);
		// But for what a voice alphaTab uses again keeps of its filter.
		expect(farthest(second, first)).toBeLessThan(1e-6);

		heard(second);
		// Stopped in the dive.
		expect(peak(played(65))).toBeGreaterThan(0.05);
		synth.stop();
		expect(farthest(played(), first)).toBeLessThan(1e-6);
	});

	it('are put in once, however often they are installed', () => {
		const before = rendered(exporterOf(DUO));
		installEffects(alphaTab);
		installEffects(alphaTab);
		expect(rendered(exporterOf(DUO))).toEqual(before);
	});
});

/** A distorted guitar alone, playing `notes`. */
const driven = (notes: string, properties = '') => `\\tempo 120
\\track "Guitar" { instrument 30 ${properties} }
\\staff { tabs }
\\tuning (E4 B3 G3 D3 A2 E2)
${notes}`;
/** A3 and the E4 above it: a fifth, whose difference tone is the A an octave below (110 Hz). */
const ROOT = '2.3';
const FIFTH = '0.1';
const GROWL = 110;

/** One side of interleaved stereo (0 left, 1 right). */
const side = (audio: Float32Array, which: number) => audio.filter((_, i) => i % 2 === which);

/** The level of one frequency in the left side, from 0.15 s to 0.9 s, in decibels. */
function levelAt(audio: Float32Array, hertz: number): number {
	const left = side(audio, 0);
	const from = Math.round(0.15 * SAMPLE_RATE);
	const to = Math.min(left.length, Math.round(0.9 * SAMPLE_RATE));
	let re = 0;
	let im = 0;
	for (let i = from; i < to; i++) {
		re += left[i] * Math.cos((2 * Math.PI * hertz * i) / SAMPLE_RATE);
		im += left[i] * Math.sin((2 * Math.PI * hertz * i) / SAMPLE_RATE);
	}
	return 20 * Math.log10((2 * Math.hypot(re, im)) / (to - from) + 1e-12);
}

describe('an electric guitar’s amp', () => {
	const chord = rendered(exporterOf(driven(`:2 (${ROOT} ${FIFTH}) r |`), true));
	/** The same two notes from two guitars, each through an amp of its own. */
	const apart = rendered(
		exporterOf(
			`${driven(`:2 ${ROOT} r |`)}\n${driven(`:2 ${FIFTH} r |`).replace('\\tempo 120\n', '')}`,
			true
		)
	);

	it('distorts a track’s notes together, as one guitar’s', () => {
		expect(peak(chord)).toBeGreaterThan(0.05);
		expect(levelAt(chord, GROWL)).toBeGreaterThan(levelAt(apart, GROWL) + 10);
	});

	it('takes a bent note with the notes held beside it, though alphaTab plays it on another channel', () => {
		const tab = driven(`:2 (${ROOT} ${FIFTH}{b (0 0)}) r |`);
		const { score, settings } = song(tab);
		const channels = new Set<number>();
		for (const event of songMidi(score, settings, SOUNDS).midi.tracks[0].events) {
			if (event instanceof alphaTab.midi.NoteOnEvent) channels.add(event.channel);
		}
		expect(channels.size).toBe(2);
		const bent = rendered(exporterOf(tab, true));
		expect(levelAt(bent, GROWL)).toBeGreaterThan(levelAt(apart, GROWL) + 10);
	});

	it('comes before the volumes: turning a track or the song down changes nothing but the level', () => {
		const tab = driven(`:2 (${ROOT} ${FIFTH}) r |`);
		const quiet = (trackVolume: number, masterVolume: number) => {
			const { score, settings } = song(tab);
			return rendered(
				songExporter(
					score,
					settings,
					[soundFont],
					{ ...mix, masterVolume, trackVolume: new Map([[0, trackVolume]]) },
					SOUNDS,
					{ dry: true }
				)
			);
		};
		const full = quiet(1, 1);
		const scaled = (audio: Float32Array, by: number) => audio.map((value) => value * by);
		expect(farthest(scaled(quiet(0.25, 1), 4), full)).toBeLessThan(peak(full) * 1e-3);
		expect(farthest(scaled(quiet(1, 0.5), 2), full)).toBeLessThan(peak(full) * 1e-3);
		expect(full).toEqual(chord);
	});

	it('comes before the track’s place between the speakers', () => {
		const left = rendered(exporterOf(driven(`:2 (${ROOT} ${FIFTH}) r |`, 'balance 0'), true));
		expect(peak(side(left, 1))).toBeLessThan(peak(side(left, 0)) * 1e-3);
		const centred = side(chord, 0).map((value) => value * Math.SQRT2);
		expect(farthest(side(left, 0), centred)).toBeLessThan(peak(centred) * 1e-3);
	});

	it('is silent for a muted track', () => {
		const exporter = exporterOf(driven(`:2 (${ROOT} ${FIFTH}) r |`), true);
		const synthesizer = exporter.synthesizer as {
			channelSetMute(channel: number, mute: boolean): void;
		};
		for (let channel = 0; channel < 16; channel++) synthesizer.channelSetMute(channel, true);
		expect(peak(rendered(exporter))).toBe(0);
	});

	it('gives way to another amp set for its program, on the sound bench', () => {
		const through = (program: number) => {
			const { score, settings } = song(driven(`:2 (${ROOT} ${FIFTH}) r |`));
			const amp = voicingOf(program, false).amp!;
			return rendered(
				songExporter(score, settings, [soundFont], mix, SOUNDS, { dry: true, amps: { 30: amp } })
			);
		};
		expect(farthest(through(30), chord)).toBe(0);
		expect(farthest(through(27), chord)).toBeGreaterThan(peak(chord) / 10);
	});

	it('is levelled after it, by the SoundFont’s trim for its program', () => {
		const { score, settings } = song(driven(`:2 (${ROOT} ${FIFTH}) r |`));
		const louder = rendered(
			songExporter(score, settings, [soundFont], mix, SOUNDS, {
				dry: true,
				trims: { 30: (TRIMS[30] ?? 0) + 6.0206 }
			})
		);
		const doubled = chord.map((value) => value * 2);
		expect(farthest(louder, doubled)).toBeLessThan(peak(doubled) * 1e-3);
	});
});

describe('the legato sounds', () => {
	it('start past the pick, the others at their sample’s start', () => {
		const { synthesizer } = exporterOf(ACOUSTIC_DUO, true);
		const presets = (
			synthesizer as {
				presets: {
					presetNumber: number;
					bank: number;
					regions: { offset: number; sampleRate: number }[];
				}[];
			}
		).presets.filter((preset) => preset.presetNumber === 25);
		const isLegato = (preset: { bank: number }) =>
			preset.bank >= BANKS.legato && preset.bank < BANKS.legato + MAX_TAKES;
		const legato = presets.filter(isLegato);
		// One for each take of the guitar's notes.
		expect(legato).toHaveLength(SOUNDS[25].tails?.length ?? 1);
		for (const region of legato.flatMap((preset) => preset.regions)) {
			expect(region.offset).toBe(Math.round(LEGATO_SKIP * region.sampleRate));
		}
		const others = presets.filter((preset) => !isLegato(preset));
		expect(others.length).toBeGreaterThan(1);
		expect(others.every((preset) => preset.regions.every((region) => region.offset === 0))).toBe(
			true
		);
	});

	it('come in duller than a picked note', () => {
		/** How bright the first 20 ms of every second note are, over two bars of pairs on four strings. */
		const brightness = (first: string) => {
			const pairs = [3, 2, 4, 1].map((string) => `5.${string}${first} 7.${string}`);
			const tab = `\\tempo 120\n${GUITAR.replace('30', '25')}:4 ${pairs.slice(0, 2).join(' ')} | ${pairs.slice(2).join(' ')} |`;
			const audio = side(rendered(exporterOf(tab, true)), 0);
			let sum = 0;
			for (let pair = 0; pair < 4; pair++) {
				const from = Math.round((pair + 0.505) * SAMPLE_RATE);
				for (let i = from; i < from + 0.02 * SAMPLE_RATE; i++)
					sum += (audio[i] - audio[i - 1]) ** 2;
			}
			return sum;
		};
		expect(brightness('{h}')).toBeLessThan(brightness('') / 2);
	});
});

describe('a hammered or pulled note', () => {
	const acoustic = GUITAR.replace('30', '25');
	/** The left side of a one-guitar tab, dry. */
	const sound = (notes: string) =>
		side(rendered(exporterOf(`\\tempo 120\n${acoustic}${notes}`, true)), 0);
	/** The level of a stretch of it, in decibels. */
	const level = (audio: Float32Array, from: number, to: number) => {
		let sum = 0;
		const [first, last] = [Math.round(from * SAMPLE_RATE), Math.round(to * SAMPLE_RATE)];
		for (let i = first; i < last; i++) sum += audio[i] ** 2;
		return 10 * Math.log10(sum / (last - first));
	};

	it('comes in at the level its string has sunk to, not at a fresh note’s', () => {
		// A hammer-on half a second after the pick, and the string's level just before it.
		const audio = sound(':4 5.3{h} :2 7.3 r |');
		const before = level(audio, 0.46, 0.495);
		const hammered = level(audio, 0.52, 0.56);
		expect(hammered - before).toBeLessThan(2);
		expect(hammered - before).toBeGreaterThan(-6);
		// Picked instead, the second note is well above it.
		const picked = sound(':4 5.3 :2 7.3 r |');
		expect(level(picked, 0.52, 0.56) - level(picked, 0.46, 0.495)).toBeGreaterThan(5);
	});

	it('is softer the longer its string has rung', () => {
		const soon = sound(':16 5.3{h} :2 7.3 r r |');
		const late = sound(':4 5.3{h} :2 7.3 r |');
		expect(level(late, 0.52, 0.72)).toBeLessThan(level(soon, 0.145, 0.345) - 3);
	});

	it('sounds in every note of a long run, which does not fade away', () => {
		const run = ':8 5.3{h} 7.3{h} 9.3{h} 7.3{h} 5.3{h} 7.3{h} 9.3{h} 7.3 |';
		const audio = sound(run);
		const notes = Array.from({ length: 8 }, (_, i) => level(audio, i / 4 + 0.03, i / 4 + 0.23));
		for (const note of notes.slice(1)) expect(note).toBeGreaterThan(notes[0] - 16);
		expect(Math.min(...notes.slice(4))).toBeGreaterThan(Math.max(...notes.slice(1, 4)) - 6);
	});

	it('leaves a trill as loud as it was from first to last', () => {
		const audio = sound(':1 5.3{tr 7 16} |');
		const quarters = Array.from({ length: 8 }, (_, i) => level(audio, i / 4, (i + 1) / 4));
		expect(Math.max(...quarters) - Math.min(...quarters)).toBeLessThan(4);
	});

	it('starts its voices further into their samples, and the next note’s where they start', () => {
		const { synthesizer } = exporterOf(ACOUSTIC_DUO, true);
		const synth = synthesizer as {
			presets: { presetNumber: number; bank: number }[];
			_voices: {
				playingPreset: number;
				sourceSamplePosition: number;
				region: { offset: number; sampleRate: number };
			}[];
			_channels: { channelList: { presetIndex: number }[] };
			channelMidiControl: (channel: number, controller: number, value: number) => void;
			channelNoteOn: (channel: number, key: number, velocity: number) => void;
		};
		const preset = synth.presets.findIndex(
			(candidate) => candidate.presetNumber === 25 && candidate.bank === BANKS.legato
		);
		synth._channels.channelList[0].presetIndex = preset;
		const started = (key: number) => {
			const before = new Set(synth._voices.filter((voice) => voice.playingPreset === preset));
			synth.channelNoteOn(0, key, 0.75);
			return synth._voices.filter((voice) => voice.playingPreset === preset && !before.has(voice));
		};
		synth.channelMidiControl(0, AGE_CONTROLLER, 127);
		const aged = started(62);
		expect(aged.length).toBeGreaterThan(0);
		for (const voice of aged) {
			expect(voice.sourceSamplePosition - voice.region.offset).toBe(
				Math.round(LEGATO_AGE * voice.region.sampleRate)
			);
		}
		const fresh = started(64);
		expect(fresh.length).toBeGreaterThan(0);
		for (const voice of fresh) expect(voice.sourceSamplePosition).toBe(voice.region.offset);
	});
});

describe('a softer note of an acoustic guitar', () => {
	/** How much of a note's first 0.3 s is in its top end (what changes fastest from frame to frame). */
	const brightness = (program: number, dynamic: string) => {
		const tab = `\\tempo 120\n${GUITAR.replace('30', String(program))}:2 5.3{dy ${dynamic}} r |`;
		const audio = side(rendered(exporterOf(tab, true)), 0);
		let top = 0;
		let all = 0;
		for (let i = Math.round(0.01 * SAMPLE_RATE); i < 0.3 * SAMPLE_RATE; i++) {
			top += (audio[i] - 3 * audio[i - 1] + 3 * audio[i - 2] - audio[i - 3]) ** 2;
			all += audio[i] ** 2;
		}
		return top / all;
	};

	it('is duller, not only quieter', () => {
		for (const program of [24, 25]) {
			const forte = brightness(program, 'f');
			expect(brightness(program, 'mp')).toBeLessThan(forte * 0.8);
			expect(brightness(program, 'pp')).toBeLessThan(brightness(program, 'mp') * 0.8);
		}
	});

	it('is as bright as the sample at forte and above', () => {
		expect(brightness(24, 'fff')).toBeCloseTo(brightness(24, 'f'), 6);
	});
	it('counts each layer of samples as recorded at the loudest dynamic within it, forte at most', () => {
		// Two layers split at 72: mezzo-piano and forte.
		expect([71, 127].map(recordedAt)).toEqual([63, 95]);
		// Four, split at 40, 72 and 104.
		expect([39, 71, 103, 127].map(recordedAt)).toEqual([31, 63, 95, 95]);
		expect(recordedAt(10)).toBe(15);
	});
});

describe('the instruments beyond guitars', () => {
	const everySound = SOUND_FILES.map(
		(file) => new Uint8Array(readFileSync(new URL(`../../../../static${file}`, import.meta.url)))
	);
	const keys = (program: number, notes: string) =>
		`\\tempo 120\n\\track "Keys" { instrument ${program} }\n\\staff { score }\n${notes}`;
	const exporter = (tab: string, dry = false) => {
		const { score, settings } = song(tab);
		return songExporter(score, settings, everySound, mix, SOUNDS, { dry });
	};
	/** How far apart the two sides of a chord of a program are at most, beside its peak. */
	const apart = (program: number) => {
		const audio = rendered(exporter(keys(program, ':1 (C4 E4 G4) |'), true));
		expect(peak(audio)).toBeGreaterThan(0.01);
		return farthest(side(audio, 0), side(audio, 1)) / peak(audio);
	};

	it('sweep the chorus of an electric piano, synthesizer strings and a pad', () => {
		for (const program of [4, 50, 89]) expect(apart(program)).toBeGreaterThan(0.05);
		// A guitar in the middle of the mix is the same on both sides, and so is
		// an organ: its speaker turns in its samples.
		for (const program of [25, 16, 18]) expect(apart(program)).toBeLessThan(0.001);
	});

	it('sound on every key, also beyond the notes that were recorded', () => {
		const { synthesizer } = exporter(keys(73, ':1 C3 |'), true);
		const { presets } = synthesizer as {
			presets: {
				name: string;
				bank: number;
				regions: { loKey: number; hiKey: number; loVel: number; hiVel: number }[];
			}[];
		};
		const silent = presets.flatMap(({ name, bank, regions }) => {
			// A drum kit's keys are its drums: it has none for some.
			if (bank === 128) return [];
			const answered = new Set<number>();
			for (const { loKey, hiKey, loVel, hiVel } of regions) {
				for (let key = loKey; key <= hiKey; key++)
					for (let velocity = Math.max(1, loVel); velocity <= hiVel; velocity++)
						answered.add(key * 128 + velocity);
			}
			return answered.size === 128 * 127 ? [] : [`${bank} ${name}`];
		});
		expect(presets.length).toBeGreaterThan(128);
		expect(silent).toEqual([]);
		// A flute's lowest recording is a B3, a glockenspiel's a C5.
		for (const [program, note] of [
			[73, 'C3'],
			[9, 'C4'],
			[33, 'C6']
		] as const) {
			expect(peak(rendered(exporter(keys(program, `:1 ${note} |`), true)))).toBeGreaterThan(0.01);
		}
	});

	it('send strings to a hall, which rings on longer than the room', () => {
		const tail = (tab: string) =>
			(rendered(exporter(tab)).length - rendered(exporter(tab, true)).length) / 2 / SAMPLE_RATE;
		expect(tail(ACOUSTIC_DUO)).toBeCloseTo(1, 1);
		expect(tail(keys(48, ':1 (C4 E4 G4) |'))).toBeGreaterThan(1.8);
	});

	it('sound the same after every seek: a sweep and a turning speaker start anew', () => {
		for (const program of [18, 4]) {
			const playing = exporter(keys(program, ':1 (C4 E4 G4) | (C4 E4 G4) |'), true);
			playing.render(700);
			const synthesizer = playing.synthesizer as {
				synthesizeSilent(frames: number): void;
				synthesize(buffer: Float32Array, offset: number, frames: number): unknown;
				channelNoteOn(channel: number, key: number, velocity: number): void;
			};
			const passage = () => {
				// A seek, then a note from there.
				synthesizer.synthesizeSilent(64);
				synthesizer.channelNoteOn(0, 60, 0.75);
				const audio = new Float32Array(2 * 64 * 300);
				for (let at = 0; at < audio.length; at += 128) synthesizer.synthesize(audio, at, 64);
				return audio;
			};
			const first = passage();
			expect(peak(first)).toBeGreaterThan(0.01);
			expect(passage()).toEqual(first);
		}
	});

	it('start anew when alphaTab goes back to the start too, where it makes no silent pass', () => {
		for (const program of [4, 48]) {
			const { synthesizer } = exporter(keys(program, ':1 r |')) as unknown as {
				synthesizer: {
					_voices: { playingPreset: number }[];
					resetSoft(): void;
					channelSetPresetNumber(channel: number, program: number): boolean;
					channelNoteOn(channel: number, key: number, velocity: number): void;
					channelNoteOff(channel: number, key: number): void;
					synthesize(buffer: Float32Array, offset: number, frames: number): unknown;
				};
			};
			const play = (blocks: number) => {
				const audio = new Float32Array(2 * 64 * blocks);
				for (let at = 0; at < audio.length; at += 128) synthesizer.synthesize(audio, at, 64);
				return audio;
			};
			const passage = () => {
				// What alphaTab does to go back: every voice ended, every channel as new.
				synthesizer.resetSoft();
				synthesizer.channelSetPresetNumber(0, program);
				synthesizer.channelNoteOn(0, 60, 0.75);
				return play(300);
			};
			const first = passage();
			expect(peak(first)).toBeGreaterThan(0.01);
			// The note dies away; its room and its sweep are where it left them.
			synthesizer.channelNoteOff(0, 60);
			for (let i = 0; synthesizer._voices.some((voice) => voice.playingPreset !== -1); i++) {
				expect(i).toBeLessThan(100);
				play(100);
			}
			// But for what a voice alphaTab uses again keeps of its filter.
			expect(farthest(passage(), first)).toBeLessThan(1e-6);
		}
	});

	it('play an instrument whose sounds the synthesizer got after it was told the program', () => {
		const { score, settings } = song(keys(0, ':1 (C4 E4 G4) | (C4 E4 G4) | (C4 E4 G4) |'));
		const { midi } = songMidi(score, settings, SOUNDS);
		const { synth, played } = livePlayer();
		synth.loadMidiFile(midi);
		// Bars to play (a remembered loop) take the synthesizer to the first of
		// them, past the song's program changes, while its sounds are on their way.
		const range = new alphaTab.synth.PlaybackRange();
		range.startTick = 3840;
		range.endTick = 2 * 3840;
		synth.playbackRange = range;
		const files = soundFilesFor(new Set([0]), new Set());
		expect(files.length).toBe(2);
		for (const [index, file] of files.entries()) {
			synth.loadSoundFont(everySound[SOUND_FILES.indexOf(file)], index > 0);
		}
		expect(peak(played())).toBeGreaterThan(0.05);
	});
});
