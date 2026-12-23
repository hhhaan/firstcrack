import type { Product } from '@entities/product';
import { ModalFooter } from '@shared/ui/modal-shell/ModalFooter';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ModalScrollBody } from '@shared/ui/modal-shell/ModalScrollBody';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { useTranslation } from 'react-i18next';
import { useProductForm } from '../model/useProductForm';
import { ProductFields } from './ProductFields';

type Props = {
    open: boolean;
    onClose: () => void;
    editing?: Product | null;
};

/** Closing unmounts the form; the key remounts it per product, so each open starts from fresh defaults. */
export const AddProductModal = ({ open, onClose, editing = null }: Props) => {
    if (!open) return null;
    return <ProductModalForm key={editing?.id ?? 'new'} onClose={onClose} editing={editing} />;
};

const ProductModalForm = ({ onClose, editing }: { onClose: () => void; editing: Product | null }) => {
    const { t } = useTranslation();
    const form = useProductForm(editing);

    return (
        <ModalShell onClose={onClose} labelledBy="add-product-modal-title" contentClassName={modalPanel.formSm}>
            <ModalHeader
                compact
                titleId="add-product-modal-title"
                title={t(editing ? 'orders.product.editTitle' : 'orders.product.newTitle')}
                onClose={onClose}
            />
            <form
                noValidate
                onSubmit={form.handleSubmit(async (data) => {
                    if (await form.save(data)) onClose();
                })}
                className="flex min-h-0 flex-1 flex-col overflow-hidden"
            >
                <ModalScrollBody contentClassName="grid gap-4 px-6 pt-4 pb-5">
                    <ProductFields form={form} />
                </ModalScrollBody>
                <ModalFooter
                    note={null}
                    onCancel={onClose}
                    primaryType="submit"
                    primaryDisabled={form.saving}
                    primaryLabel={t(editing ? 'common.saveAction' : 'common.addAction')}
                />
            </form>
        </ModalShell>
    );
};
