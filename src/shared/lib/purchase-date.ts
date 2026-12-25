import { format, isSameDay } from 'date-fns';

/** `beans.purchase_date` for the picked local day. */
export const purchaseDateKey = (day: Date): string => format(day, 'yyyy-MM-dd');

/**
 * Ledger time for a purchase received on `day`. Today keeps the server clock (undefined);
 * an earlier day is booked at local noon so it reads as that day in nearby time zones.
 */
export const purchasedAt = (day: Date, now = new Date()): string | undefined => {
    if (isSameDay(day, now)) return undefined;
    return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 12).toISOString();
};
