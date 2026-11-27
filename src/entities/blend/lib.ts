import type { Blend } from './api';

/** Archived blends leave lists and pickers. `keep` holds ids a form already saved, so that value still shows. */
export const activeBlends = <T extends Pick<Blend, 'id' | 'archived_at'>>(
    blends: T[],
    keep: readonly (string | null | undefined)[] = [],
): T[] => blends.filter((blend) => blend.archived_at == null || keep.includes(blend.id));

export type BlendRatioComponent = { ratio_pct: number };

export type BlendNamedComponent = BlendRatioComponent & {
    beans: { name: string };
    id?: string;
};

export type BlendSegmentSource = {
    ratioPct: number;
    label: string;
    id?: string;
};

export const blendTotalRatio = (components: BlendRatioComponent[]): number =>
    components.reduce((sum, c) => sum + (Number(c.ratio_pct) || 0), 0);

export const blendSegmentsFromComponents = (components: BlendNamedComponent[]): BlendSegmentSource[] =>
    components.map((c) => ({
        ratioPct: Number(c.ratio_pct),
        label: c.beans.name,
        id: c.id,
    }));
