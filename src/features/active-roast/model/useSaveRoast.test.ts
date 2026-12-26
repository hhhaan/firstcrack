// @vitest-environment jsdom

import { planBatchApi } from '@entities/plan';
import { invalidateRoastSessionQueries } from '@entities/roast';
import { resolveEffectivePlan, useEffectivePlan } from '@shared/lib/features';
import { inventoryAlertsApi } from '@shared/lib/inventory-alerts';
import { logger } from '@shared/lib/logger';
import { inventoryQueryRoots, orderKeys } from '@shared/lib/query-keys';
import { useAuthStore } from '@shared/store/auth';
import type { PlanBatchHandoff, RoastSession } from '@shared/types/database.types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useBbpStore } from './bbp';
import { createPendingRoastSave } from './pendingRoastSave';
import { useRoastingStore } from './status';
import { refreshCachesAfterRoastSave, type SaveRoastDeps, saveRoastCore, useSaveRoast } from './useSaveRoast';

const hookMocks = vi.hoisted(() => ({
    useEffectivePlan: vi.fn(() => 'pro'),
    saveOp: vi.fn().mockResolvedValue({ id: 'sess-db-1' }),
    flushTsv: vi.fn().mockResolvedValue(undefined),
    writeBbpTsv: vi.fn().mockResolvedValue(undefined),
    useActiveWorkspace: vi.fn(() => ({ workspaceOwnerId: 'B', isWorkspaceReady: true })),
}));

vi.mock('@shared/lib/features', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@shared/lib/features')>();
    return { ...actual, useEffectivePlan: hookMocks.useEffectivePlan };
});

vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => hookMocks.useActiveWorkspace(),
}));

vi.mock('@entities/roast', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@entities/roast')>();
    return {
        ...actual,
        roastSessionApi: {
            ...actual.roastSessionApi,
            find: async () => null,
            saveOp: (...args: unknown[]) => hookMocks.saveOp(...args),
            invalidateRoastSessionQueries: vi.fn().mockResolvedValue(undefined),
        },
        invalidateRoastSessionQueries: vi.fn().mockResolvedValue(undefined),
    };
});

vi.mock('@shared/lib/ensureSession', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@shared/lib/ensureSession')>()),
    ensureSession: async () => true,
}));

vi.mock('@shared/lib/tsv-writer', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@shared/lib/tsv-writer')>()),
    flushTsv: (...args: unknown[]) => hookMocks.flushTsv(...args),
    writeBbpTsv: (...args: unknown[]) => hookMocks.writeBbpTsv(...args),
}));

const baseParams: Parameters<typeof saveRoastCore>[1] = {
    formData: {
        notes: '',
        weightGrams: 5,
        outputWeightKg: 4.2,
        roastLevel: 'city',
        beanId: 'bean-1',
        deductStock: true,
    },
    handoffBeanName: null,
    sessionId: '11111111-1111-4111-8111-111111111111',
    userId: 'user-1',
    elapsed: 600,
    roastStartTime: 1750000000000,
    rawBT: 205.4,
    selectedBeanId: 'bean-1',
    targetProfileId: null,
    planBatchHandoff: null,
    logEntries: [
        { id: '2', time: '5:00', timeSec: 300, event: 'First Crack', temp: '', note: '' },
        { id: '1', time: '0:00', timeSec: 0, event: 'Charge', temp: '', note: '' },
        { id: '3', time: '10:00', timeSec: 600, event: 'Drop', temp: '', note: '' },
    ],
};

const handoff: PlanBatchHandoff = {
    planBatchId: '22222222-2222-4222-8222-222222222222',
    planId: 'plan-1',
    beanId: 'bean-1',
    blendId: null,
    beanName: 'Yirg',
    batchCount: 2,
    completedSessions: 1,
    batchSizeKg: 5,
    profileId: null,
};

function makeDeps(overrides: Partial<SaveRoastDeps> = {}): SaveRoastDeps {
    return {
        plan: 'pro',
        qc: new QueryClient({ defaultOptions: { queries: { retry: false } } }),
        saveOp: vi.fn().mockResolvedValue({ id: 'sess-db-1' }),
        flushCurve: vi.fn().mockResolvedValue(undefined),
        ...overrides,
    };
}

