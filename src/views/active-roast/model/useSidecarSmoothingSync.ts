import { btSmoothingToAlpha, type useRoastSettings } from '@features/active-roast';
import { sidecar } from '@shared/lib/sidecar';
import { useEffect } from 'react';

type Smoothing = Pick<
    ReturnType<typeof useRoastSettings>,
    'rorSpanSec' | 'btSmoothing' | 'etSmoothing' | 'rorSmoothing' | 'etRorSmoothing'
>;

/** Sends the temperature smoothing settings to the sidecar on connect and on change. */
export const useSidecarSmoothingSync = (
    sidecarConnected: boolean,
    { rorSpanSec, btSmoothing, etSmoothing, rorSmoothing, etRorSmoothing }: Smoothing,
) => {
    useEffect(() => {
        if (!sidecarConnected) return;
        sidecar
            .updateSettings({
                ror_window_sec: rorSpanSec,
                bt_display_ema_alpha: btSmoothingToAlpha(btSmoothing),
                et_display_ema_alpha: btSmoothingToAlpha(etSmoothing),
                ror_ema_alpha: btSmoothingToAlpha(rorSmoothing),
                et_ror_ema_alpha: btSmoothingToAlpha(etRorSmoothing),
            })
            .catch(() => {});
    }, [sidecarConnected, rorSpanSec, btSmoothing, etSmoothing, rorSmoothing, etRorSmoothing]);
};
