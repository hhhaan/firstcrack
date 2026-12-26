// @vitest-environment jsdom

import type { RoastTimeDay } from '@entities/roast';
import ko from '@shared/i18n/locales/ko.json';
import { createInstance } from 'i18next';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoastStatsSettingsTab } from './RoastStatsSettingsTab';

const query = vi.hoisted(() => ({
    data: undefined as RoastTimeDay[] | undefined,
    isError: false,
    fetchStatus: 'idle',
    refetch: vi.fn(),
}));
const saved = vi.hoisted(() => ({ set: vi.fn(() => Promise.resolve()) }));

vi.mock('@entities/roast', () => ({ useRoastTimeDays: () => query }));
vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ workspaceOwnerId: 'owner-1', isWorkspaceReady: true }),
}));
vi.mock('@shared/lib/settings-store', () => ({
    settingsGet: () => Promise.resolve(undefined),
    settingsSet: saved.set,
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HOUR = 3600;
const day = (key: string, hours: number, batches: number): RoastTimeDay => ({
    day: key,
    seconds: hours * HOUR,
    batches,
    grams: batches * 5000,
});

describe('RoastStatsSettingsTab', () => {
    let container: HTMLDivElement;
    let root: Root;
    const i18n = createInstance();

    const open = async () => {
        root = createRoot(container);
        await act(async () => {
            root.render(
                <I18nextProvider i18n={i18n}>
                    <RoastStatsSettingsTab />
                </I18nextProvider>,
            );
        });
        return container.textContent ?? '';
    };
    const reopen = async () => {
        await act(async () => root.unmount());
        return open();
    };

    beforeEach(async () => {
        vi.useFakeTimers({ now: new Date(2026, 11, 24, 15), toFake: ['Date'] });
        await i18n.use(initReactI18next).init({ lng: 'ko', resources: { ko: { translation: ko } } });
        container = document.createElement('div');
        document.body.append(container);
        Object.assign(query, { data: undefined, isError: false, fetchStatus: 'idle' });
        vi.clearAllMocks();
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        container.remove();
        vi.useRealTimers();
    });

    it('shows the total, then what was added since the last visit', async () => {
        query.data = [day('2026-12-14', 20, 100)];
        const first = await open();
        expect(first).toContain('20시간0분');
        expect(first).toContain('100배치');
        expect(first).toContain('500kg');
        expect(first).not.toContain('이후');

        query.data = [...query.data, day('2026-12-22', 3, 15)];
        const second = await reopen();
        expect(second).toContain('23시간0분');
        expect(second).toContain('+3시간12월 24일 이후');
        expect(second).toContain('최근 1년 2일 · 2주 연속');

        query.data = [...query.data, day('2026-12-24', 4, 15)];
        const third = await reopen();
        expect(third).toContain('+4시간12월 24일 이후');
        expect(third).toContain('27시간0분');

        expect(await reopen()).not.toContain('+4시간');
    });

    it('waits for fresh data before it remembers the total', async () => {
        query.data = [];
        query.fetchStatus = 'fetching';
        await open();
        expect(saved.set).not.toHaveBeenCalled();

        Object.assign(query, { fetchStatus: 'idle', isError: true });
        await reopen();
        expect(saved.set).not.toHaveBeenCalled();

        query.isError = false;
        await reopen();
        expect(saved.set).toHaveBeenCalled();
    });

    it('explains the screen before the first roast', async () => {
        query.data = [];
        const text = await open();
        expect(text).toContain('0시간');
        expect(text).toContain('로스팅을 저장하면 시간이 쌓이고 그날 칸이 채워집니다.');
        expect(text).not.toContain('하루 최고');
    });

    it('keeps the layout without a false zero and offers a retry when loading fails', async () => {
        query.isError = true;
        const text = await open();
        expect(text).toContain('로스팅 통계를 불러오지 못했습니다.');
        expect(text).toContain('하루 최고—');
        expect(text).not.toContain('0시간');
        expect(container.querySelectorAll('[data-day]').length).toBeGreaterThan(360);
        await act(async () => container.querySelector('button')?.click());
        expect(query.refetch).toHaveBeenCalledOnce();
    });
});
