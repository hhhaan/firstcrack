import { activeBeans } from '@entities/bean/lib';
import { useBeans } from '@entities/bean/queries';
import { useBlends } from '@entities/blend';
import { activeBlends } from '@entities/blend/lib';
import { useActiveWorkspace } from '@entities/organization';
import {
    profileSourceCandidates,
    type RoastProfileWithSource,
    type RoastSourceCandidate,
    useProfileSourceHistory,
} from '@entities/roast-profile';
import { useRoastingStore } from '@features/active-roast/model/status';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { useNavigationStore } from '@shared/store/navigation';
import { Button } from '@shared/ui/Button';
import { MenuItem } from '@shared/ui/popover/MenuItem';
import { Popover, PopoverContent, PopoverTrigger } from '@shared/ui/popover/Popover';
import { ArrowRight } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

export const ProfileStartButton = ({
    profile,
}: {
    profile: Pick<RoastProfileWithSource, 'id' | 'sources' | 'default_bean_id' | 'default_blend_id'>;
}) => {
    const { t } = useTranslation();
    const { workspaceOwnerId } = useActiveWorkspace();
    const { data: beans = EMPTY_ARRAY, isSuccess: beansReady } = useBeans(workspaceOwnerId);
    const { data: blends = EMPTY_ARRAY, isSuccess: blendsReady } = useBlends(workspaceOwnerId);
    const { data: history = EMPTY_ARRAY, isSuccess: historyReady } = useProfileSourceHistory(
        workspaceOwnerId,
        profile.id,
    );
    const sources = profileSourceCandidates(profile, history, activeBeans(beans), activeBlends(blends));
    const [open, setOpen] = useState(false);
    const start = (source?: RoastSourceCandidate) => {
        useRoastingStore.getState().setPendingProfile(profile.id, source);
        setOpen(false);
        useNavigationStore.getState().showView('roast');
    };

    return (
        <Popover open={open && sources.length > 1} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <Button
                    disabled={!beansReady || !blendsReady || !historyReady}
                    onClick={() => {
                        if (sources.length <= 1) start(sources[0]);
                    }}
                    className="max-w-full"
                >
                    {t('profiles.detail.startWith')}
                    <ArrowRight size={14} strokeWidth={1.5} aria-hidden="true" />
                </Button>
            </PopoverTrigger>
            <PopoverContent aria-label={t('activeRoast.header.profileSources')} className="min-w-64 max-w-sm p-2">
                <p className="px-2.5 py-2 text-xs text-muted">{t('activeRoast.header.profileSources')}</p>
                <div className="max-h-64 overflow-y-auto">
                    {sources.map((source) => (
                        <MenuItem
                            key={source.blendId ? `blend:${source.blendId}` : `bean:${source.beanId}`}
                            onClick={() => start(source)}
                            className="justify-between gap-4"
                        >
                            <span>{source.name}</span>
                            <span className="shrink-0 text-xs text-muted">
                                {t(source.blendId ? 'newProfileModal.blend' : 'newProfileModal.singleOrigin')}
                            </span>
                        </MenuItem>
                    ))}
                </div>
            </PopoverContent>
        </Popover>
    );
};
