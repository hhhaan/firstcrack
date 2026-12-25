import { activeBeans } from '@entities/bean/lib';
import { activeBlends } from '@entities/blend/lib';
import type { TFunction } from 'i18next';
import type { RoastedInventory } from '../model/useRoastedInventory';

/** Beans and blends that roasted stock can be recorded for, valued `bean:<id>` or `blend:<id>`. */
export const stockItems = ({ beans, blends }: Pick<RoastedInventory, 'beans' | 'blends'>) => ({
    beans: activeBeans(beans).map(({ id, name }) => ({ key: `bean:${id}`, name })),
    blends: activeBlends(blends).map(({ id, name }) => ({ key: `blend:${id}`, name })),
});

type Item = { key: string; name: string };

/** `<optgroup>`s for a FormSelect, which reads its children, so this is not a component. */
export const stockItemOptions = (t: TFunction, items: { beans: Item[]; blends: Item[] }) =>
    [
        { label: t('inventory.roasted.singleBadge'), items: items.beans },
        { label: t('inventory.roasted.blendBadge'), items: items.blends },
    ]
        .filter((group) => group.items.length > 0)
        .map((group) => (
            <optgroup key={group.label} label={group.label}>
                {group.items.map((item) => (
                    <option key={item.key} value={item.key}>
                        {item.name}
                    </option>
                ))}
            </optgroup>
        ));