describe('saveRoastCore', () => {
    it.each([true, false])(
        'materializes captured preheat (live persistence: %s) before saving and retries file failures',
        async (recording) => {
            const deps = makeDeps();
            const params = {
                ...baseParams,
                bbpCapture: {
                    sessionId: baseParams.sessionId as string,
                    generation: 'a',
                    startMs: 1000,
                    chargeMs: 26000,
                    recording,
                    points: [10, 20, 25, 30].map((t) => ({ t, bt: 200, et: null, heater: 0, fan: 0, drum: 0 })),
                    events: [{ id: 'a-note', event: 'Note', time: '', timeSec: 24, temp: '', note: 'A' }],
                },
            };
            hookMocks.writeBbpTsv.mockRejectedValueOnce(new Error('disk full'));
            await expect(saveRoastCore(deps, params)).rejects.toThrow('disk full');
            expect(deps.saveOp).not.toHaveBeenCalled();
            await saveRoastCore(deps, params);
            expect(hookMocks.writeBbpTsv).toHaveBeenLastCalledWith(
                baseParams.sessionId,
                expect.stringContaining('# bbp_charge_offset_sec\t25\n'),
            );
            const payload = (deps.saveOp as ReturnType<typeof vi.fn>).mock.calls[0][0].session;
            expect(payload).toMatchObject({
                bbp_seconds: 10,
                events: expect.arrayContaining([expect.objectContaining({ id: 'a-note', time_sec: -1 })]),
            });
        },
    );

    it('persists an independent batch title without changing the inventory/profile links', async () => {
        const deps = makeDeps();
        await saveRoastCore(deps, {
            ...baseParams,
            targetProfileId: 'profile-a',
            batchTitleNumbering: 'none',
            totalBatchPrefix: 'LOT',
            formData: { ...baseParams.formData, batchName: '  Batch C  ' },
        });
        expect(deps.saveOp).toHaveBeenCalledWith(
            expect.objectContaining({
                session: expect.objectContaining({
                    batch_name: 'Batch C',
                    bean_id: 'bean-1',
                    bean_label: null,
                    profile_id: 'profile-a',
                    batch_title_numbering: 'none',
                    batch_title_prefix: 'LOT',
                }),
            }),
        );
    });

    it('stores the green bean name as the title when the form has no title', async () => {
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        qc.setQueryData(['beans', 'user-1'], [{ id: 'bean-1', name: 'Aricha' }]);
        const deps = makeDeps({ qc });
        await saveRoastCore(deps, baseParams);
        const arg = (deps.saveOp as ReturnType<typeof vi.fn>).mock.calls[0][0];
        // Snapshot once — a later bean relink in History must not rename the roast.
        expect(arg.session.batch_name).toBe('Aricha');
        expect(arg.session.bean_id).toBe('bean-1');
        expect(arg.session).not.toHaveProperty('profile_batch_number');
        expect(arg.session).not.toHaveProperty('total_batch_number');
    });

    it('snapshots a free-text bean label as the title', async () => {
        const deps = makeDeps();
        await saveRoastCore(deps, {
            ...baseParams,
            selectedBeanId: null,
            formData: { ...baseParams.formData, beanId: null, beanLabel: 'Sample bag' },
        });
        const arg = (deps.saveOp as ReturnType<typeof vi.fn>).mock.calls[0][0];
        expect(arg.session.batch_name).toBe('Sample bag');
        expect(arg.session.bean_label).toBe('Sample bag');
    });

    beforeEach(() => vi.clearAllMocks());

    it.each(['trial', 'trial-event', 'pro', 'tester', 'pro_plus'])(
        '%s lets the server finish an admitted Charge without a history-count precheck',
        async (plan) => {
            const deps = makeDeps({ plan });
            await saveRoastCore(deps, baseParams);
            expect(deps.saveOp).toHaveBeenCalledTimes(1);
        },
    );

    it('writes roasted_at from the frozen start time, and null when that time is 0', async () => {
        const deps = makeDeps();
        await saveRoastCore(deps, baseParams);
        expect(deps.saveOp).toHaveBeenCalledWith(
            expect.objectContaining({
                session: expect.objectContaining({ roasted_at: new Date(1750000000000).toISOString() }),
            }),
        );
        (deps.saveOp as ReturnType<typeof vi.fn>).mockClear();
        await saveRoastCore(deps, { ...baseParams, roastStartTime: 0 });
        expect(deps.saveOp).toHaveBeenCalledWith(
            expect.objectContaining({
                session: expect.objectContaining({ roasted_at: null }),
            }),
        );
    });

    it('read_only → 즉시 거부', async () => {
        const deps = makeDeps({ plan: 'read_only' });
        await expect(saveRoastCore(deps, baseParams)).rejects.toMatchObject({ code: 'read_only_plan' });
        expect(deps.saveOp).not.toHaveBeenCalled();
    });

    it('로컬 커브 flush 실패 시 메타데이터를 저장하지 않는다', async () => {
        const flushCurve = vi.fn().mockRejectedValue(new Error('TSV initialization failed'));
        const deps = makeDeps({ flushCurve });

        await expect(saveRoastCore(deps, baseParams)).rejects.toThrow('TSV initialization failed');
        expect(flushCurve).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111');
        expect(deps.saveOp).not.toHaveBeenCalled();
    });

    it('empty personal plan on self workspace does not block save', async () => {
        const plan = resolveEffectivePlan({
            personalPlan: '',
            authUserId: 'user-1',
            activeOwnerId: null,
            ownerPlanById: {},
        });
        const deps = makeDeps({ plan });
        const result = await saveRoastCore(deps, baseParams);
        expect(result.savedSession).toEqual({ id: 'sess-db-1' });
        expect(deps.saveOp).toHaveBeenCalledTimes(1);
    });

    it('foreign workspace missing host plan still blocks save', async () => {
        const plan = resolveEffectivePlan({
            personalPlan: 'pro',
            authUserId: 'user-1',
            activeOwnerId: 'owner-1',
            ownerPlanById: { 'owner-1': '' },
        });
        const deps = makeDeps({ plan });
        await expect(saveRoastCore(deps, baseParams)).rejects.toMatchObject({ code: 'read_only_plan' });
        expect(deps.saveOp).not.toHaveBeenCalled();
    });

    it('서버 게이트 RAISE → BatchLimitError로 매핑', async () => {
        const deps = makeDeps({
            saveOp: vi.fn().mockRejectedValue(new Error('trial_expired')),
        });
        await expect(saveRoastCore(deps, baseParams)).rejects.toMatchObject({ code: 'trial_expired' });
    });

    it('saves the normalized batch and stock payload without mutating live progress', async () => {
        const deps = makeDeps();
        const liveBefore = useRoastingStore.getState();
        const result = await saveRoastCore(deps, { ...baseParams, planBatchHandoff: handoff });

        expect(deps.saveOp).toHaveBeenCalledTimes(1);
        const arg = (deps.saveOp as ReturnType<typeof vi.fn>).mock.calls[0][0];
        expect(arg.session.plan_batch_id).toBe('22222222-2222-4222-8222-222222222222');
        expect(arg.session.weight_grams).toBe(5000);
        expect(arg.session.output_weight_grams).toBe(4200);
        expect(arg.deduct).toBe(true);
        expect(arg.deductionGrams).toBe(5000);
        expect(arg.inboundGrams).toBe(4200);
        expect(arg.inboundIsEstimate).toBe(false);
        const times = (arg.session.events as Array<{ time_sec: number }>).map((e) => e.time_sec);
        expect(times).toEqual([...times].sort((a, b) => a - b));

        expect(useRoastingStore.getState()).toBe(liveBefore);
        expect(result.shouldOpenContinue).toBe(true);
    });

    it('uses the submitted owner and manual link as the save authority', async () => {
        const deps = makeDeps();
        await saveRoastCore(deps, {
            ...baseParams,
            userId: 'snapshot-owner',
            formData: { ...baseParams.formData, linkedBatch: handoff },
        });
        expect(deps.saveOp).toHaveBeenCalledWith(
            expect.objectContaining({
                session: expect.objectContaining({ user_id: 'snapshot-owner', plan_batch_id: handoff.planBatchId }),
            }),
        );
    });

    it.each(['', 'rule:2026-09-17', '__optimistic__batch'])(
        'rejects unprepared linked batch ID %s before flushing or saving',
        async (planBatchId) => {
            const deps = makeDeps();
            await expect(
                saveRoastCore(deps, { ...baseParams, planBatchHandoff: { ...handoff, planBatchId } }),
            ).rejects.toMatchObject({ code: '22P02' });
            expect(deps.flushCurve).not.toHaveBeenCalled();
            expect(deps.saveOp).not.toHaveBeenCalled();
        },
    );

    it.each([true, false])(
        'uses the frozen BBP only when it belongs to the submitted session (%s)',
        async (sameSession) => {
            const deps = makeDeps();
            const liveBbp = { sessionId: 'another-live-session', seconds: 999, chargeTemp: 999 };
            useBbpStore.setState({ finalized: liveBbp });
            await saveRoastCore(deps, {
                ...baseParams,
                bbpSummary: {
                    sessionId: sameSession ? '11111111-1111-4111-8111-111111111111' : 'other-session',
                    seconds: 120,
                    chargeTemp: 201.6,
                },
            });
            expect(deps.saveOp).toHaveBeenCalledWith(
                expect.objectContaining({
                    session: expect.objectContaining({
                        bbp_seconds: sameSession ? 120 : null,
                        charge_temp_celsius: sameSession ? 202 : null,
                    }),
                }),
            );
            expect(useBbpStore.getState().finalized).toBe(liveBbp);
        },
    );

    it('prefixes Charge-relative BBP notes onto the saved event log', async () => {
        const deps = makeDeps();
        await saveRoastCore(deps, {
            ...baseParams,
            bbpSummary: {
                sessionId: '11111111-1111-4111-8111-111111111111',
                seconds: 240,
                chargeTemp: 200,
                events: [{ id: 'bbp-note', type: 'Note', time_sec: -180, note: 'soak', gas: '70' }],
            },
        });
        const events = (deps.saveOp as ReturnType<typeof vi.fn>).mock.calls[0][0].session.events;
        expect(events[0]).toMatchObject({ id: 'bbp-note', type: 'Note', time_sec: -180, gas: '70' });
        expect(events.map((event: { type: string }) => event.type)).toEqual(['Note', 'Charge', 'First Crack', 'Drop']);
    });

    it('멱등키: 로컬 sessionId를 session.id로 전달', async () => {
        const deps = makeDeps();
        await saveRoastCore(deps, baseParams);
        const arg = (deps.saveOp as ReturnType<typeof vi.fn>).mock.calls[0][0];
        expect(arg.session.id).toBe('11111111-1111-4111-8111-111111111111');
    });

    it('summary save writes trimmed roast colors; blank stays null', async () => {
        const deps = makeDeps();
        await saveRoastCore(deps, {
            ...baseParams,
            formData: { ...baseParams.formData, colorWhole: ' 58.4, 59.1 ', colorGround: '  ' },
        });
        const arg = (deps.saveOp as ReturnType<typeof vi.fn>).mock.calls[0][0];
        expect(arg.session.color_whole).toBe('58.4, 59.1');
        expect(arg.session.color_ground).toBeNull();
    });

    it('drop_temp: Drop 로그 tempC 우선 (라이브 rawBT 무시) (#173)', async () => {
        const deps = makeDeps();
        await saveRoastCore(deps, {
            ...baseParams,
            rawBT: 160,
            logEntries: [
                { id: '1', time: '0:00', timeSec: 0, event: 'Charge', temp: '', tempC: 180, note: '' },
                { id: '2', time: '10:00', timeSec: 600, event: 'Drop', temp: '', tempC: 205.4, note: '' },
                { id: '3', time: '10:05', timeSec: 605, event: 'End', temp: '', tempC: 204, note: '' },
            ],
        });
        const arg = (deps.saveOp as ReturnType<typeof vi.fn>).mock.calls[0][0];
        expect(arg.session.drop_temp_celsius).toBe(205);
    });

    it('drop_temp: Drop 없으면 End tempC (#173)', async () => {
        const deps = makeDeps();
        await saveRoastCore(deps, {
            ...baseParams,
            rawBT: 160,
            logEntries: [
                { id: '1', time: '0:00', timeSec: 0, event: 'Charge', temp: '', tempC: 180, note: '' },
                { id: '2', time: '10:05', timeSec: 605, event: 'End', temp: '', tempC: 210.2, note: '' },
            ],
        });
        const arg = (deps.saveOp as ReturnType<typeof vi.fn>).mock.calls[0][0];
        expect(arg.session.drop_temp_celsius).toBe(210);
    });

    it('drop_temp: 로그 온도 없으면 rawBT fallback (#173)', async () => {
        const deps = makeDeps();
        await saveRoastCore(deps, {
            ...baseParams,
            rawBT: 199.6,
            logEntries: [{ id: '1', time: '0:00', timeSec: 0, event: 'Charge', temp: '', note: '' }],
        });
        const arg = (deps.saveOp as ReturnType<typeof vi.fn>).mock.calls[0][0];
        expect(arg.session.drop_temp_celsius).toBe(200);
    });

    it.each([null, '', 'legacy-session'])(
        'rejects an unprepared session ID %s instead of generating another session',
        async (sessionId) => {
            const deps = makeDeps();
            await expect(saveRoastCore(deps, { ...baseParams, sessionId })).rejects.toMatchObject({ code: '22P02' });
            expect(deps.saveOp).not.toHaveBeenCalled();
            expect(deps.flushCurve).not.toHaveBeenCalled();
        },
    );

    it('Starter saves the dose in grams with the profile and never writes inventory or production', async () => {
        const deps = makeDeps({ plan: 'starter' });
        const targetProfileId = '11111111-1111-4111-8111-111111111112';
        await saveRoastCore(deps, {
            ...baseParams,
            targetProfileId,
            planBatchHandoff: handoff,
            formData: { ...baseParams.formData, weightGrams: 0.357, outputWeightKg: undefined },
        });
        expect(deps.saveOp).toHaveBeenCalledWith(
            expect.objectContaining({
                session: expect.objectContaining({
                    weight_grams: 357,
                    profile_id: targetProfileId,
                    plan_batch_id: null,
                }),
                deduct: false,
                deductionGrams: 0,
                inboundGrams: 0,
            }),
        );
    });

    it('Starter refuses missing weight before calling the save entry point', async () => {
        const deps = makeDeps({ plan: 'starter' });
        await expect(
            saveRoastCore(deps, {
                ...baseParams,
                formData: { ...baseParams.formData, weightGrams: 0 },
            }),
        ).rejects.toMatchObject({ code: 'starter_weight_required' });
        expect(deps.saveOp).not.toHaveBeenCalled();
    });

    it('Starter refuses a dose over 5 kg before calling the save entry point', async () => {
        const deps = makeDeps({ plan: 'starter' });
        await expect(
            saveRoastCore(deps, {
                ...baseParams,
                formData: { ...baseParams.formData, weightGrams: 5.001 },
            }),
        ).rejects.toMatchObject({ code: 'starter_dose_limit' });
        expect(deps.saveOp).not.toHaveBeenCalled();
    });

    it('deductStock false → deduct 플래그 false', async () => {
        const deps = makeDeps();
        await saveRoastCore(deps, {
            ...baseParams,
            formData: { ...baseParams.formData, deductStock: false },
        });
        const arg = (deps.saveOp as ReturnType<typeof vi.fn>).mock.calls[0][0];
        expect(arg.deduct).toBe(false);
        expect(arg.deductionGrams).toBe(0);
    });

    it('차감 중량 > 0 + 생두 없음 + 라벨 없음 → 거부', async () => {
        const deps = makeDeps();
        await expect(
            saveRoastCore(deps, {
                ...baseParams,
                formData: { ...baseParams.formData, beanId: null, beanLabel: null, weightGrams: 5 },
                selectedBeanId: null,
            }),
        ).rejects.toThrow(/green bean/i);
        expect(deps.saveOp).not.toHaveBeenCalled();
    });

    it('차감 중량 0 + 생두 없음 → 저장 허용, bean_id null', async () => {
        const deps = makeDeps();
        await saveRoastCore(deps, {
            ...baseParams,
            formData: {
                ...baseParams.formData,
                beanId: null,
                weightGrams: 0,
                outputWeightKg: undefined,
                deductStock: false,
            },
            selectedBeanId: null,
        });
        const arg = (deps.saveOp as ReturnType<typeof vi.fn>).mock.calls[0][0];
        expect(arg.session.bean_id).toBeNull();
        expect(arg.session.weight_grams).toBe(0);
        expect(arg.deduct).toBe(false);
    });

    it('free-text bean_label → 저장, stock 미반영', async () => {
        const deps = makeDeps();
        await saveRoastCore(deps, {
            ...baseParams,
            formData: {
                ...baseParams.formData,
                beanId: null,
                beanLabel: '  Sample Lot A  ',
                weightGrams: 0.5,
                outputWeightKg: 0.4,
                deductStock: true,
            },
            selectedBeanId: null,
        });
        const arg = (deps.saveOp as ReturnType<typeof vi.fn>).mock.calls[0][0];
        expect(arg.session.bean_id).toBeNull();
        expect(arg.session.bean_label).toBe('Sample Lot A');
        expect(arg.session.weight_grams).toBe(500);
        expect(arg.deduct).toBe(false);
        expect(arg.deductionGrams).toBe(0);
        expect(arg.inboundGrams).toBe(0);
    });

    it('free-text 입력 시 header selectedBeanId를 덮어쓰지 않음', async () => {
        const deps = makeDeps();
        await saveRoastCore(deps, {
            ...baseParams,
            formData: {
                ...baseParams.formData,
                beanId: null,
                beanLabel: 'Sample Only',
                weightGrams: 0.3,
                deductStock: true,
            },
            selectedBeanId: 'header-bean-id',
        });
        const arg = (deps.saveOp as ReturnType<typeof vi.fn>).mock.calls[0][0];
        expect(arg.session.bean_id).toBeNull();
        expect(arg.session.bean_label).toBe('Sample Only');
        expect(arg.deduct).toBe(false);
        expect(arg.inboundGrams).toBe(0);
    });

    it('연결된 머신 스냅샷을 세션에 저장한다', async () => {
        const deps = makeDeps();
        await saveRoastCore(deps, {
            ...baseParams,
            machineSnapshot: {
                machine_id: 'm1',
                machine_name: 'Shop Giesen',
                machine_roaster_key: 'giesen_w6a',
                machine_brand: 'Giesen',
                machine_protocol: 's7',
            },
        });
        const arg = (deps.saveOp as ReturnType<typeof vi.fn>).mock.calls[0][0];
        expect(arg.session.machine_id).toBe('m1');
        expect(arg.session.machine_name).toBe('Shop Giesen');
        expect(arg.session.machine_roaster_key).toBe('giesen_w6a');
        expect(arg.session.machine_brand).toBe('Giesen');
        expect(arg.session.machine_protocol).toBe('s7');
    });

    it('스냅샷 없으면 머신 필드는 null', async () => {
        const deps = makeDeps();
        await saveRoastCore(deps, baseParams);
        const arg = (deps.saveOp as ReturnType<typeof vi.fn>).mock.calls[0][0];
        expect(arg.session.machine_id).toBeNull();
        expect(arg.session.machine_name).toBeNull();
        expect(arg.session.machine_roaster_key).toBeNull();
        expect(arg.session.machine_brand).toBeNull();
        expect(arg.session.machine_protocol).toBeNull();
    });

    it('inventory bean 있으면 bean_label 무시', async () => {
        const deps = makeDeps();
        await saveRoastCore(deps, {
            ...baseParams,
            formData: {
                ...baseParams.formData,
                beanId: 'bean-1',
                beanLabel: 'should-not-save',
                deductStock: false,
            },
        });
        const arg = (deps.saveOp as ReturnType<typeof vi.fn>).mock.calls[0][0];
        expect(arg.session.bean_id).toBe('bean-1');
        expect(arg.session.bean_label).toBeNull();
    });

    it('does not await history/dashboard refetch (coordinator refreshes once after save)', async () => {
        const deps = makeDeps();
        await saveRoastCore(deps, baseParams);
        expect(invalidateRoastSessionQueries).not.toHaveBeenCalled();
    });
});

