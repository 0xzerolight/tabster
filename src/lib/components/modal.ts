/**
 * Opens a dialog as modal, for the time its component is mounted. The browser
 * returns the focus only when a dialog closes while still on the page, and an
 * unmounted one has left it: the returned cleanup gives the focus back to what
 * had it before.
 */
export function openModal(dialog: HTMLDialogElement): () => void {
	const before = document.activeElement;
	dialog.showModal();
	return () => {
		dialog.close();
		if (before instanceof HTMLElement) before.focus({ preventScroll: true });
	};
}
