// Makes the guitars' palm mutes for the build from recordings of real ones:
//
//   node scripts/sounds/run.js mutes [electric] [steel] [nylon] [bass-finger] [bass-pick]
//
// - electric: the EG-IPT dataset (see egipt.ts), a Gibson SG recorded direct,
//   palm-muted on every fret of every string, once with each of its three
//   pickup settings: three recordings of every note.
// - steel: AG-PT-set, acoustic guitars recorded from their own pickups, every
//   fret palm-muted three times at each of three strengths. CC BY 4.0, by
//   Domenico Stefani, Luca Turchet and the Creative, Intelligent, and
//   Multisensory Interactions Laboratory (https://doi.org/10.5281/zenodo.10159492).
//   Nobody has recorded a nylon string's: it plays these too, in its own tone.
// - bass: Pastabass, a Squier Bass VI muted under a pick, a note every minor
//   third, three times at each of its strengths. CC0, by spacecoyote and
//   Karoryfer Samples. `run.js fetch pastabass` first.
//
// None is the guitar Tabster's open notes are, and a mute that sounded like
// another guitar would stand out in every riff. So each set goes through one
// equalizer that gives its open notes the tone of Tabster's: what is left of
// the difference is the hand on the strings. The build brings every note to
// one level (the recipe's `level`), and the recipe's `gain` sets that level
// beside the open notes.
//
// Written to `mutes/<set>` in each source's folder of the cache, an SFZ map
// beside the notes:
// the recipe's `palmMute` parts play those.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Biquad } from '../../src/lib/player/effects/filters.ts';
import { attackStart, CACHE, readSource, SOURCES } from './build.ts';
import { directory, files, halved, pitch, startOf, wav } from './egipt.ts';
import { parseWav, readWav, spectrum, type Recording, type Sfz } from './sfz.ts';

/** The folder of the cache a source's mutes go in: `raw` has what is downloaded, as it came. */
const cached = (id: string, ...parts: string[]) =>
	path.join(CACHE, SOURCES[id].local!, 'mutes', ...parts);

/** A recorded note: the key it is meant to be. */
interface Note extends Recording {
	key: number;
}

/** The middles of the bands two guitars' tones are matched in, two thirds of an octave apart, and how narrow each one's filter is. */
const BANDS = [80, 125, 200, 315, 500, 800, 1250, 2000, 3150, 5000, 8000];
const BAND_Q = 2.1;
/** Nothing of a string is under the first or over the second; a pickup's hum and hiss are. */
const LOWEST = 35;
const HIGHEST = 9000;
/** The seconds from a note's attack its tone is measured over. */
const TONE = 0.25;
/** A note is over once it has sunk this many decibels under its loudest, or after this many seconds: what follows is the room and the pickup. */
const OVER = 42;
const LONGEST = 1;
/** Seconds it fades out over from there. */
const FADE = 0.06;

const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1];

/** A note's level in each of `BANDS`, in decibels, from its attack on. */
function tone({ audio, sampleRate }: Recording): number[] {
	// From a little before the attack, faded in there: a sound that starts at once has every frequency in it.
	const lead = Math.round(0.006 * sampleRate);
	const from = attackStart(audio, sampleRate) - lead;
	const length = Math.round(TONE * sampleRate);
	const sound = new Float64Array(2 ** 16);
	for (let i = 0; i < length && from + i < audio.length; i++) {
		const into = Math.min(1, i / lead);
		sound[i] =
			(audio[from + i] ?? 0) *
			(0.5 - 0.5 * Math.cos(Math.PI * into)) *
			(0.5 + 0.5 * Math.cos((Math.PI * i) / length));
	}
	const power = spectrum(sound);
	const bin = sampleRate / sound.length;
	return BANDS.map((middle) => {
		let sum = 0;
		for (let i = Math.ceil(middle / 2 ** (1 / 3) / bin); i * bin < middle * 2 ** (1 / 3); i++)
			sum += power[i];
		return 10 * Math.log10(sum / sampleRate ** 2 + 1e-18);
	});
}

/** The decibels that take one set of notes to the tone of another: the middle of the notes both have. */
function difference(from: Note[], to: Note[]): number[] {
	const pairs = from.flatMap((note) => {
		const other = to.find(({ key }) => key === note.key);
		return other ? [[tone(note), tone(other)]] : [];
	});
	if (pairs.length < 12) throw new Error(`only ${pairs.length} notes to match a tone by`);
	return BANDS.map((_, band) => median(pairs.map(([a, b]) => b[band] - a[band])));
}

