import type { SerialPort } from '@entities/machine';
import { inputCls } from '@shared/ui/form-styles';
import { IconButton } from '@shared/ui/IconButton';
import { RotateCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export const ComportField = ({
    id,
    value,
    onChange,
    ports,
    registryDefault,
    onRefresh,
}: {
    id?: string;
    value: string;
    onChange: (v: string) => void;
    /** null until the first scan returns. */
    ports: SerialPort[] | null;
    registryDefault: string;
    onRefresh?: () => void;
}) => {
    const { t } = useTranslation();
    const listId = 'serial-port-options';
    const detected = ports ?? [];
    const detectedDevices = detected.map((p) => p.device);
    const showRegistryDefault = registryDefault && !detectedDevices.includes(registryDefault);

    return (
        <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
                <input
                    id={id}
                    className={inputCls}
                    type="text"
                    list={listId}
                    placeholder={t('addMachine.selectPort')}
                    value={value}
                    onChange={(e) => onChange(e.target.value)}
                    autoComplete="off"
                />
                {onRefresh && (
                    <IconButton
                        onClick={onRefresh}
                        aria-label={t('addMachine.refreshPorts')}
                        title={t('addMachine.refreshPorts')}
                        variant="surface"
                        size="lg"
                        className="h-10 w-10"
                    >
                        <RotateCw size={14} strokeWidth={2} />
                    </IconButton>
                )}
                <datalist id={listId}>
                    {showRegistryDefault && <option value={registryDefault} />}
                    {detected.map((p) => (
                        <option key={p.device} value={p.device}>
                            {p.description !== p.device ? p.description : undefined}
                        </option>
                    ))}
                </datalist>
            </div>
            {ports?.length === 0 && (
                <p className="text-[11px] text-muted m-0 leading-relaxed">{t('addMachine.noSerialPorts')}</p>
            )}
        </div>
    );
};
