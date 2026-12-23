import { EmptyState } from '@shared/ui/EmptyState';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { Coffee, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';

type BlendListEmptyProps = {
    hasBeans: boolean;
    onAdd: () => void;
    onNeedBeans: () => void;
};

export const BlendListEmpty = ({ hasBeans, onAdd, onNeedBeans }: BlendListEmptyProps) => {
    const { t } = useTranslation();
    return (
        <EmptyState
            framed={false}
            icon={<Coffee size={20} strokeWidth={1.5} />}
            message={
                hasBeans ? (
                    <>
                        {t('beans.blend.empty')}
                        <br />
                        {t('beans.blend.addBlendFirst')}
                    </>
                ) : (
                    t('beans.blend.needBeansFirst')
                )
            }
            action={
                <SurfaceButton
                    onClick={hasBeans ? onAdd : onNeedBeans}
                    icon={<Plus size={14} strokeWidth={2} />}
                    className="px-4 py-2"
                >
                    {t(hasBeans ? 'beans.blend.addBlend' : 'beans.addBean')}
                </SurfaceButton>
            }
        />
    );
};
