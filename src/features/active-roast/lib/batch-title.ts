import { type BatchPrefixes, dayBatchMark, profileBatchMark, totalBatchMark } from '@shared/lib/sessionRoastTitle';
import type { RoastSession } from '@shared/types/database.types';
import type { BatchTitleDaily, BatchTitleNumbering } from '@shared/types/roast';

export type RoastBatchIdentity = {
    name: string | null;
    title?: string;
    edited?: boolean;
};

/** Preview numbers are display-only; the save transaction assigns the final suffix. */
export const automaticBatchTitle = (
    identity: Pick<RoastBatchIdentity, 'name'>,
    numbering: BatchTitleNumbering = 'none',
    numbers?: Pick<RoastSession, 'profile_batch_number' | 'total_batch_number'> &
        Partial<Pick<RoastSession, 'day_batch_number' | 'day_profile_batch_number'>>,
    prefixes: Partial<BatchPrefixes> = {},
    daily: BatchTitleDaily = 'none',
): string => {
    const suffix = [
        (numbering === 'profile' || numbering === 'both') && numbers?.profile_batch_number
            ? profileBatchMark(numbers.profile_batch_number, prefixes.profile)
            : '',
        (numbering === 'total' || numbering === 'both') && numbers?.total_batch_number
            ? totalBatchMark(numbers.total_batch_number, prefixes.total)
            : '',
        dayBatchMark(numbers?.day_batch_number, numbers?.day_profile_batch_number, daily, prefixes.day),
    ]
        .filter(Boolean)
        .join(' · ');
    const name = identity.name?.trim() ?? '';
    if (!name) return suffix;
    return suffix ? `${name.slice(0, 119 - suffix.length)} ${suffix}` : name.slice(0, 120);
};