describe('refreshCachesAfterRoastSave', () => {
    const computeAlerts = vi.spyOn(inventoryAlertsApi, 'compute');
    beforeEach(() => {
        vi.clearAllMocks();
        computeAlerts.mockResolvedValue(undefined);
    });

    it('recomputes owner alerts without awaiting them, then marks alerts and requirements stale', async () => {
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const invalidate = vi.spyOn(qc, 'invalidateQueries');
        await refreshCachesAfterRoastSave(qc, { id: 'sess', user_id: 'owner', plan_batch_id: null } as RoastSession);
        expect(computeAlerts).toHaveBeenCalledExactlyOnceWith('owner');
        await vi.waitFor(() => {
            expect(invalidate).toHaveBeenCalledWith({ queryKey: inventoryQueryRoots.inventoryAlerts });
            expect(invalidate).toHaveBeenCalledWith({ queryKey: orderKeys.requirements('owner') });
        });
    });

    it('awaits history/dashboard refetch once without repeating schedule progress', async () => {
        const sync = vi.spyOn(planBatchApi, 'syncRoastProgress').mockResolvedValue({} as never);
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await refreshCachesAfterRoastSave(qc, {
            id: 'sess',
            user_id: 'owner',
            plan_batch_id: 'batch-1',
        } as RoastSession);
        expect(sync).not.toHaveBeenCalled();
        expect(invalidateRoastSessionQueries).toHaveBeenCalledExactlyOnceWith(qc, 'owner', { throwOnError: true });
        sync.mockRestore();
    });

    it('propagates final refetch failure without reporting it twice', async () => {
        vi.mocked(invalidateRoastSessionQueries).mockRejectedValueOnce(new Error('refetch down'));
        const capture = vi.spyOn(logger, 'capture').mockImplementation(() => {});
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await expect(
            refreshCachesAfterRoastSave(qc, {
                id: 'sess',
                user_id: 'owner',
                plan_batch_id: 'batch-1',
            } as RoastSession),
        ).rejects.toThrow('refetch down');
        expect(capture).not.toHaveBeenCalled();
        expect(invalidateRoastSessionQueries).toHaveBeenCalledExactlyOnceWith(qc, 'owner', { throwOnError: true });
        capture.mockRestore();
    });

    it('still refreshes history once when the roast is unlinked', async () => {
        const sync = vi.spyOn(planBatchApi, 'syncRoastProgress').mockResolvedValue({} as never);
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await refreshCachesAfterRoastSave(qc, {
            id: 'sess',
            user_id: 'owner',
            plan_batch_id: null,
        } as RoastSession);
        expect(sync).not.toHaveBeenCalled();
        expect(invalidateRoastSessionQueries).toHaveBeenCalledExactlyOnceWith(qc, 'owner', { throwOnError: true });
        sync.mockRestore();
    });
});

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('useSaveRoast workspace owner boundary', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        hookMocks.useEffectivePlan.mockReturnValue('pro');
        hookMocks.saveOp.mockResolvedValue({ id: 'sess-db-1' });
        hookMocks.useActiveWorkspace.mockReturnValue({ workspaceOwnerId: 'B', isWorkspaceReady: true });
        useRoastingStore.setState({ sessionOwnerId: 'A' });
        useAuthStore.setState({ user: { id: 'auth-1' } as never });
    });

    it('keeps the explicit workspace owner when the live session belongs elsewhere', async () => {
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const host = document.createElement('div');
        const root = createRoot(host);
        let api: ReturnType<typeof useSaveRoast> | undefined;
        const Probe = () => {
            api = useSaveRoast(null, vi.fn().mockResolvedValue(undefined));
            return null;
        };
        act(() => root.render(createElement(QueryClientProvider, { client: qc }, createElement(Probe))));

        expect(useEffectivePlan).toHaveBeenCalledWith(undefined, 'B');
        if (!api) throw new Error('Hook did not render');
        const saveApi = api;
        expect(saveApi.resumeSave).toBeTypeOf('function');

        await act(async () => {
            await saveApi.saveRoast({
                formData: {
                    notes: '',
                    weightGrams: 5,
                    outputWeightKg: 4.2,
                    roastLevel: 'city',
                    beanId: 'bean-1',
                    deductStock: false,
                },
                handoffBeanName: null,
                sessionId: '11111111-1111-4111-8111-111111111111',
                userId: 'B',
                elapsed: 600,
                roastStartTime: 1750000000000,
                rawBT: 205.4,
                selectedBeanId: 'bean-1',
                targetProfileId: null,
                planBatchHandoff: null,
                logEntries: [],
            });
        });

        expect(hookMocks.saveOp).toHaveBeenCalledTimes(1);
        expect(hookMocks.saveOp.mock.calls[0][0].session.user_id).toBe('B');
        expect(useRoastingStore.getState().sessionOwnerId).toBe('A');
        await expect(saveApi.saveRoast({ ...baseParams, userId: 'A' })).rejects.toThrow();
        expect(hookMocks.saveOp).toHaveBeenCalledTimes(1);

        // The account changes while the curve file is written.
        await expect(
            act(async () => {
                const saving = saveApi.saveRoast({ ...baseParams, userId: 'B' });
                useAuthStore.setState({ user: { id: 'auth-2' } as never });
                await saving;
            }),
        ).rejects.toThrow();
        expect(hookMocks.saveOp).toHaveBeenCalledTimes(1);
        useAuthStore.setState({ user: { id: 'auth-1' } as never });

        // The account changes while recovery is checking the server.
        await expect(
            act(async () => {
                const resumed = saveApi.resumeSave(
                    createPendingRoastSave({ ...baseParams, userId: 'B', actorId: 'auth-1' }, true),
                );
                useAuthStore.setState({ user: { id: 'auth-2' } as never });
                await resumed;
            }),
        ).rejects.toThrow();
        expect(hookMocks.saveOp).toHaveBeenCalledTimes(1);

        // The same record saves when the account stays.
        await act(async () => {
            await saveApi
                .resumeSave(createPendingRoastSave({ ...baseParams, userId: 'B', actorId: 'auth-1' }, true))
                .catch(() => undefined);
        });
        expect(hookMocks.saveOp).toHaveBeenCalledTimes(2);
        act(() => root.unmount());
    });
});

