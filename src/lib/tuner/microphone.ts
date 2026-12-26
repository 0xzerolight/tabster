// The microphone for the tuner: frames of samples, one per animation frame,
// from an AnalyserNode. Browsers offer the microphone only in a secure
// context (HTTPS or localhost), so on plain http at a LAN address the page
// explains that instead.

import { frameSize } from './pitch';

/** Why the microphone cannot be used on this page; null when it can. */
export function microphoneProblem(): 'insecure' | 'unsupported' | null {
	if (!window.isSecureContext) return 'insecure';
	if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === 'undefined') {
		return 'unsupported';
	}
	return null;
}

export interface Listening {
	stop(): void;
}

/**
 * Asks for the microphone and calls `onframe` with its latest samples at
 * every animation frame until stopped; `onended` when the microphone goes away
 * by itself (unplugged, or taken back by the browser). Rejects when the
 * microphone is refused or missing (a DOMException whose name says which).
 */
export async function listen(
	onframe: (frame: Float32Array<ArrayBuffer>, sampleRate: number) => void,
	onended: () => void
): Promise<Listening> {
	const stream = await navigator.mediaDevices.getUserMedia({
		// The tuner wants the string as it sounds, not a voice call's processing.
		audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
	});
	let opened: AudioContext | null = null;
	const release = () => {
		for (const track of stream.getTracks()) track.stop();
		void opened?.close();
	};
	try {
		const context = (opened = new AudioContext());
		const source = context.createMediaStreamSource(stream);
		const analyser = context.createAnalyser();
		analyser.fftSize = frameSize(context.sampleRate);
		source.connect(analyser);
		await context.resume();
		const frame = new Float32Array(analyser.fftSize);
		let request = 0;
		const tick = () => {
			analyser.getFloatTimeDomainData(frame);
			onframe(frame, context.sampleRate);
			request = requestAnimationFrame(tick);
		};
		request = requestAnimationFrame(tick);
		// Not fired for a track this page stops itself.
		stream.getTracks()[0].addEventListener('ended', onended);
		return {
			stop() {
				cancelAnimationFrame(request);
				source.disconnect();
				release();
			}
		};
	} catch (error) {
		release();
		throw error;
	}
}
