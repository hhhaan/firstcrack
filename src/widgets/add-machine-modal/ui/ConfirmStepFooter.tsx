import { cn } from '@shared/lib/cn';
import { Button } from '@shared/ui/Button';
import { Spinner } from '@shared/ui/Spinner';
import { Wifi, WifiOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { primaryConnectBtnCls } from '../lib/styles';
import type { CommitAction, ConnectionTest, SuccessActions } from '../model/types';

type Props = {
    inlineTest?: boolean;
    isEdit: boolean;
    connectionTest: ConnectionTest;
    canCommit: boolean;
    saving: boolean;
    testInFlight?: boolean;
    successActions: SuccessActions;
    onTest: () => void;
    onClose: () => void;
    onCommit: (action: CommitAction) => void;
};

export const ConfirmStepFooter = ({
    inlineTest = false,
    isEdit,
    connectionTest,
    canCommit,
    saving,
    testInFlight = false,
    successActions,
    onTest,
    onClose,
    onCommit,
}: Props) => {
    const { t } = useTranslation();
    const testState = connectionTest.status;
    const testMessage = 'message' in connectionTest ? connectionTest.message : '';

    if (inlineTest) {
        return (
            <div className="shrink-0 flex justify-end items-center gap-2.5 border-t border-border-subtle bg-main-bg px-7 py-4">
                <Button onClick={onClose} variant="secondary" shape="rect">
                    {t('common.cancel')}
                </Button>
                <Button
                    onClick={() =>
                        onCommit(testState === 'success' ? successActions.primary.action : isEdit ? 'save' : 'add')
                    }
                    disabled={!canCommit || saving || testInFlight}
                    shape="rect"
                    className="min-w-32"
                >
                    {saving
                        ? isEdit
                            ? t('addMachine.saving')
                            : t('addMachine.adding')
                        : isEdit
                          ? t('addMachine.save')
                          : t('machines.addMachine')}
                </Button>
            </div>
        );
    }

    return (
        <div className="shrink-0 border-t border-border-subtle bg-main-bg">
            {/* Confirm step: connection test status */}
            {testState !== 'idle' && (
                <div
                    className={cn(
                        'px-7 py-2.5 flex items-center gap-2 text-[13px] border-b border-black/4',
                        testState === 'success' && 'text-success bg-success-bg',
                        testState === 'failed' && 'text-danger bg-danger-bg',
                        testState === 'testing' && 'text-secondary',
                    )}
                >
                    {testState === 'testing' && <Spinner size={14} />}
                    {testState === 'success' && <Wifi size={14} />}
                    {testState === 'failed' && <WifiOff size={14} />}
                    <span>{testState === 'testing' ? t('addMachine.testingConnection') : testMessage}</span>
                    {testState === 'success' && (
                        <span className="text-[11px] text-success opacity-70 ml-1">(live)</span>
                    )}
                </div>
            )}

            {/* Confirm step: actions */}
            <div className="flex flex-wrap justify-between items-center gap-2.5 px-7 py-4">
                <Button
                    onClick={onTest}
                    disabled={!canCommit || testState === 'testing' || testInFlight}
                    variant="secondary"
                    shape="rect"
                >
                    <Wifi size={14} strokeWidth={2} />
                    {t('addMachine.testConnection')}
                </Button>

                <div className="flex flex-wrap gap-2.5 items-center">
                    <Button onClick={onClose} variant="secondary" shape="rect">
                        {t('common.cancel')}
                    </Button>

                    {testState === 'success' ? (
                        <>
                            <Button
                                onClick={() => onCommit(successActions.secondary.action)}
                                disabled={saving}
                                variant="secondary"
                                shape="rect"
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
                        <Button
                            onClick={() => onCommit(isEdit ? 'save' : 'add')}
                            disabled={!canCommit || saving || testInFlight}
                            shape="rect"
                            className="min-w-32"
                        >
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
