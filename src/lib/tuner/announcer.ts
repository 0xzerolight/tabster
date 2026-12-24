// The tuner's reading for a screen reader. The display changes with every
// frame; spoken like that, the speech would never finish a sentence.

/** The shortest time between two announcements, in milliseconds. */
const EVERY = 1000;

export interface Announcer {
	/** The text as it now stands: said at once, or when the last one has had its time. */
	update(text: string): void;
	stop(): void;
}

/** Passes on a changing text at most once a second, and only when it differs from the last said. */
export function createAnnouncer(say: (text: string) => void): Announcer {
	let latest = '';
	let said = '';
	/** Runs for a second after each announcement. */
	let timer: ReturnType<typeof setTimeout> | undefined;
	const announce = () => {
		timer = undefined;
		if (latest === said) return;
		said = latest;
		say(said);
		timer = setTimeout(announce, EVERY);
	};
	return {
		update(text) {
			latest = text;
			if (timer === undefined) announce();
		},
		stop() {
			clearTimeout(timer);
		}
	};
}
