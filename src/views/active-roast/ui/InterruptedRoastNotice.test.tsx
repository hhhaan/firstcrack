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

it('stays as a status notice until the operator acknowledges it', () => {
    const onAcknowledge = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
        act(() => root.render(createElement(InterruptedRoastNotice, { chargedAtMs: Date.now(), onAcknowledge })));
        const notice = host.querySelector('[role="status"]');
        expect(notice?.textContent).toMatch(/activeRoast\.interrupted\.message\|.*\d{1,2}.*\d{2}:\d{2}/);
        const button = host.querySelector('button');
        expect(button?.textContent).toBe('activeRoast.interrupted.acknowledge|');
        act(() => button?.click());
        expect(onAcknowledge).toHaveBeenCalledOnce();
    } finally {
        act(() => root.unmount());
        host.remove();
    }
});
