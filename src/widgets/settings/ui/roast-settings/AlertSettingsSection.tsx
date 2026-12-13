import {
    ALERT_SOUND_KINDS,
    fromDisplayTemp,
    isAlertSoundKind,
    playAlertSound,
    ROAST_SETTING_FIELDS,
    toDisplayTemp,
    updateRoastSettings,
    useRoastSettings,
} from '@features/active-roast';
import { fromDisplayRoR, rorUnitLabel, toDisplayRoR } from '@shared/lib/temperature';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { Switch } from '@shared/ui/Switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@shared/ui/select/Select';
import { Play } from 'lucide-react';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import {
    SettingsCheckRow,
    SettingsOptionRow,
    settingsOptionDescCls,
    settingsOptionLabelCls,
} from '../SettingsOptionRow';
import { SettingsSection } from '../SettingsSection';
import { NumberInput } from './RoastSettingsFields';

const TimeAlertRow = ({
    enabled,
    disabled,
    minutes,
    label,
    description,
    onEnabled,
    onMinutes,
}: {
    enabled: boolean;
    disabled: boolean;
    minutes: number;
    label: string;
    description: string;
    onEnabled: () => void;
    onMinutes: (v: number) => void;
}) => {
    const id = useId();
    return (
        <SettingsOptionRow justify="between">
            <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
                <div className={settingsOptionLabelCls}>{label}</div>
                <div id={`${id}-description`} className={settingsOptionDescCls}>
                    {description}
                </div>
            </label>
            <div className="flex shrink-0 items-center gap-4">
                <NumberInput
                    value={minutes}
                    onChange={onMinutes}
                    min={ROAST_SETTING_FIELDS.alertAfterChargeMin.min}
                    max={ROAST_SETTING_FIELDS.alertAfterChargeMin.max}
                    suffix="min"
                />
                <Switch
                    id={id}
                    aria-label={label}
                    aria-describedby={`${id}-description`}
                    checked={!disabled && enabled}
                    disabled={disabled}
                    onCheckedChange={() => onEnabled()}
                />
            </div>
        </SettingsOptionRow>
    );
};
export const AlertSettingsSection = () => {
    const { t } = useTranslation();
    const roastSettings = useRoastSettings();
    const tk = (key: string) => t(`settings.tabs.roast.${key}`);
    const unit = roastSettings.temperatureUnit;
    const tempSuffix = `°${unit}`;
    const dispRoR = (v: number) => Number(toDisplayRoR(v, unit).toFixed(6));
    const dispT = (celsius: number) => Number(toDisplayTemp(celsius, unit).toFixed(6));
    const storeT = (display: number) => fromDisplayTemp(display, unit);
    return (
        <SettingsSection group="alerts">
            <SettingsSection.Header title={tk('alerts')} description={tk('alertsDescription')} />
            <SettingsSection.Body>
                <SettingsCheckRow
                    checked={roastSettings.alertsEnabled}
                    label={tk('alertsEnabled')}
                    description={tk('alertsEnabledDescription')}
                    onChange={() => updateRoastSettings({ alertsEnabled: !roastSettings.alertsEnabled })}
                />
                <SettingsCheckRow
                    checked={roastSettings.alertSoundEnabled}
                    label={tk('alertSound')}
                    description={tk('alertSoundDescription')}
                    onChange={() => updateRoastSettings({ alertSoundEnabled: !roastSettings.alertSoundEnabled })}
                />
                <SettingsOptionRow justify="between">
                    <div>
                        <div className={settingsOptionLabelCls}>{tk('alertSoundKind')}</div>
                        <div className={settingsOptionDescCls}>{tk('alertSoundKindDescription')}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                        <Select
                            value={roastSettings.alertSoundKind}
                            onValueChange={(v) => {
                                if (isAlertSoundKind(v)) updateRoastSettings({ alertSoundKind: v });
                            }}
                            disabled={!roastSettings.alertSoundEnabled}
                        >
                            <SelectTrigger className="w-36" aria-label={tk('alertSoundKind')}>
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {ALERT_SOUND_KINDS.map((kind) => (
                                    <SelectItem key={kind} value={kind}>
                                        {tk(`alertSoundKinds.${kind}`)}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <SurfaceButton
                            icon={<Play size={14} strokeWidth={2} />}
                            disabled={!roastSettings.alertSoundEnabled}
                            onClick={() => playAlertSound(roastSettings.alertSoundKind)}
                        >
                            {tk('alertSoundPreview')}
                        </SurfaceButton>
                    </div>
                </SettingsOptionRow>
                <SettingsCheckRow
                    checked={roastSettings.alertSoundEnabled && roastSettings.alertTpEnabled}
                    disabled={!roastSettings.alertSoundEnabled}
                    label={tk('alertTp')}
                    description={tk('alertTpDescription')}
                    onChange={() => updateRoastSettings({ alertTpEnabled: !roastSettings.alertTpEnabled })}
                />
                <SettingsCheckRow
                    checked={roastSettings.alertSoundEnabled && roastSettings.alertChargeTempEnabled}
                    disabled={!roastSettings.alertSoundEnabled}
                    label={tk('alertChargeTemp')}
                    description={t('settings.tabs.roast.alertChargeTempDescription', {
                        delta: dispRoR(5) + tempSuffix,
                    })}
                    onChange={() =>
                        updateRoastSettings({ alertChargeTempEnabled: !roastSettings.alertChargeTempEnabled })
                    }
                />
                <SettingsOptionRow justify="between">
                    <div>
                        <div className={settingsOptionLabelCls}>{tk('alertRorCrash')}</div>
                        <div className={settingsOptionDescCls}>{tk('alertRorCrashDescription')}</div>
                    </div>
                    <NumberInput
                        id="roast-ror-crash"
                        ariaLabel={tk('alertRorCrash')}
                        commitOnBlur
                        value={dispRoR(roastSettings.alertRorCrashCPerMin)}
                        onChange={(v) => updateRoastSettings({ alertRorCrashCPerMin: fromDisplayRoR(v, unit) })}
                        min={dispRoR(ROAST_SETTING_FIELDS.alertRorCrashCPerMin.min)}
                        max={dispRoR(ROAST_SETTING_FIELDS.alertRorCrashCPerMin.max)}
                        suffix={rorUnitLabel(unit)}
                    />
                </SettingsOptionRow>
                <SettingsOptionRow justify="between">
                    <div>
                        <div className={settingsOptionLabelCls}>{tk('alertBtMax')}</div>
                        <div className={settingsOptionDescCls}>{tk('alertBtMaxDescription')}</div>
                    </div>
                    <NumberInput
                        value={dispT(roastSettings.alertBtMaxC)}
                        onChange={(v) => updateRoastSettings({ alertBtMaxC: storeT(v) })}
                        min={dispT(ROAST_SETTING_FIELDS.alertBtMaxC.min)}
                        max={dispT(ROAST_SETTING_FIELDS.alertBtMaxC.max)}
                        commitOnBlur
                        suffix={tempSuffix}
                    />
                </SettingsOptionRow>
                <TimeAlertRow
                    disabled={!roastSettings.alertSoundEnabled}
                    enabled={roastSettings.alertAfterChargeEnabled}
                    minutes={roastSettings.alertAfterChargeMin}
                    label={tk('alertAfterCharge')}
                    description={tk('alertAfterChargeDescription')}
                    onEnabled={() =>
                        updateRoastSettings({
                            alertAfterChargeEnabled: !roastSettings.alertAfterChargeEnabled,
                        })
                    }
                    onMinutes={(v) => updateRoastSettings({ alertAfterChargeMin: v })}
                />
                <TimeAlertRow
                    disabled={!roastSettings.alertSoundEnabled}
                    enabled={roastSettings.alertBeforeFcEnabled}
                    minutes={roastSettings.alertBeforeFcMin}
                    label={tk('alertBeforeFc')}
                    description={tk('alertBeforeFcDescription')}
                    onEnabled={() => updateRoastSettings({ alertBeforeFcEnabled: !roastSettings.alertBeforeFcEnabled })}
                    onMinutes={(v) => updateRoastSettings({ alertBeforeFcMin: v })}
                />
                <TimeAlertRow
                    disabled={!roastSettings.alertSoundEnabled}
                    enabled={roastSettings.alertBeforeDropEnabled}
                    minutes={roastSettings.alertBeforeDropMin}
                    label={tk('alertBeforeDrop')}
                    description={tk('alertBeforeDropDescription')}
                    onEnabled={() =>
                        updateRoastSettings({
                            alertBeforeDropEnabled: !roastSettings.alertBeforeDropEnabled,
                        })
                    }
                    onMinutes={(v) => updateRoastSettings({ alertBeforeDropMin: v })}
                />
                <TimeAlertRow
                    disabled={!roastSettings.alertSoundEnabled}
                    enabled={roastSettings.alertAfterDropEnabled}
                    minutes={roastSettings.alertAfterDropMin}
                    label={tk('alertAfterDrop')}
                    description={tk('alertAfterDropDescription')}
                    onEnabled={() =>
                        updateRoastSettings({ alertAfterDropEnabled: !roastSettings.alertAfterDropEnabled })
                    }
                    onMinutes={(v) => updateRoastSettings({ alertAfterDropMin: v })}
                />
            </SettingsSection.Body>
        </SettingsSection>
    );
};