/** The filters that change a tone by these decibels, but for its level. */
function equalizer(wanted: number[], sampleRate: number): () => Biquad[] {
	const level = median(wanted);
	const target = wanted.map((decibels) => decibels - level);
	const gains = [...target];
	const make = () => [
		new Biquad().highPass(sampleRate, LOWEST),
		...gains.map((gain, i) => new Biquad().peak(sampleRate, BANDS[i], BAND_Q, gain)),
		new Biquad().lowPass(sampleRate, HIGHEST)
	];
	// The filters overlap: each is moved by what is still missing at its middle.
	for (let round = 0; round < 40; round++) {
		const filters = make();
		const reached = BANDS.map((hertz) =>
			filters.reduce((sum, filter) => sum + 20 * Math.log10(filter.gainAt(sampleRate, hertz)), 0)
		);
		const middle = median(reached.map((decibels, i) => decibels - target[i]));
		reached.forEach((decibels, i) => (gains[i] += 0.5 * (target[i] - (decibels - middle))));
	}
	return make;
}

/** The note from its attack to where it is over, faded out there. */
function trimmed({ audio, sampleRate, key }: Note, longest = LONGEST): Note {
	const start = Math.max(0, attackStart(audio, sampleRate) - Math.round(0.01 * sampleRate));
	const window = Math.round(0.02 * sampleRate);
	const levels: number[] = [];
	for (let at = start; at + window <= audio.length; at += window) {
		let sum = 0;
		for (let i = at; i < at + window; i++) sum += audio[i] ** 2;
		levels.push(sum);
	}
	const loudest = Math.max(...levels.slice(0, 10));
	const over = levels.findIndex((level, i) => i > 3 && level < loudest * 10 ** (-OVER / 10));
	const fade = Math.round(FADE * sampleRate);
	const end = Math.min(
		audio.length,
		start + (over < 0 ? Infinity : over * window) + fade,
		start + Math.round(longest * sampleRate)
	);
	const kept = audio.slice(start, end);
	for (let i = 0; i < fade; i++)
		kept[kept.length - 1 - i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fade);
	return { audio: kept, sampleRate, key };
}

/** A note's level over each 20 ms from its attack on, in decibels. */
function levelsOf({ audio, sampleRate }: Note): number[] {
	const window = Math.round(0.02 * sampleRate);
	const levels: number[] = [];
	for (let at = attackStart(audio, sampleRate); at + window <= audio.length; at += window) {
		let sum = 0;
		for (let i = at; i < at + window; i++) sum += audio[i] ** 2;
		levels.push(10 * Math.log10(sum / window + 1e-12));
	}
	return levels;
}

/** A note that takes longer than `seconds` to sink by 20 dB, made to do so by then: faded evenly from its attack on. */
function damped(note: Note, seconds: number): Note {
	const levels = levelsOf(note);
	const loudest = Math.max(...levels.slice(0, 6));
	const peak = levels.indexOf(loudest);
	const sunk = levels.findIndex((level, i) => i > peak && level < loudest - 20);
	const taken = (sunk < 0 ? levels.length : sunk - peak) * 0.02;
	if (taken <= seconds) return note;
	const perSecond = 20 / seconds - 20 / taken;
	const start = attackStart(note.audio, note.sampleRate);
	const audio = note.audio.map((value, i) =>
		i < start ? value : value * 10 ** ((-perSecond * (i - start)) / note.sampleRate / 20)
	);
	return { ...note, audio };
}

