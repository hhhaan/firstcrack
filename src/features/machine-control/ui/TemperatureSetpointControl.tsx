import type { ControlCapability } from '@entities/machine';
import { sidecarErrorText } from '@shared/lib/sidecarErrorText';
import { Button } from '@shared/ui/Button';
import { inputSmCls } from '@shared/ui/form-styles';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useTemperatureSetpoint } from '../api/useTemperatureSetpoint';

export const TemperatureSetpointControl = ({
    limit,
    connectionEpoch,
    disabled,
}: {
    limit: NonNullable<ControlCapability['temperature_setpoint']>;
    connectionEpoch: number;
    disabled: boolean;
}) => {
    const { t } = useTranslation();
    const [draft, setDraft] = useState('');
    const mutation = useTemperatureSetpoint();
    const sv = draft.trim() ? Number(draft) : Number.NaN;
    const valid = Number.isFinite(sv) && sv >= limit.min && sv <= limit.max;

    return (
        <form
            className="flex flex-col gap-2"
            onSubmit={(event) => {
                event.preventDefault();
                if (!disabled && !mutation.isPending && valid) mutation.mutate({ sv, connectionEpoch });
            }}
        >
            <label className="flex flex-col gap-1 text-xs text-secondary">
                {limit.label ?? t('machines.temperatureSetpoint.label')} (°C)
                <input
                    type="number"
                    min={limit.min}
                    max={limit.max}
                    step={0.1}
                    required
                    value={draft}
                    disabled={disabled || mutation.isPending}
                    className={inputSmCls}
                    onChange={(event) => {
                        setDraft(event.target.value);
                        mutation.reset();
                    }}
                />
            </label>
            <Button type="submit" size="sm" disabled={disabled || mutation.isPending || !valid}>
                {t('machines.temperatureSetpoint.apply')}
            </Button>
            <p className="m-0 text-xs text-muted">{t('machines.temperatureSetpoint.manual')}</p>
            {mutation.isSuccess && (
                <p role="status" className="m-0 text-xs text-secondary">
                    {t('machines.temperatureSetpoint.sent')}
                </p>
            )}
            {mutation.isError && (
                <p role="alert" className="m-0 text-xs text-danger">
                    {sidecarErrorText(mutation.error, t('machines.control.sendFailed'))}
                </p>
            )}
        </form>
    );
};
