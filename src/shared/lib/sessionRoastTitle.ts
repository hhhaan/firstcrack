import type { RoastSession } from '../types/database.types';
import type { BatchTitleDaily } from '../types/roast';
import { sessionBeanName } from './sessionBeanName';

/** Workspace-wide batch mark. Blank and invalid values use this. */
export const DEFAULT_TOTAL_BATCH_PREFIX = 'PR';
export const TOTAL_BATCH_PREFIX_MAX = 12;

/** Strip separators so the mark is the word glued to the number, like PR304. */
export const normalizeTotalBatchPrefix = (value: unknown): string => {
    if (typeof value !== 'string') return DEFAULT_TOTAL_BATCH_PREFIX;
    const cleaned = value.replace(/[#·]/g, '').replace(/\s+/g, ' ').trim().slice(0, TOTAL_BATCH_PREFIX_MAX);
    return cleaned || DEFAULT_TOTAL_BATCH_PREFIX;
};

export const totalBatchMark = (total: number, prefix: unknown = DEFAULT_TOTAL_BATCH_PREFIX): string =>
    `${normalizeTotalBatchPrefix(prefix)}${total}`;

const BATCH_TITLE_DAILY: readonly BatchTitleDaily[] = ['day', 'profile', 'both', 'none'];

/** Older versions stored one on/off flag for the whole `D17-3` mark. */
export const normalizeBatchTitleDaily = (value: unknown): BatchTitleDaily =>
    value === true
        ? 'both'
        : (BATCH_TITLE_DAILY as readonly unknown[]).includes(value)
          ? (value as BatchTitleDaily)
          : 'none';

/** Day and profile parts are separate checkboxes stored as one mode; none checked is 'none'. */
export const batchTitleDailyMode = (day: boolean, profile: boolean): BatchTitleDaily =>
    day && profile ? 'both' : day ? 'day' : profile ? 'profile' : 'none';

export const batchTitleDailyParts = (mode: BatchTitleDaily) => ({
    day: mode === 'day' || mode === 'both',
    profile: mode === 'profile' || mode === 'both',
});

/**
 * `D17-3`: the day's 17th roast and the 3rd of the day on that profile. `parts` picks which numbers show:
 * `D17` for the day alone, `D-3` for the profile alone. Mirrors the title built in `save_roast_op`.
 */
export const dayBatchMark = (
    day?: number | null,
    dayProfile?: number | null,
    parts: BatchTitleDaily = 'both',
): string => {
    const show = batchTitleDailyParts(parts);
    const dayPart = show.day && day ? `${day}` : '';
    const profilePart = show.profile && dayProfile ? `-${dayProfile}` : '';
    return dayPart || profilePart ? `D${dayPart}${profilePart}` : '';
};

/** Saved metadata survives title edits and hidden title numbering. */
export const sessionBatchNumberLabel = (
    session: Pick<RoastSession, 'profile_batch_number' | 'total_batch_number'> &
        Partial<Pick<RoastSession, 'day_batch_number' | 'day_profile_batch_number'>>,
    prefix: unknown = DEFAULT_TOTAL_BATCH_PREFIX,
    /** The daily mark is opt-in on screen as in the title. */
    daily: BatchTitleDaily = 'none',
): string | null =>
    [
        session.profile_batch_number != null ? `#${session.profile_batch_number}` : null,
        session.total_batch_number != null ? totalBatchMark(session.total_batch_number, prefix) : null,
        dayBatchMark(session.day_batch_number, session.day_profile_batch_number, daily) || null,
    ]
        .filter(Boolean)
        .join(' · ') || null;

/** Roast identity is independent of the linked inventory bean. Preserve legacy display titles. */
export const sessionRoastTitle = (
    session: Parameters<typeof sessionBeanName>[0] & { batch_name?: string | null },
): string | null =>
    session.batch_name?.trim() || session.bean_label?.trim() || sessionBeanName(session)?.trim() || null;

/**
 * Title worth showing as its own field (table cell, PDF row, CSV column).
 * Every untitled roast falls back to its bean name, so only a title that says something
 * the bean name does not is worth repeating — and free-text labels must not pose as beans.
 */
export const sessionDistinctTitle = (
    session: Parameters<typeof sessionBeanName>[0] & { batch_name?: string | null },
): string | null => {
    const title = sessionRoastTitle(session);
    if (!title) return null;
    const beanName = sessionBeanName(session)?.trim();
    return beanName && title.toLowerCase() === beanName.toLowerCase() ? null : title;
};
