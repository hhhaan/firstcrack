import { describe, expect, it } from 'vitest';
import {
    batchTitleDailyMode,
    normalizeBatchTitleDaily,
    normalizeDayBatchPrefix,
    normalizeProfileBatchPrefix,
    normalizeTotalBatchPrefix,
    sessionBatchNumberLabel,
    sessionDistinctTitle,
    sessionRoastTitle,
} from './sessionRoastTitle';

it('renders independent batch metadata and leaves unknown legacy numbers empty', () => {
    expect(sessionBatchNumberLabel({ profile_batch_number: 9, total_batch_number: 13 })).toBe('#9 · PR13');
    expect(sessionBatchNumberLabel({ profile_batch_number: null, total_batch_number: 13 }, { total: 'LOT' })).toBe(
        'LOT13',
    );
    expect(normalizeTotalBatchPrefix('  LOT#  ')).toBe('LOT');
    expect(normalizeTotalBatchPrefix('')).toBe('PR');
    expect(normalizeTotalBatchPrefix('x'.repeat(20))).toHaveLength(12);
    expect(sessionBatchNumberLabel({ profile_batch_number: null, total_batch_number: 13 })).toBe('PR13');
    expect(sessionBatchNumberLabel({ profile_batch_number: 9, total_batch_number: null })).toBe('#9');
    expect(sessionBatchNumberLabel({ profile_batch_number: null, total_batch_number: null })).toBeNull();
});

it('uses custom profile and day prefixes, keeping # for profiles and dropping separators', () => {
    const session = {
        profile_batch_number: 9,
        total_batch_number: 13,
        day_batch_number: 4,
        day_profile_batch_number: 2,
    };
    expect(sessionBatchNumberLabel(session, { profile: 'P', total: 'LOT', day: 'Day' }, 'both')).toBe(
        'P9 · LOT13 · Day4-2',
    );
    expect(normalizeProfileBatchPrefix(' No.· ')).toBe('No.');
    expect(normalizeProfileBatchPrefix('')).toBe('#');
    expect(normalizeDayBatchPrefix('   ')).toBe('D');
});

it('keeps batch titles separate from linked beans with a consistent legacy fallback', () => {
    const session = { batch_name: '  Batch C ', bean_label: 'Legacy title', beans: { name: 'Green B' } };
    expect(sessionRoastTitle(session)).toBe('Batch C');
    expect(sessionRoastTitle({ ...session, batch_name: '  ' })).toBe('Legacy title');
    expect(sessionRoastTitle({ ...session, batch_name: null, bean_label: null })).toBe('Green B');
    expect(sessionRoastTitle({ batch_name: null, bean_label: null, beans: null })).toBeNull();
    expect(session.beans.name).toBe('Green B');
});

describe('sessionDistinctTitle', () => {
    it('reports a title only when it says something the bean name does not', () => {
        const titled = { batch_name: 'Batch C', bean_label: null, beans: { name: 'Green B' } };
        expect(sessionDistinctTitle(titled)).toBe('Batch C');
        expect(sessionDistinctTitle({ ...titled, batch_name: 'green b' })).toBeNull();
        expect(sessionDistinctTitle({ ...titled, batch_name: null })).toBeNull();
        // Free text with no inventory bean is already the bean column — never repeat it as a title.
        expect(sessionDistinctTitle({ batch_name: null, bean_label: 'Legacy title', beans: null })).toBeNull();
        expect(sessionDistinctTitle({ batch_name: null, bean_label: 'Ethiopia', beans: null })).toBeNull();
        expect(sessionDistinctTitle({ batch_name: null, bean_label: 'Ethiopia', beans: { name: 'Green B' } })).toBe(
            'Ethiopia',
        );
    });
});

it('shows the saved daily mark only when asked', () => {
    const session = {
        profile_batch_number: 3,
        total_batch_number: 12,
        day_batch_number: 17,
        day_profile_batch_number: 3,
    };
    expect(sessionBatchNumberLabel(session)).toBe('#3 · PR12');
    expect(sessionBatchNumberLabel(session, {}, 'both')).toBe('#3 · PR12 · D17-3');
    expect(sessionBatchNumberLabel(session, {}, 'day')).toBe('#3 · PR12 · D17');
    expect(sessionBatchNumberLabel(session, {}, 'profile')).toBe('#3 · PR12 · D-3');
});

it('reads the old on/off daily setting as both parts', () => {
    expect(normalizeBatchTitleDaily(true)).toBe('both');
    expect(normalizeBatchTitleDaily(false)).toBe('none');
    expect(normalizeBatchTitleDaily('day')).toBe('day');
    expect(normalizeBatchTitleDaily('nope')).toBe('none');
    expect(batchTitleDailyMode(true, false)).toBe('day');
    expect(batchTitleDailyMode(false, true)).toBe('profile');
    expect(batchTitleDailyMode(false, false)).toBe('none');
});
