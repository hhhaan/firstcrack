import { cn } from '@shared/lib/cn';
import { Button } from '@shared/ui/Button';
import { Loader, Wifi, WifiOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { primaryConnectBtnCls } from '../lib/styles';
import type { CommitAction, ConnectionTest, SuccessActions } from '../model/types';

type Props = {
    isEdit: boolean;
    connectionTest: ConnectionTest;
    canCommit: boolean;
    saving: boolean;
    successActions: SuccessActions;
    onTest: () => void;
    onClose: () => void;
    onCommit: (action: CommitAction) => void;
};

export const ConfirmStepFooter = ({
    isEdit,
    connectionTest,
    canCommit,
    saving,
    successActions,
    onTest,
    onClose,
    onCommit,
}: Props) => {
    const { t } = useTranslation();
    const testState = connectionTest.status;
    const testMessage = 'message' in connectionTest ? connectionTest.message : '';

    return (
        <div className="shrink-0 border-t border-border-subtle bg-main-bg">
            {/* Confirm step: connection test status */}
            {testState !== 'idle' && (
                <div
                    className={cn(
                        'px-7 py-2.5 flex items-center gap-2 text-[13px] border-b border-black/4 dark:border-border',
                        testState === 'success' &&
                            'text-green-600 dark:text-green-400 bg-green-50 dark:bg-green-500/10',
                        testState === 'failed' && 'text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-500/10',
                        testState === 'testing' && 'text-secondary',
                    )}
                >
                    {testState === 'testing' && <Loader size={14} className="animate-spin dark:!text-[#a3a3a3]" />}
                    {testState === 'success' && <Wifi size={14} className="dark:!text-green-400" />}
                    {testState === 'failed' && <WifiOff size={14} className="dark:!text-red-400" />}
                    <span>{testState === 'testing' ? t('addMachine.testingConnection') : testMessage}</span>
                    {testState === 'success' && (
                        <span className="text-[11px] text-green-600 dark:!text-green-400 opacity-70 ml-1">(live)</span>
                    )}
                </div>
            )}

            {/* Confirm step: actions */}
            <div className="flex flex-wrap justify-between items-center gap-2.5 px-6 py-4">
                <Button onClick={onTest} disabled={!canCommit || testState === 'testing'} variant="secondary">
                    <Wifi size={14} strokeWidth={2} />
                    {t('addMachine.testConnection')}
                </Button>

                <div className="flex flex-wrap gap-2.5 items-center">
                    <Button onClick={onClose} variant="secondary">
                        {t('common.cancel')}
                    </Button>

                    {testState === 'success' ? (
                        <>
                            <Button
                                onClick={() => onCommit(successActions.secondary.action)}
                                disabled={saving}
                                variant="secondary"
                            >
                                {successActions.secondary.label}
                            </Button>
                            <button
                                type="button"
                                onClick={() => onCommit(successActions.primary.action)}
                                disabled={saving}
                                className={cn(
                                    primaryConnectBtnCls,
                                    saving ? 'opacity-70 cursor-default' : 'cursor-pointer',
                                )}
                            >
                                <Wifi size={14} strokeWidth={2.5} />
                                {saving ? successActions.primary.loading : successActions.primary.label}
                            </button>
                        </>
                    ) : (
                        <Button onClick={() => onCommit(isEdit ? 'save' : 'add')} disabled={!canCommit || saving}>
                            {saving
                                ? isEdit
                                    ? t('addMachine.saving')
                                    : t('addMachine.adding')
                                : isEdit
                                  ? t('addMachine.save')
                                  : t('machines.addMachine')}
                        </Button>
                    )}
                </div>
            </div>
        </div>
    );
};
