import { CropsterImportModal } from '@features/import-cropster';
import { modalFooterChrome } from '@shared/ui/form-styles';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { ChevronRight, FileUp } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

export const HistoryImportModal = ({ onClose }: { onClose: () => void }) => {
    const { t } = useTranslation();
    const [sourceSelected, setSourceSelected] = useState(false);

    if (sourceSelected) return <CropsterImportModal onClose={onClose} onBack={() => setSourceSelected(false)} />;

    return (
        <ModalShell onClose={onClose} labelledBy="history-import-title" contentClassName={modalPanel.formSm}>
            <div className="px-7 pt-6 pb-7">
                <ModalHeader
                    title={t('history.import.title')}
                    titleId="history-import-title"
                    onClose={onClose}
                    closeLabel={t('history.cropster.close')}
                />
                <p className="mt-3 mb-5 text-sm leading-6 text-secondary">{t('history.import.description')}</p>
                <button
                    type="button"
                    onClick={() => setSourceSelected(true)}
                    className="flex w-full cursor-pointer items-center gap-4 rounded-xl border border-border bg-surface px-4 py-4 text-left transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-strong-border"
                >
                    <FileUp size={20} aria-hidden="true" className="shrink-0 text-secondary" />
                    <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold text-primary">Cropster</span>
                        <span className="mt-1 block text-xs leading-5 text-muted">{t('history.import.cropster')}</span>
                    </span>
                    <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-muted" />
                </button>
            </div>
            <div className={`${modalFooterChrome} flex justify-end px-7`}>
                <SurfaceButton size="md" onClick={onClose}>
                    {t('history.cropster.close')}
                </SurfaceButton>
            </div>
        </ModalShell>
    );
};
