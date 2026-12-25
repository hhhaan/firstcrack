import { currencySymbol, formatAmount } from '@shared/lib/format';
import { LinkButton } from '@shared/ui/LinkButton';
import { useTranslation } from 'react-i18next';
import type { useGreenInventory } from '../model/useGreenInventory';

const Dot = () => <span className="mx-2 inline-block h-0.75 w-0.75 rounded-full bg-strong-border align-middle" />;

/** "15종 · 재고 자산 ₩3,120,000 · 단가 없는 4종 제외" under the page title. */
export const GreenSummary = ({ green }: { green: ReturnType<typeof useGreenInventory> }) => {
    const { t, i18n } = useTranslation();
    const { assets, missingCostCount, viewingMissingCost } = green;
    const amount = `${currencySymbol(i18n.language)}${formatAmount(assets.summary.totalAssetValue, i18n.language)}`;

    return (
        <span className="text-[13px] tabular-nums">
            {t('beans.summary.count', { count: green.shownCount })}
            {!green.viewingArchived && !assets.isLoading && (
                <>
                    <Dot />
                    {assets.isError ? t('inventoryAsset.error') : t('beans.summary.asset', { amount })}
                </>
            )}
            {missingCostCount > 0 && (
                <>
                    <Dot />
                    <LinkButton
                        variant="underline"
                        className="font-normal text-muted"
                        aria-pressed={viewingMissingCost}
                        onClick={green.toggleMissingCost}
                    >
                        {t(viewingMissingCost ? 'beans.summary.missingCostOnly' : 'beans.summary.missingCost', {
                            count: missingCostCount,
                        })}
                    </LinkButton>
                </>
            )}
        </span>
    );
};
