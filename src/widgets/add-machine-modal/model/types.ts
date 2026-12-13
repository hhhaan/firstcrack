import type { Machine, RoasterDef } from '@entities/machine';

export type CommitAction = 'add' | 'addAndConnect' | 'save' | 'saveAndConnect';
export type MachineModalTab = 'supported' | 'custom';
export type ConnectionTest = { status: 'idle' | 'testing' } | { status: 'success' | 'failed'; message: string };

export type AddMachineFormArgs = {
    open: boolean;
    onClose: () => void;
    onAdd: (
        roasterKey: string,
        def: RoasterDef,
        params: Record<string, unknown>,
        meta?: { id?: string; name?: string; brand?: string; loringModel?: string },
    ) => void;
    editing?: Machine | null;
    onEdit?: (
        id: string,
        params: Record<string, unknown>,
        keepConnection?: boolean,
        loringModel?: string,
    ) => Promise<void>;
};

export type SuccessActions = {
    secondary: { action: CommitAction; label: string };
    primary: { action: CommitAction; label: string; loading: string };
};
