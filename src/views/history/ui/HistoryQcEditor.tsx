import { useActiveWorkspace } from '@entities/organization';
import { useSetChargeWeight, useUpdateRoastSession } from '@entities/roast';
import { MAX_BATCH_WEIGHT_KG } from '@features/active-roast/lib/roastSummarySchema';
import { useRoastSettings } from '@features/active-roast/model/settings';
import { isDecimalDraft } from '@features/machine-control/lib/heater-events';
import { cn } from '@shared/lib/cn';
import { planDoseLimitCode, planMaxDoseGrams, useEffectivePlan } from '@shared/lib/features';
import { fromDisplayTemp, type TemperatureUnit, tempUnitLabel, toDisplayTemp } from '@shared/lib/temperature';
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { formErrorCls } from '@shared/ui/form-styles';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fieldLabelCls, fieldNoteCls, fieldRowCls } from './field-row';
import { useFieldDraft } from './useFieldDraft';

const CHARGE_MAX_GRAMS = MAX_BATCH_WEIGHT_KG * 1000;

const inputCls = (invalid: boolean) =>
    `h-8 w-full min-w-0 rounded-md border bg-main-bg px-2 py-1.5 text-[13px] font-medium tracking-[0.14px] text-primary outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none ${
        invalid ? 'border-danger' : 'border-border-subtle focus-visible:border-secondary'
    }`;

/** Empty → null. Out of range or not a number → undefined (reject). One decimal place. */
const parseDecimal = (raw: string, min: number, max: number): number | null | undefined => {
    const trimmed = raw.trim();
    if (trimmed === '') return null;
    const n = Number(trimmed);
    if (!Number.isFinite(n)) return undefined;
    const rounded = Math.round(n * 10) / 10;
    if (rounded < min || rounded > max) return undefined;
    return rounded;
};

type MeasurementColumn = 'ambient_temp_celsius' | 'ambient_humidity_pct' | 'moisture_pct' | 'density_g_per_l';

const MEASUREMENTS: {
    column: MeasurementColumn;
    labelKey:
        | 'history.expanded.ambientTemp'
        | 'history.expanded.ambientHumidity'
        | 'history.expanded.moisture'
        | 'history.expanded.density';
    testId: string;
    min: number;
    max: number;
    signed?: boolean;
}[] = [
    {
        column: 'ambient_temp_celsius',
        labelKey: 'history.expanded.ambientTemp',
        testId: 'history-ambient-temp',
        min: -40,
        max: 80,
        signed: true,
    },
    {
        column: 'ambient_humidity_pct',
        labelKey: 'history.expanded.ambientHumidity',
        testId: 'history-ambient-humidity',
        min: 0,
        max: 100,
    },
    { column: 'moisture_pct', labelKey: 'history.expanded.moisture', testId: 'history-moisture', min: 0, max: 100 },
    { column: 'density_g_per_l', labelKey: 'history.expanded.density', testId: 'history-density', min: 0.1, max: 2000 },
];

/**
 * Corrects green charge after save. 0 is the same unset value the summary saves.
 * A positive weight rescales session-owned roast deductions. 0 does not: a roast
 * ledger row cannot be 0g, so those rows stay until a positive weight is entered.
 */
export const ChargeWeightEditor = ({ session }: { session: RoastSessionWithRelations }) => {
    const { t } = useTranslation();
    const { workspaceOwnerId, isWorkspaceReady } = useActiveWorkspace();
    const { mutateAsync: setChargeWeight, isPending } = useSetChargeWeight(workspaceOwnerId);
    const { draft, setDraft, dirty, conflict, resetDraft } = useFieldDraft(String(session.weight_grams));
    const [invalid, setInvalid] = useState(false);
    const [overPlan, setOverPlan] = useState(false);
    const [editing, setEditing] = useState(false);
    const plan = useEffectivePlan();
    const planMax = planMaxDoseGrams(plan);
    const min =
        session.output_weight_grams != null && session.output_weight_grams > 0 ? session.output_weight_grams : 0;

    const commit = async () => {
        if (!dirty || conflict) return;
        const trimmed = draft.trim();
        if (trimmed === String(session.weight_grams)) {
            setInvalid(false);
            return;
        }
        const next = /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
        const valid = Number.isInteger(next) && next >= min && next <= CHARGE_MAX_GRAMS;
        if (!valid) {
            setInvalid(true);
            return;
        }
        // Mirrors private.enforce_plan_dose_limit: raising saved history past the plan cap is refused;
        // lowering a roast saved before the cap (or a downgrade) stays allowed.
        if (planMax != null && next > planMax && next > session.weight_grams) {
            setOverPlan(true);
            return;
        }
        setInvalid(false);
        setOverPlan(false);
        if (next === session.weight_grams) {
            resetDraft();
            return;
        }
        if (!isWorkspaceReady || !workspaceOwnerId) return;
        setDraft(String(next));
        try {
            await setChargeWeight({
                sessionId: session.id,
                weightGrams: next,
            });
        } catch {
            setDraft(String(session.weight_grams));
        }
    };

    return (
        <div className={fieldRowCls}>
            <label htmlFor={`history-charge-weight-${session.id}`} className={fieldLabelCls}>
                {t('history.expanded.chargeWeight')}
            </label>
            <input
                id={`history-charge-weight-${session.id}`}
                data-testid="history-charge-weight"
                type="text"
                inputMode="numeric"
                value={editing || draft === '' ? draft : Number(draft).toLocaleString()}
                disabled={isPending}
                aria-label={t('history.expanded.chargeWeight')}
                onChange={(e) => {
                    if (!isDecimalDraft(e.target.value, 0)) {
                        e.target.value = draft;
                        return;
                    }
                    setDraft(e.target.value);
                    setInvalid(false);
                    setOverPlan(false);
                }}
                onFocus={() => setEditing(true)}
                onBlur={() => {
                    setEditing(false);
                    void commit();
                }}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    if (e.key === 'Escape') {
                        resetDraft();
                        setInvalid(false);
                        setOverPlan(false);
                    }
                }}
                className={inputCls(invalid || overPlan)}
            />
            {invalid && (
                <p className={cn(formErrorCls, fieldNoteCls)}>
                    {t('history.expanded.chargeWeightInvalid', { min, max: CHARGE_MAX_GRAMS })}
                </p>
            )}
            {overPlan && (
                <p role="alert" className={cn(formErrorCls, fieldNoteCls)}>
                    {t(`planGate.${planDoseLimitCode(plan)}`)}
                </p>
            )}
            {conflict && (
                <p role="alert" className={cn(formErrorCls, fieldNoteCls)}>
                    {t('history.edit.conflict')}
                </p>
            )}
        </div>
    );
};

