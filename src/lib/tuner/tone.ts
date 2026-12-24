// The tuner's reference tone: a string's note from an oscillator. Plain Web
// Audio, so it also plays over http, where the microphone is not offered.

/** Seconds a tone sounds, its fades included. */
const LENGTH = 2.5;
/** Seconds a tone takes to fade in or out, so it does not click. */
const FADE = 0.03;
/** Seconds of silence before a tone counts as ended: the speaker and the room lag behind. */
const ECHO = 0.3;
const LEVEL = 0.3;

/**
 * The strength of each harmonic (the first entry, the constant part, is
 * none). A bass string's fundamental is below what small speakers play; its
 * harmonics carry the pitch there.
 */
const HARMONICS = [0, 1, 1 / 2, 1 / 3, 1 / 4, 1 / 5, 1 / 6, 1 / 7, 1 / 8];

export interface ReferenceTone {
	/** Plays a frequency for a moment, in place of a tone still sounding. */
	play(frequency: number): void;
	/** Fades out the tone that sounds, if any. */
	stop(): void;
	/** Lets the audio output go. */
	close(): void;
}

/** `onend` is called when a tone has died away and no other has taken its place. */
export function createReferenceTone(onend: () => void): ReferenceTone {
	let context: AudioContext | null = null;
	let current: { oscillator: OscillatorNode; output: GainNode; stopping: boolean } | null = null;

	function stop() {
		if (!context || !current || current.stopping) return;
		current.stopping = true;
		const now = context.currentTime;
		const { oscillator, output } = current;
		output.gain.setValueAtTime(1, now);
		output.gain.linearRampToValueAtTime(0, now + FADE);
		oscillator.stop(now + FADE + ECHO);
	}

	return {
		play(frequency) {
			// Opened at the first click: browsers start audio only after one.
			context ??= new AudioContext();
			void context.resume();
			stop();
			const now = context.currentTime;
			const oscillator = context.createOscillator();
			oscillator.setPeriodicWave(
				context.createPeriodicWave(new Float32Array(HARMONICS.length), new Float32Array(HARMONICS))
			);
			oscillator.frequency.value = frequency;
			const envelope = context.createGain();
			envelope.gain.setValueAtTime(0, now);
			envelope.gain.linearRampToValueAtTime(LEVEL, now + FADE);
			envelope.gain.setValueAtTime(LEVEL, now + LENGTH - FADE);
			envelope.gain.linearRampToValueAtTime(0, now + LENGTH);
			const output = context.createGain();
			oscillator.connect(envelope).connect(output).connect(context.destination);
			const tone = { oscillator, output, stopping: false };
			current = tone;
			oscillator.onended = () => {
				if (current !== tone) return;
				current = null;
				onend();
			};
			oscillator.start(now);
			oscillator.stop(now + LENGTH + ECHO);
		},
		stop,
		close() {
			void context?.close();
			context = null;
			current = null;
		}
	};
}
