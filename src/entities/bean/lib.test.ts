import { describe, expect, it } from 'vitest';
import { activeBeans } from './lib';

describe('activeBeans', () => {
    const beans = [
        { id: 'a', archived_at: null },
        { id: 'b', archived_at: '2026-11-27T00:00:00Z' },
        { id: 'c', archived_at: '2026-11-27T00:00:00Z' },
    ];

    it('hides archived beans', () => {
        expect(activeBeans(beans).map((b) => b.id)).toEqual(['a']);
    });

    it('keeps an archived bean a form already saved', () => {
        expect(activeBeans(beans, ['c', null]).map((b) => b.id)).toEqual(['a', 'c']);
    });
});
