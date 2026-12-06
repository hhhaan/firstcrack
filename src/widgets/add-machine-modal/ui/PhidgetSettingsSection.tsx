import {
    invalidPhidgetField,
    isPhidgetRtd,
    isPhidgetSingleInput,
    isPhidgetUsb,
    PHIDGET_BRIDGE_GAINS,
    PHIDGET_BRIDGE_RTDS,
    PHIDGET_MODELS,
    PHIDGET_RTDS,
    PHIDGET_THERMOCOUPLES,
} from '@entities/machine';
import { FormSelect } from '@shared/ui/FormSelect';
import { inputCls, labelCls, numberInputCls } from '@shared/ui/form-styles';
import { Switch } from '@shared/ui/Switch';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

type Role = 'bt' | 'et';
type Props = { params: Record<string, string>; setParam: (key: string, value: string) => void };
type Field = { key: string; label: string; options?: { value: string; label: string }[]; min?: number; max?: number };

const ROLES: Role[] = ['bt', 'et'];
const usesHubAddress = (model: string | undefined) => !isPhidgetUsb(model ?? '');

/** One probe's card. Keeps its own advanced-section open state. */
const PhidgetProbeCard = ({ role, params, setParam }: Props & { role: Role }) => {
    const { t } = useTranslation();
    const id = useId();
    const etEnabled = Boolean(params.channel_et?.trim());
    // ET off keeps its fields on screen, disabled, so the card never collapses and reflows.
    const disabled = role === 'et' && !etEnabled;
    const etDefaultChannel = isPhidgetSingleInput(params.et_device_type) ? '0' : '1';
    // Gain and interval sit in a closed section; open it when a saved value would block saving.
    const [advancedOpen, setAdvancedOpen] = useState(() => {
        const invalid = invalidPhidgetField(params);
        return invalid === `${role.toUpperCase()} Bridge Gain` || invalid === `${role.toUpperCase()} Data Interval`;
    });

    const renderField = (field: Field) => (
        <div key={field.key}>
            <label htmlFor={`${id}-${field.key}`} className={labelCls}>
                {field.label}
            </label>
            {field.options ? (
                <FormSelect
                    id={`${id}-${field.key}`}
                    value={params[field.key] || (disabled && field.key === 'channel_et' ? etDefaultChannel : '')}
                    disabled={disabled}
                    onChange={(event) => setParam(field.key, event.target.value)}
                >
                    {field.options.map((option) => (
                        <option key={option.value} value={option.value}>
                            {option.label}
                        </option>
                    ))}
                </FormSelect>
            ) : (
                <input
                    id={`${id}-${field.key}`}
                    className={numberInputCls}
                    type="number"
                    min={field.min}
                    max={field.max}
                    step={1}
                    value={params[field.key] ?? ''}
                    placeholder={t('addMachine.phidgetAutomatic')}
                    disabled={disabled}
                    onChange={(event) => setParam(field.key, event.target.value)}
                />
            )}
        </div>
    );

    const renderCard = () => {
        const model = params[`${role}_device_type`];
        const rtd = isPhidgetRtd(model);
        const bridge = model === '1046';
        const modelField: Field = {
            key: `${role}_device_type`,
            label: t('addMachine.phidgetModel'),
            options: PHIDGET_MODELS.map((value) => ({
                value,
                label: `${value} (${isPhidgetRtd(value) ? '1× RTD' : value === '1046' ? '4× RTD' : isPhidgetSingleInput(value) ? '1× TC' : '4× TC'})`,
            })),
        };
        const addressFields: Field[] = [
            {
                key: `channel_${role}`,
                label: t('addMachine.phidgetChannel'),
                options: (isPhidgetSingleInput(model) ? ['0'] : ['0', '1', '2', '3']).map((value) => ({
                    value,
                    label: value,
                })),
            },
            { key: `${role}_serial_number`, label: t('addMachine.phidgetSerial'), max: 2147483647, min: 1 },
        ];
        const hubFields: Field[] = usesHubAddress(model)
            ? [{ key: `${role}_hub_port`, label: t('addMachine.phidgetHubPort'), max: 5, min: 0 }]
            : [];
        const probeFields: Field[] = bridge
            ? [
                  {
                      key: `${role}_rtd_type`,
                      label: t('addMachine.phidgetRtd'),
                      options: PHIDGET_BRIDGE_RTDS.map((value) => ({
                          value,
                          label: value.replace('_3850', ' (α 0.00385)'),
                      })),
                  },
                  {
                      key: `${role}_bridge_type`,
                      label: t('addMachine.phidgetBridgeType'),
                      options: [
                          { value: 'divider', label: t('addMachine.phidgetBridgeDivider') },
                          { value: 'wheatstone', label: t('addMachine.phidgetBridgeWheatstone') },
                      ],
                  },
                  ...(params[`${role}_rtd_type`] === 'PT1000_3850' && params[`${role}_bridge_type`] === 'wheatstone'
                      ? [
                            {
                                key: `${role}_bridge_polarity`,
                                label: t('addMachine.phidgetBridgePolarity'),
                                options: [
                                    { value: 'normal', label: t('addMachine.phidgetBridgeNormal') },
                                    { value: 'reversed', label: t('addMachine.phidgetBridgeReversed') },
                                ],
                            },
                        ]
                      : []),
              ]
            : rtd
              ? [
                    {
                        key: `${role}_rtd_type`,
                        label: t('addMachine.phidgetRtd'),
                        options: PHIDGET_RTDS.map((value) => ({
                            value,
                            label: value.replace('_3850', ' (α 0.00385)').replace('_3920', ' (α 0.00392)'),
                        })),
                    },
                    {
                        key: `${role}_rtd_wire_setup`,
                        label: t('addMachine.phidgetWires'),
                        options: ['2', '3', '4'].map((value) => ({ value, label: value })),
                    },
                ]
              : [
                    {
                        key: `${role}_thermocouple_type`,
                        label: t('addMachine.phidgetThermocouple'),
                        options: PHIDGET_THERMOCOUPLES.map((value) => ({ value, label: value })),
                    },
                ];
        const advancedFields: Field[] = [
            {
                key: `${role}_bridge_gain`,
                label: t('addMachine.phidgetBridgeGain'),
                options: PHIDGET_BRIDGE_GAINS.map((value) => ({ value, label: `×${value}` })),
            },
            { key: `${role}_data_interval`, label: t('addMachine.phidgetDataInterval'), min: 1, max: 1000 },
        ];

        return (
            <fieldset
                aria-label={role.toUpperCase()}
                className={`m-0 min-w-0 space-y-3 rounded-xl border border-border bg-surface/40 p-4 ${disabled ? '[&>:not(:first-child)]:pointer-events-none [&>:not(:first-child)]:opacity-50' : ''}`}
            >
                <div className="flex min-h-5 items-center gap-2">
                    <span className="text-sm font-semibold text-primary">{role.toUpperCase()}</span>
                    <span className="text-xs text-muted">
                        {t(role === 'bt' ? 'machines.temperature.bean' : 'machines.temperature.environment')}
                    </span>
                    {role === 'et' && (
                        <Switch
                            className="ml-auto"
                            aria-label={t('addMachine.phidgetEnableEt')}
                            checked={etEnabled}
                            onCheckedChange={(checked) => setParam('channel_et', checked ? etDefaultChannel : '')}
                        />
                    )}
                </div>
                <>
                    {renderField(modelField)}
                    <div className="grid grid-cols-2 items-end gap-3">{addressFields.map(renderField)}</div>
                    {[...hubFields, ...probeFields].map(renderField)}
                    {bridge && (
                        <details
                            open={advancedOpen}
                            onToggle={(event) => setAdvancedOpen(event.currentTarget.open)}
                            className="border-t border-border pt-3"
                        >
                            <summary className="cursor-pointer text-xs font-medium text-secondary">
                                {t('addMachine.phidgetAdvanced')} · {t('addMachine.phidgetBridgeGain')} ×
                                {params[`${role}_bridge_gain`]} · {params[`${role}_data_interval`]} ms
                            </summary>
                            <div className="mt-3 space-y-3">{advancedFields.map(renderField)}</div>
                        </details>
                    )}
                </>
            </fieldset>
        );
    };

    return renderCard();
};

