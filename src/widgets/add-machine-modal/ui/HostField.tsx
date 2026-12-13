import type { NetworkHost } from '@entities/machine';
import { inputCls } from '@shared/ui/form-styles';
import { IconButton } from '@shared/ui/IconButton';
import { Spinner } from '@shared/ui/Spinner';
import { Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export const HostField = ({
    id,
    describedBy,
    value,
    onChange,
    hosts,
    placeholder,
    scanning,
    onScan,
    scannedOnce,
}: {
    id?: string;
    describedBy?: string;
    value: string;
    onChange: (v: string) => void;
    hosts: NetworkHost[];
    placeholder?: string;
    scanning: boolean;
    onScan?: () => void;
    scannedOnce: boolean;
}) => {
    const { t } = useTranslation();
    const listId = 'network-host-options';

    return (
        <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
                <input
                    id={id}
                    aria-describedby={describedBy}
                    className={inputCls}
                    type="text"
                    list={listId}
                    placeholder={placeholder ?? ''}
                    value={value}
                    onChange={(e) => onChange(e.target.value)}
                    autoComplete="off"
                />
                {onScan && (
                    <IconButton
                        onClick={onScan}
                        disabled={scanning}
                        aria-label={scanning ? t('addMachine.scanning') : t('addMachine.scanNetwork')}
                        title={scanning ? t('addMachine.scanning') : t('addMachine.scanNetwork')}
                        variant="surface"
                        size="lg"
                        className="h-10 w-10"
                    >
                        {scanning ? <Spinner size={14} /> : <Search size={14} strokeWidth={2} />}
                    </IconButton>
                )}
                <datalist id={listId}>
                    {hosts.map((h) => (
                        <option key={h.host} value={h.host} />
                    ))}
                </datalist>
            </div>
            {scannedOnce && !scanning && hosts.length === 0 && (
                <p className="text-[11px] text-muted m-0 leading-relaxed">{t('addMachine.scanEmpty')}</p>
            )}
        </div>
    );
};
