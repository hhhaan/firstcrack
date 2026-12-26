import { isSameMonth, startOfMonth } from 'date-fns';

export const DASHBOARD_MONTH_LOOKBACK = 24;

const monthIndex = (date: Date) => date.getFullYear() * 12 + date.getMonth();

export const dashboardMonthOffset = (month: Date, now = new Date()): number =>
    monthIndex(startOfMonth(month)) - monthIndex(startOfMonth(now));

export const canGoToPreviousDashboardMonth = (month: Date, now = new Date()) =>
    dashboardMonthOffset(month, now) > -DASHBOARD_MONTH_LOOKBACK;

export const canGoToNextDashboardMonth = (month: Date, now = new Date()) => !isSameMonth(month, now);
