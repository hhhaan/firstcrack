import { RoastLog } from '@features/active-roast/ui/RoastLog';
import type { LogEntry } from '@shared/types/roast';
import { ToggleGroup, ToggleGroupItem } from '@shared/ui/ToggleGroup';
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';

export type ReferenceRoastLog = {
    name: string;
    entries: LogEntry[];
    loading: boolean;
    error: boolean;
    machineId?: string | null;
};

export const RoastLogViewer = ({
    reference,
    showReference,
    onSourceChange,
    ...current
}: ComponentProps<typeof RoastLog> & {
    reference?: ReferenceRoastLog;
    showReference: boolean;
    onSourceChange: (reference: boolean) => void;
}) => {
    'use memo';
    const { t } = useTranslation();
    const active = showReference && reference != null;
    return (
        <div>
            {reference && (
                <ToggleGroup
                    value={active ? 'reference' : 'current'}
                    onValueChange={(source) => onSourceChange(source === 'reference')}
                    aria-label={t('activeRoast.log.source')}
                    className="mb-2 flex rounded-md bg-surface p-0.5"
                >
                    {(['current', 'reference'] as const).map((source) => (
                        <ToggleGroupItem
                            key={source}
                            value={source}
                            className="flex-1 rounded px-1 py-1 text-[10px] text-muted data-[state=on]:bg-main-bg data-[state=on]:text-primary"
                        >
                            {t(`activeRoast.log.${source}`)}
                        </ToggleGroupItem>
                    ))}
                </ToggleGroup>
            )}
            {active ? (
                <>
                    <p className="mb-2 break-words text-[11px] text-secondary">{reference.name}</p>
                    {reference.entries.length > 0 ? (
                        <RoastLog
                            variant={current.variant}
                            entries={reference.entries}
                            showHeading={false}
                            machineId={reference.machineId}
                        />
                    ) : (
                        <p role="status" className="py-3 text-[11px] text-muted">
                            {t(
                                reference.loading
                                    ? 'activeRoast.log.referenceLoading'
                                    : reference.error
                                      ? 'activeRoast.log.referenceError'
                                      : 'activeRoast.log.referenceEmpty',
                            )}
                        </p>
                    )}
                    <p className="mt-2 text-[10px] text-muted">{t('activeRoast.log.referenceLiveContinues')}</p>
                </>
            ) : (
                <RoastLog {...current} />
            )}
        </div>
    );
};
