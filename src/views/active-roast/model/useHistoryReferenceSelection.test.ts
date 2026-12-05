// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { useHistoryReferenceSelection } from './useHistoryReferenceSelection';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = 'owner-1';
const session = (id: string) => ({ id, user_id: OWNER, tsv_path: `${id}.tsv`, roasted_at: '2026-12-05T01:00:00Z' });
let latest: ReturnType<typeof session> | null = null;

vi.mock('@entities/roast', () => ({
    useLatestCompletedRoast: () => ({ data: latest }),
}));

describe('useHistoryReferenceSelection', () => {
    it('follows the previous batch on each save, holds it through a charged batch, and stops on another choice', () => {
        const root = createRoot(document.createElement('div'));
        let api = {} as ReturnType<typeof useHistoryReferenceSelection>;
        let charged = false;
        const Probe = () => {
            api = useHistoryReferenceSelection({ workspaceOwnerId: OWNER, machineId: 'm1', charged });
            return null;
        };
        const render = (next: boolean) => {
            charged = next;
            act(() => root.render(createElement(Probe)));
        };

        latest = session('batch-1');
        render(false);
        act(() => api.choosePrevious());
        expect(api.historyReference?.id).toBe('batch-1');

        // A newer record while charged (a delete mid-roast): the running batch keeps its reference.
        latest = session('batch-2');
        render(true);
        expect(api.historyReference?.id).toBe('batch-1');
        render(false);
        expect(api.historyReference?.id).toBe('batch-2');
        expect(api.followsPrevious).toBe(true);

        act(() => api.choose(null));
        latest = session('batch-3');
        render(false);
        expect(api.followsPrevious).toBe(false);
        expect(api.historyReference).toBeNull();
    });
});
