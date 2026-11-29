import { SegmentedControl } from '@shared/ui/SegmentedControl';
import { useTranslation } from 'react-i18next';

export type InventoryTab = 'green' | 'roasted' | 'products';

interface InventoryTabBarProps {
    active: InventoryTab;
    onChange: (tab: InventoryTab) => void;
}

export const InventoryTabBar = ({ active, onChange }: InventoryTabBarProps) => {
    const { t } = useTranslation();

    const tabs: { id: InventoryTab; label: string }[] = [
        { id: 'green', label: t('inventory.tabs.green') },
        { id: 'roasted', label: t('inventory.tabs.roasted') },
        { id: 'products', label: t('inventory.tabs.products') },
    ];

    return (
        <SegmentedControl
            variant="underline"
            className="mb-6"
            value={active}
            onValueChange={onChange}
            options={tabs.map(({ id, label }) => ({ value: id, label }))}
        />
    );
};
