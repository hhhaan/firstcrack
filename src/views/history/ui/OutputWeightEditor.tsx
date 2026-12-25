import { useActiveWorkspace } from '@entities/organization';
import { useSetOutputWeight } from '@entities/roast';
import { isDecimalDraft } from '@features/machine-control/lib/heater-events';
import { cn } from '@shared/lib/cn';
import { computeRoastWeights } from '@shared/lib/roastWeight';
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { formErrorCls } from '@shared/ui/form-styles';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fieldLabelCls, fieldNoteCls, fieldRowCls } from './field-row';
import { useFieldDraft } from './useFieldDraft';

interface OutputWeightEditorProps {
    session: RoastSessionWithRelations;
}

/**
 * Post-roast output weight entry — the scale reading happens after cooling/bagging,
 * long after the save modal is gone, so History is where it actually gets typed in.
 * Atomic RPC: session.output_weight_grams + roasted inbound upsert.
 */
export const OutputWeightEditor = ({ session }: OutputWeightEditorProps) => {
    const { t } = useTranslation();
    const { workspaceOwnerId, isWorkspaceReady } = useActiveWorkspace();
    const { mutateAsync: setOutputWeight, isPending } = useSetOutputWeight(workspaceOwnerId);

    const { draft, setDraft, dirty, conflict, resetDraft } = useFieldDraft(
        session.output_weight_grams != null ? String(session.output_weight_grams) : '',
    );
    const [invalid, setInvalid] = useState(false);
    const [editing, setEditing] = useState(false);

    const { lossRate, measured } = computeRoastWeights(
        session.weight_grams,
        session.output_weight_grams,
        session.roast_level,
    );

    const charge = session.weight_grams;
    const hasCharge = charge > 0;

    const commit = async () => {
        if (!dirty || conflict) return;
        const trimmed = draft.trim();
        // Charge 0 is unset, so it is not a ceiling. 1–0g is an empty range.
        if (!hasCharge) {
            const unset = trimmed === '' || Number(trimmed) === 0;
            setInvalid(!unset);
            if (unset) setDraft('');
            return;
        }
        const next = trimmed === '' ? null : Number(trimmed);
        // mirrors the DB check: null, or 0 < g <= green input
        const valid = next === null || (Number.isInteger(next) && next > 0 && next <= charge);
        if (!valid) {
            setInvalid(true);
            return;
        }
        setInvalid(false);
        if (next === (session.output_weight_grams ?? null)) {
            resetDraft();
            return;
        }
        if (!isWorkspaceReady || !workspaceOwnerId) return;
        setDraft(next == null ? '' : String(next));
        try {
            await setOutputWeight({
                sessionId: session.id,
                outputGrams: next,
            });
        } catch {
            setDraft(session.output_weight_grams != null ? String(session.output_weight_grams) : '');
        }
    };

    return (
        <div className={fieldRowCls}>
            <label htmlFor={`history-output-weight-${session.id}`} className={fieldLabelCls}>
                {t('history.expanded.outputWeight')}
            </label>
            <input
                id={`history-output-weight-${session.id}`}
                type="text"
                inputMode="numeric"
                value={editing || draft === '' ? draft : Number(draft).toLocaleString()}
                disabled={isPending}
                placeholder="—"
                aria-label={t('history.expanded.outputWeight')}
                onChange={(e) => {
                    if (!isDecimalDraft(e.target.value, 0)) {
                        e.target.value = draft;
                        return;
                    }
                    setDraft(e.target.value);
                    setInvalid(false);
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
                    }
                }}
                className={`h-8 w-full rounded-md border bg-main-bg px-2 py-1.5 text-[13px] font-medium tracking-[0.14px] text-primary outline-none ${
                    invalid
                        ? 'border-danger'
                        : 'border-border-subtle focus-visible:border-focus focus-visible:ring-3 focus-visible:ring-focus-ring'
                }`}
            />
            {conflict && (
                <p role="alert" className={cn(formErrorCls, fieldNoteCls)}>
                    {t('history.edit.conflict')}
                </p>
            )}
            {hasCharge && (
                <p className={cn(fieldNoteCls, 'm-0 text-xs text-secondary')}>
                    −{lossRate.toFixed(1)}%{!measured && ` (${t('history.expanded.estimated')})`}
                </p>
            )}
            {invalid && (
                <p className={cn(formErrorCls, fieldNoteCls)}>
                    {hasCharge
                        ? t('history.expanded.outputWeightInvalid', { max: charge })
                        : t('history.expanded.outputNeedsCharge')}
                </p>
            )}
        </div>
    );
};
