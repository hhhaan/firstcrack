import type { RoastSession } from '../types/database.types';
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

/** `D17-3`: the day's 17th roast and the 3rd of the day on that profile. */
export const dayBatchMark = (day?: number | null, dayProfile?: number | null): string =>
    day ? `D${day}${dayProfile ? `-${dayProfile}` : ''}` : '';

/** Saved metadata survives title edits and hidden title numbering. */
export const sessionBatchNumberLabel = (
    session: Pick<RoastSession, 'profile_batch_number' | 'total_batch_number'> &
        Partial<Pick<RoastSession, 'day_batch_number' | 'day_profile_batch_number'>>,
    prefix: unknown = DEFAULT_TOTAL_BATCH_PREFIX,
    /** The daily mark is opt-in on screen as in the title. */
    daily = false,
): string | null =>
    [
        session.profile_batch_number != null ? `#${session.profile_batch_number}` : null,
        session.total_batch_number != null ? totalBatchMark(session.total_batch_number, prefix) : null,
        daily ? dayBatchMark(session.day_batch_number, session.day_profile_batch_number) : null,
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
