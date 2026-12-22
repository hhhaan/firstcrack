import { formatTemp } from '@shared/lib/temperature';
import { Button } from '@shared/ui/Button';
import { Switch } from '@shared/ui/Switch';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { reheatHint } from '../lib/reheatHint';
import type { MachineControlComposition } from '../model/useMachineControlComposition';
import { ReheatExplainerDialog } from './ReheatExplainerDialog';

const STATUS_CLASS: Record<string, string> = {
    preheat: 'text-amber-500',
    trough: 'text-amber-500',
    unconfirmed: 'text-amber-500',
    peak: 'text-amber-500',
    fall: 'text-amber-500',
    noBt: 'text-muted',
    applied: 'text-emerald-500',
    targetReached: 'text-amber-500',
    stopped: 'text-muted',
    failed: 'text-red-500',
};

/**
 * Between-batch reheat on the control rail: the switch, what is set, and the wait's status.
 * The values are typed in the dialog the summary opens, next to the picture of when it fires.
 */
export const ReheatControlPanel = ({
    reheat,
    unit,
    disabled,
}: {
    reheat: MachineControlComposition['reheat'];
    unit: 'C' | 'F';
    disabled: boolean;
}) => {
    'use memo';
    const { t } = useTranslation();
    const [dialogOpen, setDialogOpen] = useState(false);
    const summary =
        reheat.valid && reheat.resolvedBt != null
            ? t('machines.reheat.summary', {
                  bt: formatTemp(reheat.resolvedBt, unit),
                  heat: `${reheat.heater}${reheat.bounds.unit}`,
              })
            : (reheatHint(reheat, unit, t) ?? t('machines.reheat.configure'));
    return (
        <div className="flex shrink-0 flex-col gap-2">
            <label
                title={t('machines.reheat.title')}
                className="flex cursor-pointer items-center justify-between gap-2"
            >
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                    {t('machines.reheat.label')}
                </span>
                <Switch
                    aria-label={t('machines.reheat.title')}
                    checked={reheat.enabled}
                    disabled={disabled}
                    onCheckedChange={(checked) => {
                        reheat.setEnabled(checked);
                        // Nothing to run yet: go straight to where the values are typed.
                        if (checked && !reheat.valid) setDialogOpen(true);
                    }}
                />
            </label>
            {reheat.enabled && (
                <>
                    <Button
                        variant="secondary"
                        size="sm"
                        shape="rect"
                        data-testid="reheat-open"
                        onClick={() => setDialogOpen(true)}
                        className="w-full tabular-nums"
                    >
                        {summary}
                    </Button>
                    {reheat.valid && reheat.status && (
                        <span
                            role="status"
                            className={`text-[11px] font-medium ${STATUS_CLASS[reheat.status] ?? 'text-muted'}`}
                        >
                            {t(`machines.reheat.status.${reheat.status}`)}
                        </span>
                    )}
                </>
            )}
            {dialogOpen && (
                <ReheatExplainerDialog
                    reheat={reheat}
                    unit={unit}
                    disabled={disabled}
                    onClose={() => setDialogOpen(false)}
                />
            )}
        </div>
    );
};
