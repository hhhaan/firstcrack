import type { Bean } from '@shared/types/database.types';

/** Archived beans leave lists and pickers. `keep` holds ids a form already saved, so that value still shows. */
export const activeBeans = <T extends Pick<Bean, 'id' | 'archived_at'>>(
    beans: T[],
    keep: readonly (string | null | undefined)[] = [],
): T[] => beans.filter((bean) => bean.archived_at == null || keep.includes(bean.id));