/** Wi-Fi/Ethernet VINT hub or Phidget Network Server. Blank host means USB. */
const PhidgetServerFields = ({ params, setParam }: Props) => {
    const { t } = useTranslation();
    const id = useId();
    return (
        <div className="space-y-2">
            <div className="grid grid-cols-[1fr_8rem] gap-3">
                <div>
                    <label htmlFor={`${id}-host`} className={labelCls}>
                        {t('addMachine.phidgetServerHost')}
                    </label>
                    <input
                        id={`${id}-host`}
                        className={inputCls}
                        type="text"
                        value={params.server_host ?? ''}
                        placeholder="192.168.0.40"
                        autoCapitalize="off"
                        spellCheck={false}
                        onChange={(event) => setParam('server_host', event.target.value)}
                    />
                </div>
                <div>
                    <label htmlFor={`${id}-port`} className={labelCls}>
                        {t('addMachine.phidgetServerPort')}
                    </label>
                    <input
                        id={`${id}-port`}
                        className={numberInputCls}
                        type="number"
                        min={1}
                        max={65535}
                        step={1}
                        value={params.server_port ?? ''}
                        placeholder="5661"
                        disabled={!params.server_host?.trim()}
                        onChange={(event) => setParam('server_port', event.target.value)}
                    />
                </div>
            </div>
            <p className="m-0 text-xs leading-relaxed text-muted">{t('addMachine.phidgetServerHint')}</p>
        </div>
    );
};

/** BT and ET cards side by side across both modal columns, so their tops line up. */
export const PhidgetSettingsSection = ({ params, setParam }: Props) => {
    const { t } = useTranslation();
    const etEnabled = Boolean(params.channel_et?.trim());
    const activeRoles = ROLES.filter((role) => role === 'bt' || etEnabled);
    return (
        <section className="col-span-2 space-y-3.5" aria-label={t('addMachine.connectionSettings')}>
            <PhidgetServerFields params={params} setParam={setParam} />
            {activeRoles.some((role) => usesHubAddress(params[`${role}_device_type`])) && (
                <p className="m-0 text-xs leading-relaxed text-muted">{t('addMachine.phidgetAddressHint')}</p>
            )}
            <div className="grid grid-cols-2 items-start gap-x-14">
                {ROLES.map((role) => (
                    <PhidgetProbeCard key={role} role={role} params={params} setParam={setParam} />
                ))}
            </div>
            {etEnabled && params.bt_device_type === '1046' && params.et_device_type === '1046' && (
                <p className="m-0 text-xs leading-relaxed text-muted">{t('addMachine.phidgetSameInterval')}</p>
            )}
        </section>
    );
};
