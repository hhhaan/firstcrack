import { Chip } from '@shared/ui/Chip';
import { useState } from 'react';

export const ChipGroup = ({
    items,
    renderItem,
    limit = 5,
}: {
    items: readonly string[];
    renderItem: (item: string) => React.ReactNode;
    limit?: number;
}) => {
    const [expanded, setExpanded] = useState(false);
    const visible = !expanded && items.length > limit ? items.slice(0, limit) : items;
    const hiddenCount = items.length - limit;
    return (
        <>
            {visible.map(renderItem)}
            {!expanded && hiddenCount > 0 && <Chip onClick={() => setExpanded(true)}>+{hiddenCount}</Chip>}
        </>
    );
};
