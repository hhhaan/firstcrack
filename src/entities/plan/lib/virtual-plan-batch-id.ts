import { isUuid } from '@shared/lib/uuid';
import { format, isValid, parseISO } from 'date-fns';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const isCanonicalDate = (date: string): boolean => {
    if (!DATE_RE.test(date)) return false;
    const parsed = parseISO(`${date}T00:00:00`);
    return isValid(parsed) && format(parsed, 'yyyy-MM-dd') === date;
};

/** Canonical virtual occurrence id: `{ruleUuid}:{yyyy-MM-dd}` with a real calendar date. */
export const parseVirtualPlanBatchId = (id: string): { ruleId: string; originalDate: string } | null => {
    const parts = id.split(':');
    if (parts.length !== 2) return null;
    const [ruleId, originalDate] = parts;
    if (!isUuid(ruleId) || !isCanonicalDate(originalDate)) return null;
    return { ruleId, originalDate };
};
