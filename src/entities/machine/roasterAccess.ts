import { byCodeUnit } from '@shared/lib/compare';

/** Factory-scale roasters. Enterprise, tester and event trials share access.
 *  Giesen W45A/W60A and W140A. Bühler RM60/RM120/RM240 share one registry key.
 *  IMF, Petroncini TT, and Neuhaus Neotec are plant lines.
 *  Loring and Probat G/UG stay open: those keys also cover smaller machines.
 */
const ENTERPRISE_ONLY_ROASTER_KEYS = new Set([
    'giesen_w45a_w60a',
    'giesen_w140a_v1',
    'giesen_w140a_v2',
    'buhler_rm60_240',
    'imf_rm',
    'imf_rm_auto',
    'imf_rm_control',
    'imf_rm_legacy',
    'petroncini_asem',
    'petroncini_maestro',
    'petroncini_maestro_i06',
    'petroncini_traditional',
    'neuhaus_neoroast',
    'neuhaus_rfb',
]);
const ENTERPRISE_ACCOUNT_PLANS = new Set(['enterprise', 'tester', 'trial-event']);

/** Starter covers roasters up to 5 kg. Only keys whose every model is over 5 kg are listed;
 *  mixed-size, Custom and Phidget keys stay open, and the server dose limit (5,000 g) covers them.
 *  Mirrored in supabase/migrations/20261209120000_starter_block_giesen_w15a.sql (sync test). */
const STARTER_OVER_5KG_ROASTER_KEYS = new Set([
    'giesen_standard',
    'giesen_w15a',
    'giesen_w6a_pro',
    'giesen_w15e',
    'giesen_w30a',
    'giesen_w30a_pro',
    'buhler_rm20_simatic',
    'buhler_rm20_simatic_legacy',
    'buhler_rm20_playone',
    'probat_gug_s7',
    'probat_gug_control_s7',
    'besca_bsc_manual_v1',
    'besca_bsc_manual_v2',
    'besca_bsc_automatic',
    'coffeetech_ghibli_usb',
    'coffeetech_ghibli_touch',
    'trinitas_t7',
    'loring_smart_roast',
    'loring_smart_roast_auto',
]);

/** Every key a Starter account cannot record from. */
export const STARTER_BLOCKED_ROASTER_KEYS: readonly string[] = [
    ...ENTERPRISE_ONLY_ROASTER_KEYS,
    ...STARTER_OVER_5KG_ROASTER_KEYS,
].sort(byCodeUnit);

export const roasterRequiresEnterprise = (roasterKey: string): boolean => ENTERPRISE_ONLY_ROASTER_KEYS.has(roasterKey);

export type RoasterLock = 'enterprise' | 'starter_capacity';

export const roasterLock = (roasterKey: string, plan: string | null | undefined): RoasterLock | null => {
    if (roasterRequiresEnterprise(roasterKey) && !ENTERPRISE_ACCOUNT_PLANS.has(plan ?? '')) return 'enterprise';
    if (plan === 'starter' && STARTER_OVER_5KG_ROASTER_KEYS.has(roasterKey)) return 'starter_capacity';
    return null;
};

/** The lock of a saved or imported machine. An import that kept its own addresses is locked by its model. */
export const machineLock = (
    machine: { roasterKey: string; planRoasterKey?: string },
    plan: string | null | undefined,
): RoasterLock | null => roasterLock(machine.planRoasterKey ?? machine.roasterKey, plan);

export const canConnectRoaster = (roasterKey: string, plan: string | null | undefined): boolean =>
    roasterLock(roasterKey, plan) === null;

export const roasterLockMessageKey = (lock: RoasterLock | null): string =>
    lock === 'starter_capacity' ? 'machines.starterCapacity' : 'machines.enterpriseOnly';
