// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const files = vi.hoisted(() => ({ session: vi.fn(async () => {}), bbp: vi.fn(async () => {}) }));
vi.mock('@shared/lib/tsv-writer', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@shared/lib/tsv-writer')>()),
    deleteSessionTsv: files.session,
    deleteBbpTsv: files.bbp,
}));

import { useBbpStore } from '../model/bbp';
import { enqueueRoastCharge, listPendingRoastCharges } from '../model/pendingRoastCharges';
import { createPendingRoastSave, listPendingRoastSaves, writePendingRoastSave } from '../model/pendingRoastSave';
import { useRoastingStore } from '../model/status';
import { forgetAccountRoasts } from './forgetAccountRoasts';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const save = (userId: string, sessionId: string, actorId: string) =>
    createPendingRoastSave(
        {
            formData: {
                notes: '',
                weightGrams: 0,
                roastLevel: null,
                beanId: null,
                deductStock: false,
            },
            handoffBeanName: null,
            sessionId,
            userId,
            actorId,
            elapsed: 600,
            roastStartTime: 1_000,
            rawBT: 200,
            selectedBeanId: null,
            targetProfileId: null,
            planBatchHandoff: null,
            logEntries: [],
        },
        true,
    );

beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
});
afterEach(() => {
    useBbpStore.getState().abort();
    useBbpStore.getState().setWorkspace(null);
});

it('removes only the deleted account workspace records and their curves', async () => {
    writePendingRoastSave(save('gone', A, 'gone'));
    // Recorded by the deleted account for another workspace: that workspace keeps it.
    writePendingRoastSave(save('team', B, 'gone'));
    enqueueRoastCharge({ owner: 'gone', id: A, chargedAt: '2026-01-01T00:00:00Z' });
    enqueueRoastCharge({ owner: 'team', id: B, chargedAt: '2026-01-01T00:00:00Z' });
    useBbpStore.getState().setWorkspace('gone');
    useBbpStore.getState().begin(Date.now());

    await forgetAccountRoasts('gone');

    expect(listPendingRoastSaves().map((item) => item.params.sessionId)).toEqual([B]);
    expect(listPendingRoastCharges().map((item) => item.owner)).toEqual(['team']);
    expect(files.session.mock.calls).toEqual([[A]]);
    expect(useBbpStore.getState().active).toBe(false);
});

it('removes a stored wait after a restart, but not another workspace wait', async () => {
    for (const [owner, left] of [
        ['gone', false],
        ['team', true],
    ] as const) {
        files.bbp.mockClear();
        useBbpStore.getState().setWorkspace(owner);
        useBbpStore.getState().begin(Date.now());
        // A restarted app has neither the store state nor the tab token.
        useBbpStore.setState({ active: false, ownerId: null, liveGeneration: '' });
        sessionStorage.clear();
        await forgetAccountRoasts('gone');
        expect(localStorage.getItem('fc_bbp_live') !== null).toBe(left);
        expect(files.bbp).toHaveBeenCalledTimes(left ? 0 : 1);
    }
});

it('stops a running wait without an owner, but not another workspace wait', async () => {
    for (const [owner, running] of [
        [null, false],
        ['team', true],
    ] as const) {
        useBbpStore.getState().setWorkspace(owner);
        useBbpStore.getState().begin(Date.now());
        await forgetAccountRoasts('gone');
        expect(useBbpStore.getState().active).toBe(running);
        useBbpStore.getState().abort();
    }
});

it('keeps another workspace stored wait and file when a chart-only wait stops', async () => {
    useBbpStore.getState().setWorkspace('team');
    useBbpStore.getState().begin(Date.now());
    // Restarted app: the stored wait of `team` is still there when a chart-only wait begins without an owner.
    useBbpStore.setState({ active: false, ownerId: null, liveGeneration: '', workspaceOwnerId: null });
    sessionStorage.clear();
    useBbpStore.getState().begin(Date.now(), [], false);
    await forgetAccountRoasts('gone');
    expect(useBbpStore.getState().active).toBe(false);
    expect(localStorage.getItem('fc_bbp_live')).not.toBeNull();
    expect(files.bbp).not.toHaveBeenCalled();
});

it('removes the curve files of an unsaved completed roast', async () => {
    const snapshot = { sessionId: A, sessionOwnerId: 'gone' };
    useRoastingStore.setState({ completed: { snapshot } as never });
    await forgetAccountRoasts('gone');
    expect(useRoastingStore.getState().completed).toBeNull();
    expect(files.session.mock.calls).toEqual([[A]]);
    expect(files.bbp.mock.calls).toEqual([[A]]);
});

it('leaves a running roast alone', async () => {
    useRoastingStore.getState().startCharge(undefined, 'gone');
    const { sessionId, phase } = useRoastingStore.getState();
    await forgetAccountRoasts('gone');
    expect(useRoastingStore.getState()).toMatchObject({ sessionId, phase });
    useRoastingStore.getState().reset();
});
