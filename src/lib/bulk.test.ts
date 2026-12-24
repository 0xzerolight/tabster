import { describe, expect, it } from 'vitest';
import { inTurn, sharedValue, tick, type BulkProgress } from './bulk.js';

describe('tick', () => {
	const shown = [10, 11, 12, 13, 14];

	it('selects and deselects one tab', () => {
		expect(tick([], shown, 12, true, null)).toEqual([12]);
		expect(tick([12, 14], shown, 12, false, null)).toEqual([14]);
	});

	it('gives the rows from the one ticked before the same state, in either direction', () => {
		expect(tick([11], shown, 13, true, 11)).toEqual([11, 12, 13]);
		expect(tick([14], shown, 12, true, 14)).toEqual([14, 12, 13]);
		expect(tick([10, 11, 12, 13, 14], shown, 13, false, 11)).toEqual([10, 14]);
	});

	it('takes the one row when the row ticked before is no longer shown', () => {
		expect(tick([], shown, 13, true, 99)).toEqual([13]);
	});
});

describe('sharedValue', () => {
	it('is the value every tab has, null when they differ', () => {
		expect(sharedValue(['a', 'a'])).toBe('a');
		expect(sharedValue(['', ''])).toBe('');
		expect(sharedValue(['a', ''])).toBeNull();
	});
});

describe('inTurn', () => {
	const tabs = [
		{ id: 1, title: 'One' },
		{ id: 2, title: 'Two' },
		{ id: 3, title: 'Three' },
		{ id: 4, title: 'Four' }
	];

	it('sends one request at a time, goes on past failures and names them', async () => {
		let open = 0;
		const order: number[] = [];
		const steps: BulkProgress[] = [];
		const result = await inTurn(
			tabs,
			async ({ id }) => {
				expect(++open).toBe(1);
				await Promise.resolve();
				open--;
				order.push(id);
				if (id === 2) return Response.json({ message: 'No tab with this id.' }, { status: 404 });
				if (id === 3) throw new TypeError('Failed to fetch');
				if (id === 4) return new Response('oops', { status: 500 });
				return new Response(null, { status: 204 });
			},
			(progress) => steps.push(progress)
		);
		expect(order).toEqual([1, 2, 3, 4]);
		expect(result).toEqual({
			total: 4,
			done: 1,
			failed: [
				{ id: 2, title: 'Two', reason: 'No tab with this id.' },
				{ id: 3, title: 'Three', reason: 'The server could not be reached.' },
				{ id: 4, title: 'Four', reason: 'The server answered 500.' }
			]
		});
		expect(steps.map(({ done, failed }) => [done, failed.length])).toEqual([
			[0, 0],
			[1, 0],
			[1, 1],
			[1, 2],
			[1, 3]
		]);
	});
});
