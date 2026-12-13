import type { NetworkHost, RoasterDef, RoasterFormField, SerialPort } from '@entities/machine';
import { isRoasterFieldVisible, networkScanProtocol } from '@entities/machine';
import { cn } from '@shared/lib/cn';
import { Badge } from '@shared/ui/Badge';
import { LinkButton } from '@shared/ui/LinkButton';
import { openUrl } from '@tauri-apps/plugin-opener';
import { platform } from '@tauri-apps/plugin-os';
import { ChevronDown, Info } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FormField } from './FormField';
import { PhidgetSettingsSection } from './PhidgetSettingsSection';

const PRIMARY_ADDRESS_KEYS = new Set([
    'bt_register',
    'bt_func',
    'bt_unit_id',
    'bt_db',
    'bt_offset',
    'bt_type',
    'et_register',
    'et_func',
    'et_unit_id',
    'et_db',
    'et_offset',
    'et_type',
]);

const PHIDGET22_SETUP: Record<'windows' | 'macos', string> = {
    windows: 'https://www.phidgets.com/docs/OS_-_Windows',
    macos: 'https://www.phidgets.com/docs/OS_-_macOS',
};

const phidgetPlatform = (): 'windows' | 'macos' => {
    try {
        return platform() === 'windows' ? 'windows' : 'macos';
    } catch {
        return 'macos';
    }
};

type Props = {
    /** Top of the left column: roaster model picker or custom fields. */
    roasterPicker: ReactNode;
    modelPicker?: ReactNode;
    hostHint?: string;
    connectionTestControl?: ReactNode;
    selectedDef: RoasterDef | null;
    isCustom: boolean;
    params: Record<string, string>;
    setParam: (key: string, value: string) => void;
    serialPorts: SerialPort[] | null;
    onRefreshPorts?: () => void;
    networkHosts: NetworkHost[];
    scanningNetwork: boolean;
    scannedNetworkOnce: boolean;
    onScanNetwork?: (protocol: string) => void;
    showAddressMap: boolean;
    addressFields: RoasterFormField[];
};

