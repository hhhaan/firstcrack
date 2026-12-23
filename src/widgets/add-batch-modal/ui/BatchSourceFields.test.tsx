// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { BatchSourceFields } from './BatchSourceFields';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it.each(['Single Origin', 'Pre-roast Blend'] as const)(
    'describes the %s source button with its error message',
    (batchType) => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const root = createRoot(host);
        const render = (sourceInvalid: boolean) =>
            act(() =>
                root.render(
                    createElement(BatchSourceFields, {
                        batchType,
                        profileId: '',
                        beanId: '',
                        blendId: null,
                        profileItems: [],
                        beanItems: [],
                        blends: [],
                        stockSummaries: {},
                        plannedGrams: 0,
                        stockChecks: { isShortage: false, blendShortages: [] },
                        onProfileSelect: () => {},
                        onBeanSelect: () => {},
                        onBlendSelect: () => {},
                        sourceInvalid,
                    }),
                ),
            );
        const sourceButton = () => host.querySelectorAll('button')[1];

        render(false);
        expect(sourceButton().hasAttribute('aria-describedby')).toBe(false);
        render(true);
        const message = host.querySelector('[role="alert"]');
        expect(message?.textContent).toBe('schedule.error.sourceRequired');
        expect(sourceButton().getAttribute('aria-describedby')).toBe(message?.id);

        act(() => root.unmount());
        host.remove();
    },
);
