import { createDevicePreference } from '@shared/lib/device-preference';
import { useToastStore } from '@shared/store/toast';
import { Button } from '@shared/ui/Button';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { type AppPinTarget, useAppPinTarget, usePinToDock } from '../api/useAppPin';

/** Asked once per device, whatever the answer. */
const answered = createDevicePreference('app.pinAnswered', false, (raw) => raw === true);

const PinArt = ({ target }: { target: AppPinTarget }) => (
    <div aria-hidden="true" className="relative flex h-31 items-center justify-center bg-surface">
        <div
            className={`flex items-center gap-2 bg-main-bg p-2 shadow-(--shadow-ring) ${target === 'dock' ? 'rounded-2xl' : 'w-full justify-center'}`}
        >
            <span className="size-9 rounded-lg bg-border" />
            <span className="size-9 rounded-lg bg-border" />
            <span className="size-9 rounded-lg border border-dashed border-strong-border" />
            <span className="size-9 rounded-lg bg-border" />
            <span className="size-9 rounded-lg bg-border" />
        </div>
        <span className="app-pin-drop absolute flex size-9 items-center justify-center rounded-lg bg-main-bg shadow-(--shadow-ring)">
            <img src="/logo.png" alt="" className="size-7" />
        </span>
    </div>
);

export const AppPinCard = () => {
    const { t } = useTranslation();
    const titleId = useId();
    const done = answered.useValue();
    const { data: target } = useAppPinTarget(!done);
    const pin = usePinToDock();

    if (done || !target) return null;

    const isDock = target === 'dock';
    const close = () => answered.update(true);
    const add = () =>
        pin.mutate(undefined, {
            onSuccess: () => useToastStore.getState().show(t('appPin.added'), 'success'),
            onError: () => useToastStore.getState().show(t('appPin.failed')),
            onSettled: close,
        });

    return (
        <section
            aria-labelledby={titleId}
            className="app-pin-enter fixed right-8 bottom-8 z-50 w-88 overflow-hidden rounded-2xl border border-border bg-main-bg shadow-xl"
        >
            <PinArt target={target} />
            <div className="p-5">
                <h2 id={titleId} className="text-base font-[550] leading-6 text-primary">
                    {t(isDock ? 'appPin.title' : 'appPin.taskbarTitle')}
                </h2>
                <p className="mt-1.5 text-[13px] leading-5 tracking-[0.14px] text-secondary">
                    {t(isDock ? 'appPin.description' : 'appPin.taskbarDescription')}
                </p>
                <div className="mt-4 flex gap-2">
                    {isDock ? (
                        <>
                            <Button size="sm" disabled={pin.isPending} onClick={add}>
                                {t('appPin.add')}
                            </Button>
                            <Button size="sm" variant="outline" disabled={pin.isPending} onClick={close}>
                                {t('appPin.decline')}
                            </Button>
                        </>
                    ) : (
                        <Button size="sm" onClick={close}>
                            {t('appPin.taskbarConfirm')}
                        </Button>
                    )}
                </div>
            </div>
        </section>
    );
};