/** Writes a set's notes, at half their sample rate (nothing of them is over `HIGHEST`), and its map. Each entry holds a key's takes at one strength; `velocities` is what the strength answers. */
function write(
	source: string,
	set: string,
	notes: { note: Note; take: number; velocities: readonly [number, number] }[]
): void {
	const folder = cached(source, set);
	mkdirSync(folder, { recursive: true });
	const recorded = [...new Set(notes.map(({ note }) => note.key))].sort((a, b) => a - b);
	/** The last key a recording plays: up to the next one recorded. */
	const last = (key: number) => (recorded.find((other) => other > key) ?? key + 1) - 1;
	const regions = [...notes]
		.sort((a, b) => a.note.key - b.note.key || a.velocities[0] - b.velocities[0] || a.take - b.take)
		.map(({ note, take, velocities }) => {
			const name = `${note.key}_v${velocities[1]}_t${take}.wav`;
			writeFileSync(path.join(folder, name), wav(halved(note.audio), note.sampleRate / 2));
			// A muted string is a little sharp as the pick leaves it: its pitch is read after that.
			const from = attackStart(note.audio, note.sampleRate) + Math.round(0.05 * note.sampleRate);
			const { hertz } = pitch(
				note.audio.subarray(from, from + Math.round(0.12 * note.sampleRate)),
				note.sampleRate
			);
			const off = 1200 * Math.log2(hertz / (440 * 2 ** ((note.key - 69) / 12)));
			// Past a third of a semitone it is not the string that was measured, but a harmonic or noise.
			const tune = Math.abs(off) < 35 ? Math.round(-off) : 0;
			return `<region>\nsample=${name}\nlokey=${note.key}\nhikey=${last(note.key)}\npitch_keycenter=${note.key}\nlovel=${velocities[0]}\nhivel=${velocities[1]}\nseq_position=${take}\ntune=${tune}\n`;
		});
	writeFileSync(path.join(folder, 'mutes.sfz'), regions.join('\n'));
	console.log(`${set}: ${regions.length} notes`);
}

/** The loudest recording a source of Tabster's has of each key's open note. */
async function openNotes(id: string, sfz?: Sfz): Promise<Note[]> {
	const bank = await readSource(id, sfz);
	const notes = new Map<number, Note>();
	for (const zone of bank.presets[0].zones[0].instrument.zones) {
		const { sample } = zone;
		if (zone.velRange.max < 127 && zone.velRange.max >= 0) continue;
		if (notes.has(sample.originalKey)) continue;
		notes.set(sample.originalKey, {
			audio: sample.getAudioData(),
			sampleRate: sample.sampleRate,
			key: sample.originalKey
		});
	}
	return [...notes.values()];
}

const apply = (filters: Biquad[], note: Note): Note => {
	const audio = Float64Array.from(note.audio);
	for (const filter of filters) filter.run(audio, audio.length);
	return { ...note, audio: Float32Array.from(audio) };
};

// --- Electric ----------------------------------------------------------------

/** The open strings, from the first (the highest). */
const OPEN = [64, 59, 55, 50, 45, 40];
const PICKUPS = ['HB-bridge', 'HB-couple', 'HB-neck'] as const;
/**
 * From this key up a mute sinks by 20 dB in this many seconds at most: two
 * other players' take 0.10 to 0.13 there, this guitar's 0.20.
 */
const HIGH = 60;
const HIGH_RINGS = 0.14;

/**
 * One kind of note EG-IPT recorded with a pickup, a note a key: from the
 * string a guitarist plays it on nearest the nut, the lowest of those it is
 * on. Its files say the string and when each was played: a string's go up
 * from the open one, a fret at a time.
 */
async function egipt(pickup: string, technique: 'muted' | 'ordinario'): Promise<Note[]> {
	const folder = cached('eg-ipt', 'raw', pickup, technique);
	if (!existsSync(path.join(folder, 'done'))) {
		mkdirSync(folder, { recursive: true });
		for (const { name, bytes } of await files(
			await directory(),
			`EG-IPT/${pickup}/DI/${technique}`
		)) {
			const { audio, sampleRate } = parseWav(bytes, name);
			writeFileSync(path.join(folder, `${name}.wav`), wav(halved(audio), sampleRate / 2));
		}
		writeFileSync(path.join(folder, 'done'), '');
	}
	const notes = new Map<number, Note & { fret: number }>();
	for (const name of readdirSync(folder)) {
		const string = Number(/_(\d)s_/.exec(name)?.[1] ?? 0);
		if (!string) continue;
		const { audio, sampleRate } = parseWav(readFileSync(path.join(folder, name)), name);
		const from = attackStart(audio, sampleRate) + Math.round(0.03 * sampleRate);
		const { hertz } = pitch(
			audio.subarray(from, from + Math.round((technique === 'muted' ? 0.1 : 0.3) * sampleRate)),
			sampleRate
		);
		const key = Math.round(69 + 12 * Math.log2(hertz / 440));
		const fret = key - OPEN[string - 1];
		const kept = notes.get(key);
		if (!kept || fret < kept.fret) notes.set(key, { audio, sampleRate, key, fret });
	}
	return [...notes.values()];
}

