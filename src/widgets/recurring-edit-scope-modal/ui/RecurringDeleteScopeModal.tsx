import { RecurringScopeModal, type RecurringScopeModalProps } from './RecurringEditScopeModal';

export const RecurringDeleteScopeModal = (props: Omit<RecurringScopeModalProps, 'intent'>) => (
    <RecurringScopeModal intent="delete" {...props} />
);
