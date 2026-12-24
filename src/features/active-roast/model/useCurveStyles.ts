import { useMemo } from 'react';
import { CSS_CURVE_TOKENS, type ResolvedCurveStyles, resolveCurveStyles } from '../lib/curve-style';
import { useRoastSettings } from './settings';

export const useCurveStyles = (): ResolvedCurveStyles => {
    const { curveStyles, targetCurveTone } = useRoastSettings();
    return useMemo(
        () => resolveCurveStyles(curveStyles, CSS_CURVE_TOKENS, targetCurveTone),
        [curveStyles, targetCurveTone],
    );
};