export const DriverSettingsSection = ({
    roasterPicker,
    modelPicker,
    hostHint,
    connectionTestControl,
    selectedDef,
    isCustom,
    params,
    setParam,
    serialPorts,
    onRefreshPorts,
    networkHosts,
    scanningNetwork,
    scannedNetworkOnce,
    onScanNetwork,
    showAddressMap,
    addressFields,
}: Props) => {
    const { t } = useTranslation();
    const os = phidgetPlatform();
    const protocol = selectedDef?.protocol;
    const scanKey = protocol ? networkScanProtocol(protocol) : null;
    const handleScanNetwork = scanKey && onScanNetwork && protocol ? () => onScanNetwork(protocol) : undefined;
    const renderAddressField = (field: RoasterFormField) => (
        <FormField
            key={field.key}
            field={field}
            value={params[field.key] ?? ''}
            onChange={(v) => setParam(field.key, v)}
            serialPorts={serialPorts}
            registryDefault=""
            onRefreshPorts={onRefreshPorts}
        />
    );

    const phidget = selectedDef?.protocol === 'phidget';
    // Phidget+Modbus presets need the same Phidget22 driver for their temperature board.
    const phidgetDriver = phidget || selectedDef?.protocol === 'phidget_modbus';

    return (
        <>
            <div className="min-w-0 space-y-3.5">
                {roasterPicker}

                {/* Driver settings: known model capabilities */}
                {selectedDef && !isCustom && (
                    <div className="flex flex-wrap gap-2">
                        <div className="flex gap-1.5 flex-wrap">
                            <Badge tone="soft" className="px-2.5 font-semibold">
                                {selectedDef.protocol.toUpperCase()}
                            </Badge>
                            {selectedDef.capabilities.map((cap) => (
                                <Badge key={cap} tone="soft" className="px-2.5 font-semibold">
                                    {cap}
                                </Badge>
                            ))}
                        </div>
                        {!modelPicker && selectedDef.models.length > 0 && (
                            <div className="text-xs text-muted w-full">
                                {[...selectedDef.models].sort((a, b) => a.localeCompare(b)).join(' · ')}
                            </div>
                        )}
                    </div>
                )}

                {modelPicker}

                {/* Driver settings: custom protocol capabilities */}
                {selectedDef && isCustom && selectedDef.capabilities.length > 0 && (
                    <div className="flex gap-1.5 flex-wrap">
                        {selectedDef.capabilities.map((cap) => (
                            <Badge key={cap} tone="soft" className="px-2.5 font-semibold">
                                {cap}
                            </Badge>
                        ))}
                    </div>
                )}

                {/* Driver settings: connection form fields */}
                {selectedDef && selectedDef.protocol !== 'phidget' && selectedDef.form_fields.length > 0 && (
                    <section aria-label={t('addMachine.connectionSettings')}>
                        <div
                            className={cn(
                                'grid gap-3',
                                modelPicker && (params.mode === 'tcp' || params.mode === 'udp')
                                    ? 'grid-cols-[minmax(0,1fr)_82px]'
                                    : 'grid-cols-2',
                            )}
                        >
                            {selectedDef.form_fields
                                .filter((f) => isRoasterFieldVisible(f.key, params.mode))
                                .map((field) => (
                                    <FormField
                                        key={field.key}
                                        field={field}
                                        hint={field.key === 'host' ? hostHint : undefined}
                                        value={params[field.key] ?? ''}
                                        onChange={(v) => setParam(field.key, v)}
                                        serialPorts={serialPorts}
                                        registryDefault={
                                            (selectedDef.default_params[field.key] as string | undefined) ?? ''
                                        }
                                        onRefreshPorts={onRefreshPorts}
                                        networkHosts={networkHosts}
                                        scanningNetwork={scanningNetwork}
                                        scannedNetworkOnce={scannedNetworkOnce}
                                        onScanNetwork={handleScanNetwork}
                                    />
                                ))}
                        </div>
                        {connectionTestControl}
                    </section>
                )}
            </div>

            <div className="min-w-0 space-y-3.5">
                {/* Driver settings: phidget notice */}
                {phidgetDriver && (
                    // mt-7 lines this up with the roaster select, like the address map.
                    <div className="mt-7 flex min-h-10 items-center gap-2 rounded-xl bg-surface px-3.5 py-2.5">
                        <Info size={14} className="shrink-0 text-muted" />
                        <span className="text-xs leading-relaxed text-secondary">
                            {t('addMachine.phidgetSetupNotice')}{' '}
                            <LinkButton
                                onClick={() => {
                                    void openUrl(PHIDGET22_SETUP[os]);
                                }}
                                variant="underline"
                                size="sm"
                            >
                                {t('addMachine.phidgetDriverLink')}
                            </LinkButton>
                        </span>
                    </div>
                )}

                {/* Driver settings: address map */}
                {addressFields.length > 0 && (
                    // mt-7 = label row above the roaster select, so this box lines up with that field.
                    <details open className="group mt-7 min-w-0 rounded-xl border border-border bg-main-bg">
                        <summary className="flex h-[38px] cursor-pointer list-none items-center justify-between px-3.5 text-sm font-medium text-primary [&::-webkit-details-marker]:hidden">
                            {t(showAddressMap ? 'addMachine.addressMap' : 'addMachine.supportedAddressMap')}
                            <ChevronDown
                                size={16}
                                strokeWidth={2}
                                className="text-muted transition-transform group-open:rotate-180"
                            />
                        </summary>
                        <div className="grid grid-cols-2 gap-3 px-3.5 pt-1 pb-4">
                            <p className="col-span-2 text-[11px] text-muted leading-relaxed m-0">
                                {t(showAddressMap ? 'addMachine.addressMapHint' : 'addMachine.supportedAddressHint')}
                            </p>
                            {showAddressMap ? (
                                <>
                                    {(['bt', 'et'] as const).map((channel) => (
                                        <fieldset key={channel} className="min-w-0 m-0 p-0 border-0 space-y-3">
                                            <legend className="mb-3 flex items-center gap-2 text-xs font-semibold text-primary">
                                                <span
                                                    aria-hidden
                                                    className={cn(
                                                        'h-1.5 w-1.5 rounded-full',
                                                        channel === 'bt' ? 'bg-sensor-bt' : 'bg-sensor-et',
                                                    )}
                                                />
                                                {channel.toUpperCase()}
                                                <span className="text-[11px] font-normal text-muted">
                                                    {t(
                                                        channel === 'bt'
                                                            ? 'machines.temperature.bean'
                                                            : 'machines.temperature.environment',
                                                    )}
                                                </span>
                                            </legend>
                                            {addressFields
                                                .filter(
                                                    (field) =>
                                                        field.key.startsWith(`${channel}_`) &&
                                                        PRIMARY_ADDRESS_KEYS.has(field.key),
                                                )
                                                .map(renderAddressField)}
                                        </fieldset>
                                    ))}
                                    <details className="col-span-2 border-t border-border-subtle pt-3">
                                        <summary className="cursor-pointer text-xs font-medium text-secondary">
                                            {t('addMachine.advancedSettings')}
                                        </summary>
                                        <div className="grid grid-cols-2 gap-3 mt-3">
                                            {(['bt', 'et'] as const).map((channel) => (
                                                <div key={channel} className="min-w-0 space-y-3">
                                                    {addressFields
                                                        .filter(
                                                            (field) =>
                                                                field.key.startsWith(`${channel}_`) &&
                                                                !PRIMARY_ADDRESS_KEYS.has(field.key),
                                                        )
                                                        .map(renderAddressField)}
                                                </div>
                                            ))}
                                            {addressFields
                                                .filter(
                                                    (field) =>
                                                        !field.key.startsWith('bt_') && !field.key.startsWith('et_'),
                                                )
                                                .map(renderAddressField)}
                                        </div>
                                    </details>
                                </>
                            ) : (
                                addressFields.map(renderAddressField)
                            )}
                        </div>
                    </details>
                )}
            </div>

            {phidget && <PhidgetSettingsSection params={params} setParam={setParam} />}
        </>
    );
};
