import { forgetLoginEmailOf } from '@shared/lib/last-login-email';
import { locationStore } from '@shared/lib/locationStore';
import { forgetFixedOverheads } from '@shared/lib/pricingStore';
import { settingsFlush } from '@shared/lib/settings-store';
import { forgetCatalogVisibility } from '@shared/store/catalog-visibility';
import { useWorkspaceStore } from '@shared/store/workspace';

/** Settings and the remembered address that a deleted account leaves on this device. */
export const forgetAccountOnDevice = async (userId: string, email: string | null | undefined): Promise<void> => {
    forgetLoginEmailOf(email);
    forgetCatalogVisibility(userId);
    useWorkspaceStore.getState().setActiveOwner(null);
    // settings-store reports its own failures.
    await Promise.all([locationStore.forget(userId), forgetFixedOverheads(userId)]);
    // Deletes are debounced. Quitting now would bring the keys back for the next account.
    await settingsFlush();
};