async function electric(): Promise<void> {
	const guitar = difference(await egipt('HB-bridge', 'ordinario'), await openNotes('fsbs-direct'));
	const sets: Note[][] = [];
	for (const pickup of PICKUPS) sets.push(await egipt(pickup, 'muted'));
	const notes = sets.flatMap((set, i) => {
		// What its own setting of the pickups adds is taken off first.
		const own = difference(set, sets[0]);
		const wanted = guitar.map((decibels, band) => decibels + own[band]);
		console.log(`  ${PICKUPS[i]}: ${wanted.map((decibels) => decibels.toFixed(1)).join(' ')} dB`);
		const filters = equalizer(wanted, set[0].sampleRate);
		return set.map((note) => {
			const toned = apply(filters(), note);
			return {
				note: trimmed(note.key >= HIGH ? damped(toned, HIGH_RINGS) : toned),
				take: i + 1,
				velocities: [0, 127] as const
			};
		});
	});
	write('eg-ipt', 'electric', notes);
}

// --- Steel and nylon ---------------------------------------------------------

/** The guitar taken of the seven: its mutes ring about as long as the middle of all the players', and none of its notes is clipped. */
const PLAYER = 'LucTur';
/** The strengths it was played at, and the velocities each answers: mezzo-piano and under, and the rest. */
const STRENGTHS = [
	['mf', [0, 71]],
	['f', [72, 127]]
] as const;
/** The recordings are a zip stored inside the zip. */
const INNER = 'aGPTset/data/audio.zip';
/** Seconds of the recording kept before a note's label, and at most after it. */
const BEFORE = 0.03;
const AFTER = 1.2;

/** The files of the set that `only` picks, fetched once. */
async function agpt(only: (name: string) => boolean): Promise<Map<string, Buffer>> {
	const outer = { url: SOURCES['ag-pt'].url, kept: cached('ag-pt', 'raw', 'directory.json') };
	const entries = await directory(outer);
	const labels = cached('ag-pt', 'raw', 'note_labels.csv');
	if (!existsSync(labels)) {
		const [{ bytes }] = await files(
			entries,
			'aGPTset/metadata',
			(name) => name === 'note_labels.csv',
			outer
		);
		writeFileSync(labels, bytes);
	}
	const stored = entries.find(({ name }) => name === INNER)!;
	const inner = {
		url: outer.url,
		kept: cached('ag-pt', 'raw', 'audio.json'),
		from: await startOf(outer, stored),
		size: stored.size
	};
	const listed = await directory(inner);
	const folder = cached('ag-pt', 'raw', 'audio');
	mkdirSync(folder, { recursive: true });
	const wanted = listed
		.map(({ name }) => path.basename(name))
		.filter((name) => name.endsWith('.wav') && !name.startsWith('._') && only(name));
	const missing = wanted.filter((name) => !existsSync(path.join(folder, name)));
	if (missing.length > 0) {
		const root = path.dirname(listed.find(({ name }) => name.endsWith(missing[0]))!.name);
		for (const { name, bytes } of await files(
			listed,
			root,
			(name) => missing.includes(`${name}.wav`),
			inner
		))
			writeFileSync(path.join(folder, `${name}.wav`), bytes);
	}
	return new Map(wanted.map((name) => [name, readFileSync(path.join(folder, name))]));
}

/** The takes of each key one of the set's kinds of note was recorded at, on the string that plays it nearest the nut, in the order they were played. */
async function steelNotes(kind: string): Promise<Map<number, Note[]>> {
	const recordings = await agpt((name) => name.includes(`_${kind}_${PLAYER}_`));
	const [head, ...lines] = readFileSync(cached('ag-pt', 'raw', 'note_labels.csv'), 'utf8')
		.trim()
		.split('\n')
		.map((line) => line.trim().split(','));
	const column = (name: string) => head.indexOf(name);
	const [file, at, midi, open] = [
		'audio_file_path',
		'onset_label_samples',
		'pitch_midi',
		'string_openpitch_midi'
	].map(column);
	const keys = new Map<number, { fret: number; notes: Note[] }>();
	for (const [name, bytes] of recordings) {
		const { audio, sampleRate } = parseWav(bytes, name);
		const labels = lines.filter((line) => line[file] === name);
		labels.forEach((line, i) => {
			const key = Number(line[midi]);
			const fret = key - Number(line[open]);
			const kept = keys.get(key);
			if (kept && kept.fret < fret) return;
			const from = Math.max(0, Number(line[at]) - Math.round(BEFORE * sampleRate));
			const next = Number(labels[i + 1]?.[at] ?? audio.length) - Math.round(0.05 * sampleRate);
			const note = {
				audio: audio.slice(from, Math.min(next, from + Math.round(AFTER * sampleRate))),
				sampleRate,
				key
			};
			if (kept?.fret === fret) kept.notes.push(note);
			else keys.set(key, { fret, notes: [note] });
		});
	}
	return new Map([...keys].map(([key, { notes }]) => [key, notes]));
}

