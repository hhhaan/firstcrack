import { useToastStore } from '@shared/store/toast';
import { Button } from '@shared/ui/Button';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppLocation, useMoveToApplications } from '../api/useAppLocation';

/** macOS: offers to move an app run from a disk image or a translocated copy, where updates cannot install. */
export const MoveToApplicationsCard = () => {
    const { t } = useTranslation();
    const titleId = useId();
    const [dismissed, setDismissed] = useState(false);
    const { data } = useAppLocation();
    const move = useMoveToApplications();

    if (dismissed || !data?.needsMove) return null;

    const start = () =>
        move.mutate(undefined, {
            onSuccess: ({ cancelled }) => {
                if (cancelled) useToastStore.getState().show(t('appLocation.cancelled'), 'info');
            },
            onError: () => useToastStore.getState().show(t('appLocation.failed')),
        });

    return (
        <section
            aria-labelledby={titleId}
            className="fixed right-8 bottom-8 z-50 w-88 rounded-2xl border border-border bg-main-bg p-5 shadow-xl"
        >
            <h2 id={titleId} className="text-base font-[550] leading-6 text-primary">
                {t('appLocation.title')}
            </h2>
            <p className="mt-1.5 text-[13px] leading-5 tracking-[0.14px] text-secondary">
                {t('appLocation.description')}
            </p>
            <div className="mt-4 flex gap-2">
                <Button size="sm" disabled={move.isPending} onClick={start}>
                    {t(move.isPending ? 'appLocation.moving' : 'appLocation.move')}
                </Button>
                <Button size="sm" variant="outline" disabled={move.isPending} onClick={() => setDismissed(true)}>
                    {t('appLocation.later')}
                </Button>
            </div>
        </section>
    );
};
