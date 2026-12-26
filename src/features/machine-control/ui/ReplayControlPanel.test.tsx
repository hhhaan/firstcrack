// @vitest-environment jsdom

import i18n from 'i18next';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { beforeAll, describe, expect, it } from 'vitest';
import en from '../../../shared/i18n/locales/en.json';
import type { useReplayControl } from '../model/useReplayControl';
import { CollapsedControlStatus } from './CollapsedControlStatus';
import { ReplayControlPanel } from './ReplayControlPanel';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Replay = ReturnType<typeof useReplayControl>;

const btEvent = { t: 120, bt: 110, heater: 60 };
const timeEvent = { t: 0, bt: 180, heater: 80 };

const baseReplay = (over: Partial<Replay> = {}): Replay =>
    ({
        available: true,
        machineMismatch: false,
        referenceLoading: false,
        missingHeatSet: false,
        blocked: false,
        active: true,
        stopReason: null,
        nextEvent: null,
        nextEventTrigger: null,
        observationHold: false,
        tpTime: 60,
        confirmedTurningPoint: { fallback: false },
        toggle: () => {},
        stop: () => {},
        ...over,
    }) as Replay;

const mount = async (props: { replay?: Replay; folded?: boolean }) => {
    const container = document.createElement('div');
    const root = createRoot(container);
    const render = (next: { replay?: Replay }) =>
        act(() => {
            root.render(
                createElement(
                    I18nextProvider,
                    { i18n },
                    props.folded
                        ? createElement(CollapsedControlStatus, {
                              replay: next.replay ?? baseReplay(),
                          })
                        : createElement(ReplayControlPanel, {
                              replay: next.replay ?? baseReplay(),
                          }),
                ),
            );
        });
    await render(props);
    return {
        container,
        rerender: (replay: Replay) => render({ ...props, replay }),
        unmount: () => act(() => root.unmount()),
    };
};

describe('ReplayControlPanel TP wait (#368 R08)', () => {
    beforeAll(async () => {
        if (!i18n.isInitialized) {
            await i18n.init({
                lng: 'en',
                fallbackLng: 'en',
                resources: { en: { translation: en } },
                interpolation: { escapeValue: false },
            });
        }
    });

    it.each([false, true])('uses explicit conditions for TP hold with folded=%s', async (folded) => {
        const { container, rerender, unmount } = await mount({
            folded,
            replay: baseReplay({
                nextEvent: { ...timeEvent, trigger: 'bt' },
                nextEventTrigger: 'bt',
                confirmedTurningPoint: null,
            }),
        });
        if (folded)
            expect(container.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe(
                en.activeRoast.replay.tp.collapsedWaiting,
            );
        else
            expect(container.querySelector('[data-replay-status]')?.getAttribute('data-replay-status')).toBe('waiting');
        await rerender(
            baseReplay({
                nextEvent: { ...btEvent, trigger: 'time' },
                nextEventTrigger: 'time',
                confirmedTurningPoint: { fallback: true },
            }),
        );
        if (folded) expect(container.querySelector('[role="img"]')?.className).toContain('bg-emerald');
        else
            expect(container.querySelector('[data-replay-status]')?.getAttribute('data-replay-status')).toBe('running');
        unmount();
    });
});