/**
 * How long a wound string's mute takes to sink by 20 dB at most: the middle of
 * the seven players'. This one's palm is among the lightest, and Tabster's
 * guitars have more of the lows, which last the longest.
 */
const RINGS = 0.45;

/** Its mutes in the tone of one of Tabster's acoustic guitars. */
async function acoustic(set: string, guitar: string): Promise<void> {
	const plain = [...(await steelNotes('soundholepick_f'))].map(([, notes]) => notes[0]);
	const wanted = difference(plain, await openNotes(guitar));
	console.log(`  ${set}: ${wanted.map((decibels) => decibels.toFixed(1)).join(' ')} dB`);
	const filters = equalizer(wanted, plain[0].sampleRate);
	const notes: Parameters<typeof write>[2] = [];
	for (const [strength, velocities] of STRENGTHS)
		for (const takes of (await steelNotes(`palmmute_${strength}`)).values())
			takes.forEach((note, i) =>
				notes.push({
					note: trimmed(damped(apply(filters(), note), RINGS)),
					take: i + 1,
					velocities
				})
			);
	write('ag-pt', set, notes);
}

// --- Bass --------------------------------------------------------------------

/** Pastabass's keys are an octave over their pitch. */
const OCTAVE = 12;
/** Its strengths, and the velocities each answers. */
const PICKED = [
	[2, [0, 71]],
	[3, [72, 127]]
] as const;
/** A thick string is slower to die away: the seconds kept. */
const BASS_LONGEST = 1.5;

/** Its notes played one way at one strength, by take. */
function pastabass(strings: 'linguine' | 'tagliatelle', layer: number, take: number): Note[] {
	const folder = path.join(CACHE, SOURCES.pastabass.local!, 'samples', strings);
	const semitones: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
	return readdirSync(folder).flatMap((name) => {
		const [, letter, flat, octave] =
			new RegExp(`^([a-g])(b?)(\\d)_vl${layer}_rr${take}\\.wav$`).exec(name) ?? [];
		if (!letter) return [];
		const key = semitones[letter] - flat.length + 12 * (Number(octave) + 1) - OCTAVE;
		return [{ ...readWav(path.join(folder, name)), key }];
	});
}

/** Its muted notes in the tone of one of Tabster's basses: the open ones of the same strings say what its own is. */
async function bass(set: string, map: string): Promise<void> {
	const wanted = difference(
		pastabass('linguine', 3, 1),
		await openNotes('black-and-blue', {
			samples: 'Programs',
			transpose: -OCTAVE,
			maps: [{ file: `Programs/maps/${map}`, velocities: [0, 127] }]
		})
	);
	console.log(`  ${set}: ${wanted.map((decibels) => decibels.toFixed(1)).join(' ')} dB`);
	const notes: Parameters<typeof write>[2] = [];
	for (const [layer, velocities] of PICKED)
		for (const take of [1, 2, 3])
			for (const note of pastabass('tagliatelle', layer, take))
				notes.push({
					note: trimmed(apply(equalizer(wanted, note.sampleRate)(), note), BASS_LONGEST),
					take,
					velocities
				});
	write('pastabass', set, notes);
}

/** node scripts/sounds/run.js mutes [electric] [steel] [nylon] [bass-finger] [bass-pick] */
export async function main(args: string[]): Promise<void> {
	const asked = (set: string) => args.length === 0 || args.includes(set);
	if (asked('electric')) await electric();
	if (asked('steel')) await acoustic('steel', 'steel');
	if (asked('nylon')) await acoustic('nylon', 'nylon');
	if (asked('bass-finger')) await bass('bass-finger', 'darkblack_reg_mf_map.sfz');
	if (asked('bass-pick')) await bass('bass-pick', 'babyblue_reg_ff_map.sfz');
}
