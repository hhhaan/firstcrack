import { describe, expect, it } from 'vitest';
import { createPayloadOpIdSlot } from './payload-op-id';

const counter = () => {
    let n = 0;
    return () => `id-${++n}`;
};

describe('createPayloadOpIdSlot', () => {
    it('reuses the id when the same payload is retried', () => {
        const slot = createPayloadOpIdSlot(counter());
        expect(slot.idFor('p1:10')).toBe('id-1');
        expect(slot.idFor('p1:10')).toBe('id-1');
    });

    it('issues a new id for a different payload so the server does not drop it as a duplicate', () => {
        const slot = createPayloadOpIdSlot(counter());
        expect(slot.idFor('p1:10')).toBe('id-1');
        expect(slot.idFor('p2:10')).toBe('id-2');
        expect(slot.idFor('p2:11')).toBe('id-3');
    });

    it('issues a new id for an identical payload after a confirmed commit', () => {
        const slot = createPayloadOpIdSlot(counter());
        expect(slot.idFor('p1:10')).toBe('id-1');
        slot.clear();
        expect(slot.idFor('p1:10')).toBe('id-2');
    });
});
