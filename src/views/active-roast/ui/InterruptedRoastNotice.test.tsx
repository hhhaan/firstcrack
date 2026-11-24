// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { InterruptedRoastNotice } from './InterruptedRoastNotice';

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, values?: { time?: string }) => `${key}|${values?.time ?? ''}`,
        i18n: { language: 'en' },
    }),
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('shows a drum check with the previous Charge date until the operator confirms', () => {
    const onAcknowledge = vi.fn();
    const host = document.createElement('div');
    const root = createRoot(host);
    const chargedAt = new Date(2026, 10, 23, 9, 5);
    try {
        act(() =>
            root.render(createElement(InterruptedRoastNotice, { chargedAtMs: chargedAt.getTime(), onAcknowledge })),
        );
        const notice = host.querySelector('[role="status"]');
        expect(notice?.querySelector('h2')?.textContent).toBe('activeRoast.interrupted.title|');
        expect(notice?.textContent).toContain('activeRoast.interrupted.message|');
        const time = notice?.querySelector('time');
        expect(time?.dateTime).toBe(chargedAt.toISOString());
        expect(time?.textContent).toMatch(/activeRoast\.interrupted\.previousCharge\|.*2026.*09:05/);
        const button = host.querySelector('button');
        expect(button?.textContent).toBe('activeRoast.interrupted.acknowledge|');
        expect(onAcknowledge).not.toHaveBeenCalled();
        act(() => button?.click());
        expect(onAcknowledge).toHaveBeenCalledOnce();
    } finally {
        act(() => root.unmount());
    }
});

it.each([null, Number.NaN, Number.POSITIVE_INFINITY, 1e20])(
    'omits unknown or invalid Charge time (%s)',
    (chargedAtMs) => {
        const host = document.createElement('div');
        const root = createRoot(host);
        try {
            act(() => root.render(createElement(InterruptedRoastNotice, { chargedAtMs, onAcknowledge: vi.fn() })));
            expect(host.querySelector('time')).toBeNull();
            expect(host.textContent).not.toMatch(/previousCharge|\?|Invalid Date/);
            expect(host.querySelector('button')).not.toBeNull();
        } finally {
            act(() => root.unmount());
        }
    },
);
