import { CurveSwatch, useCurveStyles, useRoastSettings } from '@features/active-roast';
import { memo } from 'react';

/** `showTargetCurve`: a reference curve is on screen. Display settings pick the rest. */
export const ChartLegend = memo(function ChartLegend({ showTargetCurve = false }: { showTargetCurve?: boolean }) {
    const curves = useCurveStyles();
    const { showET, showRoRChart: showRoR, showRoRET, showProfileBt } = useRoastSettings();
    const showTarget = showTargetCurve && showProfileBt;
    const items = [
        { style: curves.bt.current, label: 'BT' },
        ...(showET ? [{ style: curves.et.current, label: 'ET' }] : []),
        ...(showRoR ? [{ style: curves.ror.current, label: 'RoR' }] : []),
        ...(showRoRET ? [{ style: curves.etRor.current, label: 'ET RoR' }] : []),
        ...(showTarget ? [{ style: curves.bt.background, label: 'Target' }] : []),
    ];

    return (
        <div className="absolute top-[-18px] right-6 z-10 flex items-center gap-4">
            {items.map(({ style, label }) => (
                <div key={label} className="flex items-center gap-1.5">
                    <CurveSwatch style={style} />
                    <span className="text-[12px] font-medium text-muted tracking-[0.14px]">{label}</span>
                </div>
            ))}
        </div>
    );
});
