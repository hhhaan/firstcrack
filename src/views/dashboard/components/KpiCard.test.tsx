// @vitest-environment jsdom
import { pctChange } from '@shared/lib/format';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { KpiCard } from './KpiCard';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('KpiCard change direction', () => {
    it.each([
        { change: pctChange(110, 100), color: 'text-success-text' },
        { change: pctChange(90, 100), color: 'text-danger-text' },
        { change: pctChange(100, 100), color: 'text-secondary' },
        { change: pctChange(99.6, 100), color: 'text-secondary' },
        { change: pctChange(50, 0), color: 'text-secondary' },
    ])('colors $change without changing the caption or format', async ({ change, color }) => {
        const container = document.createElement('div');
        const root = createRoot(container);
        await act(async () =>
            root.render(
                <KpiCard label="Roasted" value="110" change={change} caption="This month" comparison="vs last month">
                    {null}
                </KpiCard>,
            ),
        );
        const changeElement = [...container.querySelectorAll('span')].find((el) => el.textContent === change);
        expect(changeElement?.classList.contains(color)).toBe(true);
        expect(changeElement?.parentElement?.textContent).toBe(`${change} vs last month`);
        const caption = [...container.querySelectorAll('p')].find((el) => el.textContent === 'This month');
        expect(caption?.classList.contains('text-muted')).toBe(true);
        expect(caption?.querySelector('span')?.classList.contains('border-palette-blue')).toBe(true);
        await act(async () => root.unmount());
    });
});
