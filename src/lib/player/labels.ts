// alphaTab letters a few things its own way with no setting for it: "LetRing"
// over a let-ring line, and chord names exactly as the file has them, where
// Guitar Pro writes the music signs ♯ and ♭, which a text font spaces widely.
// Each piece of notation alphaTab puts on the page is re-lettered here.

const WORDS: Record<string, string> = { LetRing: 'let ring' };

/** The text as the page shows it. */
export function relabel(text: string): string {
	return WORDS[text] ?? text.replaceAll('\u266F', '#').replaceAll('\u266D', 'b');
}

function reletter(root: Element): void {
	for (const text of root.querySelectorAll('text')) {
		const current = text.textContent ?? '';
		const next = relabel(current);
		if (next !== current) text.textContent = next;
	}
}

/** Re-letters the notation in `element` as alphaTab draws it; returns the cleanup. */
export function watchLabels(element: Element): () => void {
	const observer = new MutationObserver((records) => {
		for (const record of records) {
			for (const node of record.addedNodes) {
				if (node instanceof Element) reletter(node);
			}
		}
	});
	observer.observe(element, { childList: true, subtree: true });
	reletter(element);
	return () => observer.disconnect();
}
