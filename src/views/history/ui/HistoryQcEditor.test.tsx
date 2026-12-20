// @vitest-environment jsdom

import { getRoastSettings, updateRoastSettings } from '@features/active-roast/model/settings';
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChargeWeightEditor, QcMeasurementEditor } from './HistoryQcEditor';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { update, setCharge, plan } = vi.hoisted(() => ({
    update: vi.fn(async () => ({ id: 's1' })),
    setCharge: vi.fn(async () => undefined),
    plan: { value: 'pro' },
}));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, vars?: { min: number; max: number }) => (vars ? `${key}:${vars.min}-${vars.max}` : key),
    }),
}));
vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ workspaceOwnerId: 'owner', isWorkspaceReady: true }),
}));
vi.mock('@shared/lib/features', async (original) => ({
    ...(await original<typeof import('@shared/lib/features')>()),
    useEffectivePlan: () => plan.value,
}));
vi.mock('@entities/roast', () => ({
    useUpdateRoastSession: () => ({ mutateAsync: update, isPending: false }),
    useSetChargeWeight: () => ({ mutateAsync: setCharge, isPending: false }),
}));

const session = {
    id: 's1',
    weight_grams: 1000,
    output_weight_grams: null,
    roast_level: null,
    ambient_temp_celsius: 21.5,
    ambient_humidity_pct: null,
    moisture_pct: null,
    density_g_per_l: null,
} as RoastSessionWithRelations;

describe('History QC editors', () => {
    let host: HTMLDivElement;
    let root: Root;

    afterEach(() => {
        act(() => root?.unmount());
        host?.remove();
        update.mockClear();
        setCharge.mockClear();
    });

    const render = async (node: ReturnType<typeof createElement>) => {
        act(() => root?.unmount());
        host?.remove();
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        await act(async () => {
            root.render(node);
        });
    };

    const field = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLInputElement;

    const type = async (input: HTMLInputElement, value: string) => {
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        await act(async () => {
            setValue?.call(input, value);
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
    };

    const blur = async (input: HTMLInputElement, value: string) => {
        await act(async () => {
            input.focus();
        });
        await type(input, value);
        await act(async () => {
            input.blur();
        });
    };

    it('saves a corrected charge and the estimated inbound for that weight', async () => {
        await render(createElement(ChargeWeightEditor, { session }));
        await blur(field('history-charge-weight'), '1200');
        expect(setCharge).toHaveBeenCalledWith({
            sessionId: 's1',
            weightGrams: 1200,
        });
    });

    it('saves 0g, the same unset charge the summary stores', async () => {
        await render(createElement(ChargeWeightEditor, { session }));
        await blur(field('history-charge-weight'), '0');
        expect(setCharge).toHaveBeenCalledWith({
            sessionId: 's1',
            weightGrams: 0,
        });
    });

    it('leaves an existing zero charge untouched', async () => {
        await render(createElement(ChargeWeightEditor, { session: { ...session, weight_grams: 0 } }));
        await blur(field('history-charge-weight'), '0');
        expect(setCharge).not.toHaveBeenCalled();
        expect(host.textContent).not.toContain('history.expanded.chargeWeightInvalid');
    });

    it('rejects a charge below the measured output', async () => {
        await render(createElement(ChargeWeightEditor, { session: { ...session, output_weight_grams: 850 } }));
        await blur(field('history-charge-weight'), '800');
        expect(setCharge).not.toHaveBeenCalled();
        expect(host.textContent).toContain('history.expanded.chargeWeightInvalid:850-500000');
    });

    it('refuses raising a charge past the 45 kg plan cap', async () => {
        await render(createElement(ChargeWeightEditor, { session }));
        await blur(field('history-charge-weight'), '45001');
        expect(setCharge).not.toHaveBeenCalled();
        expect(host.textContent).toContain('planGate.plan_dose_limit');
        await blur(field('history-charge-weight'), '45000');
        expect(setCharge).toHaveBeenCalledWith({ sessionId: 's1', weightGrams: 45000 });
    });

    it('lets a roast saved over the cap be lowered', async () => {
        await render(createElement(ChargeWeightEditor, { session: { ...session, weight_grams: 60000 } }));
        await blur(field('history-charge-weight'), '55000');
        expect(setCharge).toHaveBeenCalledWith({ sessionId: 's1', weightGrams: 55000 });
    });

    it('has no plan cap on Enterprise', async () => {
        plan.value = 'enterprise';
        try {
            await render(createElement(ChargeWeightEditor, { session }));
            await blur(field('history-charge-weight'), '60000');
            expect(setCharge).toHaveBeenCalledWith({ sessionId: 's1', weightGrams: 60000 });
        } finally {
            plan.value = 'pro';
        }
    });

    it('saves moisture and clears humidity', async () => {
        await render(createElement(QcMeasurementEditor, { session: { ...session, ambient_humidity_pct: 55 } }));
        await blur(field('history-moisture'), '11.2');
        expect(update).toHaveBeenCalledWith({ id: 's1', moisture_pct: 11.2 });
        await blur(field('history-ambient-humidity'), '');
        expect(update).toHaveBeenCalledWith({ id: 's1', ambient_humidity_pct: null });
    });

    it('edits room temperature in Fahrenheit and writes Celsius at database precision', async () => {
        const previous = getRoastSettings().temperatureUnit;
        try {
            updateRoastSettings({ temperatureUnit: 'F' });
            await render(createElement(QcMeasurementEditor, { session }));
            const input = field('history-ambient-temp');
            expect(input.value).toBe('70.7');
            expect(input.max).toBe('176');
            await blur(input, '73');
            expect(update).toHaveBeenCalledWith({ id: 's1', ambient_temp_celsius: 22.8 });
        } finally {
            act(() => updateRoastSettings({ temperatureUnit: previous }));
        }
    });

    it('limits decimal precision and permits negatives only for ambient temperature', async () => {
        await render(createElement(ChargeWeightEditor, { session }));
        await type(field('history-charge-weight'), '12.5');
        expect(field('history-charge-weight').value).toBe('1,000');
        await type(field('history-charge-weight'), '-5');
        expect(field('history-charge-weight').value).toBe('1,000');

        await render(createElement(QcMeasurementEditor, { session }));
        await type(field('history-ambient-temp'), '21.55');
        expect(field('history-ambient-temp').value).toBe('21.5');
        await type(field('history-ambient-temp'), '-4.5');
        expect(field('history-ambient-temp').value).toBe('-4.5');
        await type(field('history-ambient-humidity'), '-1');
        expect(field('history-ambient-humidity').value).toBe('');
        await type(field('history-ambient-humidity'), '87.5');
        expect(field('history-ambient-humidity').value).toBe('87.5');
        await type(field('history-ambient-humidity'), '87.55');
        expect(field('history-ambient-humidity').value).toBe('87.5');
        await type(field('history-density'), '1.2');
        expect(field('history-density').value).toBe('1.2');
    });

    it('rejects humidity above 100', async () => {
        await render(createElement(QcMeasurementEditor, { session }));
        await blur(field('history-ambient-humidity'), '101');
        expect(update).not.toHaveBeenCalled();
        expect(host.textContent).toContain('history.expanded.qcInvalid:0-100');
    });
});
