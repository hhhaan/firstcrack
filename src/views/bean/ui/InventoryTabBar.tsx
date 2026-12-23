import { SegmentedControl } from '@shared/ui/SegmentedControl';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

const TABS = ['green', 'blend', 'roasted', 'products'] as const;
export type InventoryTab = (typeof TABS)[number];

interface InventoryTabBarProps {
    active: InventoryTab;
    onChange: (tab: InventoryTab) => void;
    /** Search and the `⋯` menu of the active tab. */
    tools?: ReactNode;
}

export const InventoryTabBar = ({ active, onChange, tools }: InventoryTabBarProps) => {
    const { t } = useTranslation();
    return (
        <div className="mb-1 flex shrink-0 items-center justify-between gap-3 border-b border-border">
            <SegmentedControl
                variant="underline"
                className="-ml-4 border-b-0"
                value={active}
                onValueChange={onChange}
                options={TABS.map((tab) => ({ value: tab, label: t(`inventory.tabs.${tab}`) }))}
            />
            {tools && <div className="flex items-center gap-1">{tools}</div>}
        </div>
    );
};
