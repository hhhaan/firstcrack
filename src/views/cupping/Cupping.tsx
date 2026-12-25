import { useCuppingEvents } from '@entities/cupping';
import { useActiveWorkspace } from '@entities/organization';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { FEATURE, useFeature } from '@shared/lib/features';
import { Card } from '@shared/ui/Card';
import { PageHeader } from '@shared/ui/PageHeader';
import { PageLayout } from '@shared/ui/PageLayout';
import { PillButton } from '@shared/ui/PillButton';
import { Lock } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CuppingEventDetail } from './ui/CuppingEventDetail';
import { CuppingEventList } from './ui/CuppingEventList';
import { CuppingForms } from './ui/CuppingForms';

type CuppingProps = {
    onUpgrade?: () => void;
};

export const Cupping = ({ onUpgrade }: CuppingProps) => {
    const { t } = useTranslation();
    const canCupping = useFeature(FEATURE.cupping);
    const { workspaceOwnerId: userId } = useActiveWorkspace();

    if (!canCupping) {
        return (
            <PageLayout>
                <PageHeader title={t('cupping.title')} subtitle={t('cupping.locked.subtitle')} />
                <Card padding="xl" className="flex flex-col items-center justify-center gap-4 text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-full bg-surface">
                        <Lock size={22} className="text-muted" />
                    </div>
                    <div>
                        <p className="text-sm font-medium text-primary">{t('cupping.locked.title')}</p>
                        <p className="mt-2 max-w-md text-[13px] leading-relaxed text-muted">
                            {t('cupping.locked.description')}
                        </p>
                    </div>
                    {onUpgrade ? <PillButton onClick={onUpgrade}>{t('cupping.locked.cta')}</PillButton> : null}
                </Card>
            </PageLayout>
        );
    }

    // Keyed by owner: an event opened in one workspace must not stay open (and take
    // writes with the new owner id) after switching workspaces.
    return <CuppingWorkspace key={userId} userId={userId} />;
};

const CuppingWorkspace = ({ userId }: { userId: string }) => {
    const { data: events = EMPTY_ARRAY, isLoading, isError, error, refetch } = useCuppingEvents(userId, true);

    const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
    const [showForms, setShowForms] = useState(false);

    const selected = events.find((e) => e.id === selectedEventId) ?? null;

    if (showForms) {
        return <CuppingForms userId={userId} onBack={() => setShowForms(false)} />;
    }

    if (selectedEventId) {
        return (
            <CuppingEventDetail
                eventId={selectedEventId}
                event={selected}
                userId={userId}
                onBack={() => setSelectedEventId(null)}
                onDeleted={() => setSelectedEventId(null)}
            />
        );
    }

    return (
        <CuppingEventList
            userId={userId}
            events={events}
            isLoading={isLoading}
            isError={isError}
            error={error}
            onRetry={() => void refetch()}
            onSelect={setSelectedEventId}
            onOpenForms={() => setShowForms(true)}
        />
    );
};
