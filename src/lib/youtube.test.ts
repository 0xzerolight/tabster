import { describe, expect, it } from 'vitest';
import { youtubeVideoId, youtubeWatchUrl } from './youtube';

const ID = 'dQw4w9WgXcQ';

describe('youtubeVideoId', () => {
	it('reads the id from the common link shapes', () => {
		const links = [
			`https://www.youtube.com/watch?v=${ID}`,
			`https://youtube.com/watch?v=${ID}&t=42s&list=PL123`,
			`https://www.youtube.com/watch?feature=share&v=${ID}`,
			`http://m.youtube.com/watch?v=${ID}`,
			`https://music.youtube.com/watch?v=${ID}&si=xyz`,
			`https://youtu.be/${ID}`,
			`https://youtu.be/${ID}?si=abc&t=10`,
			`https://www.youtube.com/embed/${ID}?start=5`,
			`https://www.youtube-nocookie.com/embed/${ID}`,
			`https://www.youtube.com/shorts/${ID}`,
			`https://www.youtube.com/live/${ID}?feature=shared`,
			`https://www.youtube.com/v/${ID}`,
			`www.youtube.com/watch?v=${ID}`,
			`youtu.be/${ID}`,
			`  https://YOUTU.BE/${ID}  `,
			ID
		];
		for (const link of links) expect(youtubeVideoId(link), link).toBe(ID);
	});

	it('refuses other sites, other pages and malformed ids', () => {
		const links = [
			'',
			'hello',
			`https://vimeo.com/${ID}`,
			`https://www.youtube.com.evil.example/watch?v=${ID}`,
			`https://www.youtube.com/watch?v=${ID.slice(1)}`,
			`https://www.youtube.com/watch?v=${ID}x`,
			'https://www.youtube.com/watch',
			'https://www.youtube.com/@channel',
			`https://www.youtube.com/playlist?list=${ID}`,
			`ftp://youtu.be/${ID}`,
			`javascript:alert("${ID}")`,
			`https://youtu.be/`
		];
		for (const link of links) expect(youtubeVideoId(link), link).toBeNull();
	});

	it('links to the video’s page', () => {
		expect(youtubeWatchUrl(ID)).toBe(`https://www.youtube.com/watch?v=${ID}`);
	});
});
