import type { Bean } from '@shared/types/database.types';
import { ModalFooter } from '@shared/ui/modal-shell/ModalFooter';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ModalScrollBody } from '@shared/ui/modal-shell/ModalScrollBody';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { useTranslation } from 'react-i18next';
import { useBeanForm } from '../model/useBeanForm';
import { useSaveBean } from '../model/useSaveBean';
import { BeanFields } from './BeanFields';

interface AddBeanModalProps {
    userId: string;
    /** null = add a new bean. */
    bean: Bean | null;
    onClose: () => void;
    onAdded: (bean: Bean) => void;
}

/** Add or edit one bean. Mount it only while open. */
export const AddBeanModal = ({ userId, bean, onClose, onAdded }: AddBeanModalProps) => {
    const { t } = useTranslation();
    const form = useBeanForm(bean);
    const { save, saving } = useSaveBean({ userId, bean, onAdded, onClose });

    return (
        <ModalShell
            onClose={onClose}
            labelledBy="add-bean-modal-title"
            contentClassName={modalPanel.formSm}
            data-testid="add-bean-modal"
        >
            <ModalHeader
                compact
                titleId="add-bean-modal-title"
                title={t(bean ? 'addBeanModal.editTitle' : 'beans.addBean')}
                onClose={onClose}
            />
            <form
                noValidate
                data-testid="bean-form"
                onSubmit={form.handleSubmit(save)}
                className="flex min-h-0 flex-1 flex-col overflow-hidden"
            >
                <ModalScrollBody contentClassName="grid gap-4 px-6 pt-4 pb-5">
                    <BeanFields form={form} />
                </ModalScrollBody>
                <ModalFooter
                    note={form.totalText}
                    onCancel={onClose}
                    primaryType="submit"
                    primaryTestId="bean-form-submit"
                    primaryDisabled={saving}
                    primaryLabel={t(bean ? 'common.saveAction' : 'common.addAction')}
                />
            </form>
        </ModalShell>
    );
};