const MeasurementField = ({
    session,
    column,
    labelKey,
    testId,
    min: storedMin,
    max: storedMax,
    unit,
    signed = false,
}: {
    session: RoastSessionWithRelations;
    unit?: TemperatureUnit;
    column: MeasurementColumn;
    labelKey: (typeof MEASUREMENTS)[number]['labelKey'];
    testId: string;
    min: number;
    max: number;
    signed?: boolean;
}) => {
    const { t } = useTranslation();
    const { workspaceOwnerId, isWorkspaceReady } = useActiveWorkspace();
    const { mutateAsync: updateSession, isPending } = useUpdateRoastSession(workspaceOwnerId);
    const stored = session[column];
    const show = (value: number) => (unit ? Number(toDisplayTemp(value, unit).toFixed(1)) : value);
    const min = show(storedMin);
    const max = show(storedMax);
    const label = unit ? t(labelKey, { unit: tempUnitLabel(unit) }) : t(labelKey);
    const storedText = stored == null ? '' : String(show(stored));
    const { draft, setDraft, dirty, conflict, resetDraft } = useFieldDraft(storedText);
    const [invalid, setInvalid] = useState(false);

    const commit = async () => {
        if (!dirty || conflict) return;
        const parsed = parseDecimal(draft, min, max);
        if (parsed === undefined) {
            setInvalid(true);
            return;
        }
        setInvalid(false);
        // ambient_temp_celsius is numeric(5,1).
        const next = unit && parsed != null ? Number(fromDisplayTemp(parsed, unit).toFixed(1)) : parsed;
        if (next === (stored ?? null)) {
            resetDraft();
            return;
        }
        if (!isWorkspaceReady || !workspaceOwnerId) return;
        setDraft(next == null ? '' : String(show(next)));
        try {
            await updateSession({ id: session.id, [column]: next });
        } catch {
            setDraft(storedText);
        }
    };

    return (
        <div className={fieldRowCls}>
            <label htmlFor={`${testId}-${session.id}`} className={fieldLabelCls}>
                {label}
            </label>
            <input
                id={`${testId}-${session.id}`}
                data-testid={testId}
                type="number"
                inputMode="decimal"
                min={min}
                max={max}
                step={0.1}
                value={draft}
                disabled={isPending}
                placeholder="—"
                aria-label={label}
                onChange={(e) => {
                    if (!isDecimalDraft(e.target.value, 1, signed)) {
                        e.target.value = draft;
                        return;
                    }
                    setDraft(e.target.value);
                    setInvalid(false);
                }}
                onBlur={() => void commit()}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    if (e.key === 'Escape') {
                        resetDraft();
                        setInvalid(false);
                    }
                }}
                className={inputCls(invalid)}
            />
            {invalid && (
                <p className={cn(formErrorCls, fieldNoteCls)}>{t('history.expanded.qcInvalid', { min, max })}</p>
            )}
            {conflict && (
                <p role="alert" className={cn(formErrorCls, fieldNoteCls)}>
                    {t('history.edit.conflict')}
                </p>
            )}
        </div>
    );
};

/** Room temp, humidity, moisture, and density. No stock side effects. */
export const QcMeasurementEditor = ({ session }: { session: RoastSessionWithRelations }) => {
    const { temperatureUnit } = useRoastSettings();
    return (
        <div className="grid gap-1.5">
            {MEASUREMENTS.map((field) => (
                <MeasurementField
                    key={field.column === 'ambient_temp_celsius' ? temperatureUnit : field.column}
                    unit={field.column === 'ambient_temp_celsius' ? temperatureUnit : undefined}
                    session={session}
                    {...field}
                />
            ))}
        </div>
    );
};