it('saves an ad-hoc blend with no bean FK or fake schedule and sends inventory work atomically', async () => {
    const deps = makeDeps();
    const result = await saveRoastCore(deps, {
        ...baseParams,
        selectedBeanId: null,
        selectedBlendId: 'blend-1',
        handoffBeanName: 'Modern',
        formData: { ...baseParams.formData, beanId: null, blendId: 'blend-1' },
    });
    expect(deps.saveOp).toHaveBeenCalledWith(
        expect.objectContaining({
            session: expect.objectContaining({
                bean_id: null,
                blend_id: 'blend-1',
                plan_batch_id: null,
                batch_name: 'Modern',
            }),
            deduct: true,
            deductionGrams: 5000,
            inboundGrams: 4200,
        }),
    );
    expect(result.shouldOpenContinue).toBe(false);
});

it('a form single or free-text override clears the frozen blend identity', async () => {
    for (const form of [
        { beanId: 'other', blendId: null },
        { beanId: null, beanLabel: 'Sample', blendId: null },
    ]) {
        const deps = makeDeps();
        await saveRoastCore(deps, {
            ...baseParams,
            selectedBeanId: null,
            selectedBlendId: 'blend-1',
            formData: { ...baseParams.formData, ...form },
        });
        expect(deps.saveOp).toHaveBeenCalledWith(
            expect.objectContaining({ session: expect.objectContaining({ blend_id: null }) }),
        );
    }
});
