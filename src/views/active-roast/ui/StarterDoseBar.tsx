import type { useRoastChargeAdmission } from '@features/active-roast/model/useRoastChargeAdmission';
import { STARTER_MAX_DOSE_GRAMS } from '@shared/lib/features';
import { Button } from '@shared/ui/Button';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

interface StarterDoseBarProps {
    /** Hidden keeps the typed weight for the next batch. */
    show: boolean;
    workspaceOwnerId: string;
    /** The connected machine a Starter plan may roast on, or null. */
    machineId: string | null;
    /** The weight confirmed for this workspace and machine, or null. */
    confirmedWeightGrams: number | null;
    admission: Pick<ReturnType<typeof useRoastChargeAdmission>, 'ready' | 'refusalCode'>;
    /** A weight on confirm, null as soon as the input is edited. */
    onConfirmedChange: (weightGrams: number | null) => void;
}

export const StarterDoseBar = ({
    show,
    workspaceOwnerId,
    machineId,
    confirmedWeightGrams,
    admission,
    onConfirmedChange,
}: StarterDoseBarProps) => {
    const { t } = useTranslation();
    const inputId = useId();
    const [draft, setDraft] = useState({ owner: '', value: '' });
    if (!show) return null;

    const value = draft.owner === workspaceOwnerId ? draft.value : '';
    const weightGrams = Math.round(Number(value) * 1000);
    const overLimit = weightGrams > STARTER_MAX_DOSE_GRAMS;
    const valid = Number.isSafeInteger(weightGrams) && weightGrams > 0 && !overLimit;

    return (
        <div className="flex items-center gap-3 border-y border-border px-3 py-2 text-xs">
            <label htmlFor={inputId} className="font-medium text-primary">
                {t('planGate.starter_dose')}
            </label>
            <input
                id={inputId}
                type="number"
                min="0.001"
                max={STARTER_MAX_DOSE_GRAMS / 1000}
                step="0.001"
                value={value}
                onChange={(event) => {
                    onConfirmedChange(null);
                    setDraft({ owner: workspaceOwnerId, value: event.target.value });
                }}
                className="w-24 rounded border border-border bg-surface px-2 py-1 text-right text-primary"
            />
            <Button
                size="sm"
                variant="outline"
                disabled={!machineId || !valid || confirmedWeightGrams === weightGrams}
                onClick={() => {
                    if (machineId && valid) onConfirmedChange(weightGrams);
                }}
            >
                {t('planGate.starter_confirm_dose')}
            </Button>
            <p aria-live="polite" className="m-0 text-muted">
                {t(
                    !machineId
                        ? 'planGate.starter_connect_machine'
                        : admission.ready
                          ? 'planGate.starter_ready'
                          : confirmedWeightGrams != null
                            ? `planGate.${admission.refusalCode ?? 'charge_preparing'}`
                            : valid
                              ? 'planGate.starter_confirm_before_charge'
                              : overLimit
                                ? 'planGate.starter_dose_limit'
                                : 'planGate.starter_weight_required',
                )}
            </p>
        </div>
    );
};
