import { formatTemp } from '@shared/lib/temperature';
import type { TFunction } from 'i18next';
import type { MachineControlComposition } from '../model/useMachineControlComposition';

type Reheat = MachineControlComposition['reheat'];

/** What is still missing before the reheat can run, or the reheat BT the Charge mode works out. */
export const reheatHint = (reheat: Reheat, unit: 'C' | 'F', t: TFunction) =>
    !reheat.valid
        ? t('machines.reheat.noHeat')
        : reheat.targetMode !== 'charge'
          ? reheat.targetBt == null
              ? t('machines.reheat.emptyBt')
              : null
          : reheat.chargeBt == null
            ? t('machines.reheat.noChargeBt')
            : reheat.resolvedBt == null
              ? t('machines.reheat.emptyOffset')
              : t('machines.reheat.resolvedBt', { bt: formatTemp(reheat.resolvedBt, unit) });
