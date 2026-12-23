import { formatTemp } from '@shared/lib/temperature';
import type { TFunction } from 'i18next';
import type { MachineControlComposition } from '../model/useMachineControlComposition';

type Reheat = MachineControlComposition['reheat'];

/** What is still missing before the reheat can run, or the reheat BT the Charge mode works out. */
export const reheatHint = (reheat: Reheat, unit: 'C' | 'F', t: TFunction) => {
    if (!reheat.valid) return t('machines.reheat.noHeat');
    if (reheat.targetMode !== 'charge') return reheat.targetBt == null ? t('machines.reheat.emptyBt') : null;
    if (reheat.chargeBt == null) return t('machines.reheat.noChargeBt');
    if (reheat.resolvedBt == null) return t('machines.reheat.emptyOffset');
    return t('machines.reheat.resolvedBt', { bt: formatTemp(reheat.resolvedBt, unit) });
};
