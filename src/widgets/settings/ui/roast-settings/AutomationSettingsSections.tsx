import {
    AUTO_DROP_MIN_BT_C,
    fromDisplayTemp,
    fromDisplayTempDelta,
    ROAST_SETTING_FIELDS,
    toDisplayTemp,
    toDisplayTempDelta,
    updateRoastSettings,
    useBbpStore,
    useRoastSettings,
} from '@features/active-roast';
import { FEATURE, useFeature } from '@shared/lib/features';
import { Switch } from '@shared/ui/Switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@shared/ui/select/Select';
import { useTranslation } from 'react-i18next';
import {
    SettingsCheckRow,
    SettingsOptionRow,
    settingsOptionDescCls,
    settingsOptionLabelCls,
} from '../SettingsOptionRow';
import { SettingsSection } from '../SettingsSection';
import { NumberInput } from './RoastSettingsFields';

// Drop 화력 처리 설정은 숨겨 둔다(기본 hold). 보일 때 주석 해제.
// const pidDropBehaviorOptions: { value: PidDropBehavior; labelKey: string; descKey: string }[] = [
//     {
//         value: 'hold',
//         labelKey: 'settings.tabs.roast.pidDropHold',
//         descKey: 'settings.tabs.roast.pidDropHoldDescription',
//     },
//     {
//         value: 'zero',
//         labelKey: 'settings.tabs.roast.pidDropZero',
//         descKey: 'settings.tabs.roast.pidDropZeroDescription',
//     },
// ];
export const AutomationSettingsSections = () => {
    const { t } = useTranslation();
    const roastSettings = useRoastSettings();
    const canReplay = useFeature(FEATURE.machineReplay);
    const tk = (key: string) => t(`settings.tabs.roast.${key}`);
    const unit = roastSettings.temperatureUnit;
    const tempSuffix = `°${unit}`;
    const dispT = (celsius: number) => Number(toDisplayTemp(celsius, unit).toFixed(6));
    const storeT = (display: number) => fromDisplayTemp(display, unit);
    const autoDropDescription = t('settings.tabs.roast.autoDropDescription', {
        minutes: roastSettings.autoDropStartMin,
        threshold: dispT(AUTO_DROP_MIN_BT_C) + tempSuffix,
    });
    return (
        <>
            <SettingsSection group="automation">
                <SettingsSection.Header title={tk('autoCharge')} description={tk('autoChargeDescription')} />
                <SettingsSection.Body className="grid gap-3">
                    <SettingsCheckRow
                        checked={roastSettings.autoChargeEnabled}
                        label={tk('autoChargeEnabled')}
                        ariaLabel={tk('autoCharge')}
                        onChange={() => updateRoastSettings({ autoChargeEnabled: !roastSettings.autoChargeEnabled })}
                    />
                    <SettingsOptionRow justify="between">
                        <div>
                            <div className={settingsOptionLabelCls}>{tk('autoChargeSensitivity')}</div>
                            <div className={settingsOptionDescCls}>{tk('autoChargeSensitiveDescription')}</div>
                        </div>
                        <Select
                            value={roastSettings.autoChargeMode}
                            disabled={!roastSettings.autoChargeEnabled}
                            onValueChange={(value) =>
                                updateRoastSettings({
                                    autoChargeMode: value === 'sensitive' ? 'sensitive' : 'standard',
                                })
                            }
                        >
                            <SelectTrigger className="w-36" aria-label={tk('autoChargeSensitivity')}>
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="standard">{tk('autoChargeStandard')}</SelectItem>
                                <SelectItem value="sensitive">{tk('autoChargeSensitive')}</SelectItem>
                            </SelectContent>
                        </Select>
                    </SettingsOptionRow>
                </SettingsSection.Body>
            </SettingsSection>

            <SettingsSection group="automation">
                <SettingsSection.Header title={tk('autoDrop')} description={autoDropDescription} />
                <SettingsSection.Body className="grid gap-3">
                    <SettingsCheckRow
                        checked={roastSettings.autoDropEnabled}
                        label={tk('autoDropEnabled')}
                        ariaLabel={tk('autoDrop')}
                        onChange={() => updateRoastSettings({ autoDropEnabled: !roastSettings.autoDropEnabled })}
                    />
                    <SettingsOptionRow justify="between">
                        <div>
                            <div className={settingsOptionLabelCls}>{tk('autoDropStart')}</div>
                            <div className={settingsOptionDescCls}>{tk('autoDropStartDescription')}</div>
                        </div>
                        <NumberInput
                            value={roastSettings.autoDropStartMin}
                            onChange={(v) => updateRoastSettings({ autoDropStartMin: v })}
                            min={ROAST_SETTING_FIELDS.autoDropStartMin.min}
                            max={ROAST_SETTING_FIELDS.autoDropStartMin.max}
                            suffix={tk('autoDropStartUnit')}
                        />
                    </SettingsOptionRow>
                    <SettingsOptionRow justify="between">
                        <div>
                            <div className={settingsOptionLabelCls}>{tk('autoDropSensitivity')}</div>
                            <div className={settingsOptionDescCls}>{tk('autoDropSensitivityDescription')}</div>
                        </div>
                        <Select
                            value={roastSettings.autoDropMode}
                            disabled={!roastSettings.autoDropEnabled}
                            onValueChange={(value) =>
                                updateRoastSettings({
                                    autoDropMode: value === 'sensitive' ? 'sensitive' : 'standard',
                                })
                            }
                        >
                            <SelectTrigger className="w-36" aria-label={tk('autoDropSensitivity')}>
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="standard">{tk('autoChargeStandard')}</SelectItem>
                                <SelectItem value="sensitive">{tk('autoChargeSensitive')}</SelectItem>
                            </SelectContent>
                        </Select>
                    </SettingsOptionRow>
                </SettingsSection.Body>
            </SettingsSection>

            <SettingsSection group="automation">
                <SettingsSection.Header title={tk('dischargeAssist')} description={tk('dischargeAssistDescription')} />
                <SettingsSection.Body className="grid gap-3">
                    <SettingsCheckRow
                        checked={roastSettings.dischargeAssistEnabled}
                        label={tk('dischargeAssistEnabled')}
                        onChange={() =>
                            updateRoastSettings({ dischargeAssistEnabled: !roastSettings.dischargeAssistEnabled })
                        }
                    />
                    <SettingsOptionRow justify="between">
                        <div>
                            <div className={settingsOptionLabelCls}>{tk('dischargeAssistLead')}</div>
                            <div className={settingsOptionDescCls}>{tk('dischargeAssistLeadDescription')}</div>
                        </div>
                        <NumberInput
                            value={toDisplayTempDelta(roastSettings.dischargeAssistLeadC, unit)}
                            onChange={(v) =>
                                updateRoastSettings({ dischargeAssistLeadC: fromDisplayTempDelta(v, unit) })
                            }
                            min={ROAST_SETTING_FIELDS.dischargeAssistLeadC.min}
                            max={toDisplayTempDelta(ROAST_SETTING_FIELDS.dischargeAssistLeadC.max, unit)}
                            step={0.5}
                            commitOnBlur
                            suffix={tempSuffix}
                            disabled={!roastSettings.dischargeAssistEnabled}
                        />
                    </SettingsOptionRow>
                </SettingsSection.Body>
            </SettingsSection>

            <SettingsSection group="automation">
                <SettingsSection.Header title={tk('dischargeClose')} description={tk('dischargeCloseDescription')} />
                <SettingsSection.Body className="grid gap-3">
                    <SettingsCheckRow
                        checked={roastSettings.dischargeCloseEnabled}
                        label={tk('dischargeCloseEnabled')}
                        ariaLabel={tk('dischargeClose')}
                        onChange={() =>
                            updateRoastSettings({ dischargeCloseEnabled: !roastSettings.dischargeCloseEnabled })
                        }
                    />
                    <SettingsOptionRow justify="between">
                        <div>
                            <div className={settingsOptionLabelCls}>{tk('dischargeCloseDelay')}</div>
                            <div className={settingsOptionDescCls}>{tk('dischargeCloseDelayDescription')}</div>
                        </div>
                        <NumberInput
                            value={roastSettings.dischargeAssistCloseSec}
                            onChange={(v) => updateRoastSettings({ dischargeAssistCloseSec: v })}
                            min={ROAST_SETTING_FIELDS.dischargeAssistCloseSec.min}
                            max={ROAST_SETTING_FIELDS.dischargeAssistCloseSec.max}
                            integer
                            suffix={tk('dischargeAssistSecUnit')}
                            disabled={!roastSettings.dischargeCloseEnabled}
                        />
                    </SettingsOptionRow>
                </SettingsSection.Body>
            </SettingsSection>

            <SettingsSection group="automation">
                <SettingsSection.Header title={tk('fillClose')} description={tk('fillCloseDescription')} />
                <SettingsSection.Body className="grid gap-3">
                    <SettingsCheckRow
                        checked={roastSettings.fillCloseEnabled}
                        label={tk('fillCloseEnabled')}
                        ariaLabel={tk('fillClose')}
                        onChange={() => updateRoastSettings({ fillCloseEnabled: !roastSettings.fillCloseEnabled })}
                    />
                    <SettingsOptionRow justify="between">
                        <div>
                            <div className={settingsOptionLabelCls}>{tk('fillCloseDelay')}</div>
                            <div className={settingsOptionDescCls}>{tk('fillCloseDelayDescription')}</div>
                        </div>
                        <NumberInput
                            value={roastSettings.fillCloseSec}
                            onChange={(v) => updateRoastSettings({ fillCloseSec: v })}
                            min={ROAST_SETTING_FIELDS.fillCloseSec.min}
                            max={ROAST_SETTING_FIELDS.fillCloseSec.max}
                            integer
                            suffix={tk('dischargeAssistSecUnit')}
                            disabled={!roastSettings.fillCloseEnabled}
                        />
                    </SettingsOptionRow>
                </SettingsSection.Body>
            </SettingsSection>

            {/* Drop 화력 처리 설정은 숨겨 둔다(기본 hold). 보일 때 주석 해제.
<SettingsSection group="automation">
    <SettingsSection.Header title={tk('pidDropBehavior')} description={tk('pidDropBehaviorDescription')} />
    <SettingsSection.Body className="grid gap-1.5">
        {pidDropBehaviorOptions.map(({ value, labelKey, descKey }) => (
            <SettingsCheckRow
                key={value}
                type="radio"
                name="pidDropBehavior"
                checked={roastSettings.pidDropBehavior === value}
                label={t(labelKey)}
                description={t(descKey)}
                onChange={() => updateRoastSettings({ pidDropBehavior: value })}
            />
        ))}
    </SettingsSection.Body>
</SettingsSection>
*/}

            {canReplay && (
                <SettingsSection group="automation">
                    <SettingsSection.Header title={tk('replay')} description={tk('replayDescription')} />
                    <SettingsSection.Body>
                        <SettingsCheckRow
                            checked={roastSettings.replayOnCharge}
                            label={tk('replayOnCharge')}
                            description={tk('replayOnChargeDescription')}
                            onChange={() => updateRoastSettings({ replayOnCharge: !roastSettings.replayOnCharge })}
                        />
                    </SettingsSection.Body>
                </SettingsSection>
            )}

            <SettingsSection group="bbp">
                <SettingsSection.Header title={tk('bbp')} description={tk('bbpDescription')} />
                <SettingsSection.Body className="grid gap-3">
                    <SettingsCheckRow
                        checked={roastSettings.bbpEnabled}
                        label={tk('bbpEnabled')}
                        onChange={() => {
                            if (roastSettings.bbpEnabled) useBbpStore.getState().abort();
                            updateRoastSettings({ bbpEnabled: !roastSettings.bbpEnabled });
                        }}
                    />
                    <SettingsOptionRow justify="between">
                        <div>
                            <div className={settingsOptionLabelCls}>{tk('bbpWindow')}</div>
                            <div className={settingsOptionDescCls}>{tk('bbpWindowDescription')}</div>
                        </div>
                        <NumberInput
                            value={roastSettings.bbpWindowMin}
                            onChange={(v) => updateRoastSettings({ bbpWindowMin: v })}
                            min={ROAST_SETTING_FIELDS.bbpWindowMin.min}
                            max={ROAST_SETTING_FIELDS.bbpWindowMin.max}
                            integer
                            disabled={!roastSettings.bbpEnabled}
                            suffix={tk('bbpWindowUnit')}
                        />
                    </SettingsOptionRow>
                    {/* 투입 후 BBP 이음은 기본 끔. 다시 넣을 때 주석 해제.
        <SettingsCheckRow
            checked={roastSettings.bbpJoinCharge}
            label={tk('bbpJoinCharge')}
            description={tk('bbpJoinChargeDescription')}
            onChange={() => updateRoastSettings({ bbpJoinCharge: !roastSettings.bbpJoinCharge })}
        />
        */}
                </SettingsSection.Body>
            </SettingsSection>

            <SettingsSection group="automation">
                <SettingsSection.Header
                    title={tk('phaseTemperatures')}
                    description={tk('phaseTemperaturesDescription')}
                />
                <SettingsSection.Body className="grid gap-1.5">
                    <SettingsOptionRow justify="between">
                        <label htmlFor="roast-auto-yellow" className="min-w-0 flex-1 cursor-pointer">
                            <div className={settingsOptionLabelCls}>{tk('yellowPoint')}</div>
                            <div id="roast-auto-yellow-description" className={settingsOptionDescCls}>
                                {tk('yellowPointDescription')}
                            </div>
                        </label>
                        <div className="flex shrink-0 items-center gap-4">
                            <NumberInput
                                value={dispT(roastSettings.yellowTempC)}
                                onChange={(v) => updateRoastSettings({ yellowTempC: storeT(v) })}
                                min={dispT(ROAST_SETTING_FIELDS.yellowTempC.min)}
                                max={dispT(ROAST_SETTING_FIELDS.yellowTempC.max)}
                                commitOnBlur
                                suffix={tempSuffix}
                            />
                            <Switch
                                id="roast-auto-yellow"
                                aria-label={tk('yellowPoint')}
                                aria-describedby="roast-auto-yellow-description"
                                checked={roastSettings.autoYellowEnabled}
                                onCheckedChange={() =>
                                    updateRoastSettings({ autoYellowEnabled: !roastSettings.autoYellowEnabled })
                                }
                            />
                        </div>
                    </SettingsOptionRow>
                </SettingsSection.Body>
            </SettingsSection>
        </>
    );
};
