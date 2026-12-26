import { describe, expect, it } from 'vitest';
import { beanMetaFromJoin, beanMetaLine } from './cupping-bean-meta.ts';

const row = {
    name: 'Kenya AA',
    origin: 'Kenya',
    region: 'Nyeri',
    variety: 'SL28',
    process: 'Washed',
    farm: 'Gathaithi',
};

describe('beanMetaFromJoin', () => {
    it('reads a many-to-one object embed', () => {
        expect(beanMetaFromJoin({ user_id: 'owner', ...row }, 'owner')).toEqual(row);
    });

    it('unwraps a supabase-js array embed', () => {
        expect(beanMetaFromJoin([{ user_id: 'owner', ...row }], 'owner')).toEqual(row);
    });

    it('hides a bean of another owner', () => {
        expect(beanMetaFromJoin({ user_id: 'other', ...row }, 'owner')).toBeNull();
        expect(beanMetaFromJoin(row, 'owner')).toBeNull();
    });

    it('returns null for missing / empty joins', () => {
        expect(beanMetaFromJoin(null, 'owner')).toBeNull();
        expect(beanMetaFromJoin(undefined, 'owner')).toBeNull();
        expect(beanMetaFromJoin([], 'owner')).toBeNull();
    });
});

describe('beanMetaLine', () => {
    it('joins origin through farm', () => {
        expect(beanMetaLine(row)).toBe('Kenya · Nyeri · SL28 · Washed · Gathaithi');
    });
});
