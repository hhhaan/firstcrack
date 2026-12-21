import { describe, expect, it } from 'vitest';
import { isUuid } from './uuid';

describe('isUuid', () => {
    it('accepts canonical uuids in either case', () => {
        expect(isUuid('3f2b8c1e-9d4a-4f6b-8e2a-1c3d5e7f9a0b')).toBe(true);
        expect(isUuid('3F2B8C1E-9D4A-4F6B-8E2A-1C3D5E7F9A0B')).toBe(true);
    });

    it('rejects ids that are not uuids', () => {
        expect(isUuid('')).toBe(false);
        expect(isUuid('opt_3f2b8c1e-9d4a-4f6b-8e2a-1c3d5e7f9a0b')).toBe(false);
        expect(isUuid('rule:2026-09-17')).toBe(false);
        expect(isUuid('a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11:2026-09-01')).toBe(false);
    });
});
