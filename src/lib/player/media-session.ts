// What the browser's own media controls (a keyboard's media keys, a headset,
// a lock screen) show and do: the tab's title and artist, play and pause.
// Which of them a browser shows, and for what it plays, is its own choice.

/** What the controls do; each says what it wants, so pressing one twice changes nothing. */
export interface MediaActions {
	play: () => void;
	pause: () => void;
}

/** Takes the controls for a tab; returns what gives them back. */
export function takeMediaControls(
	{ title, artist }: { title: string; artist: string },
	{ play, pause }: MediaActions
): () => void {
	if (!('mediaSession' in navigator)) return () => {};
	const session = navigator.mediaSession;
	session.metadata = new MediaMetadata({ title, artist });
	session.setActionHandler('play', play);
	session.setActionHandler('pause', pause);
	return () => {
		session.metadata = null;
		session.playbackState = 'none';
		session.setActionHandler('play', null);
		session.setActionHandler('pause', null);
	};
}

/** Tells the controls whether the tab plays. */
export function showPlaying(playing: boolean): void {
	if ('mediaSession' in navigator) {
		navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
	}
}
