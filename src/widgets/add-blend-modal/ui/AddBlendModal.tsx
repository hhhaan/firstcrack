import type { BlendWithComponents } from '@entities/blend';
import { formatKg } from '@shared/lib/format';
import { ModalFooter } from '@shared/ui/modal-shell/ModalFooter';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ModalScrollBody } from '@shared/ui/modal-shell/ModalScrollBody';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { useTranslation } from 'react-i18next';
import { useBlendForm } from '../model/useBlendForm';
import { BlendFields } from './BlendFields';

type Props = {
    editing: BlendWithComponents | null;
    onClose: () => void;
    onSaved: (blendId: string) => void;
};

/** Add or edit one blend. Mount it only while open. */
export const AddBlendModal = ({ editing, onClose, onSaved }: Props) => {
    const { t } = useTranslation();
    const form = useBlendForm({
        editing,
        onSaved: (id) => {
            onSaved(id);
            onClose();
        },
    });

    const roastableNote = () => {
        if (!form.roastable) return null;
        const { maxGrams, inputs } = form.roastable;
        if (maxGrams > 0) return t('beans.blend.modal.roastable', { kg: formatKg(maxGrams) });
        return t('beans.blend.modal.short', { name: inputs.find((input) => input.effectiveGrams <= 0)?.beanName });
    };

    return (
        <ModalShell onClose={onClose} labelledBy="add-blend-modal-title" contentClassName={modalPanel.formSm}>
            <ModalHeader
                compact
                titleId="add-blend-modal-title"
                title={t(editing ? 'beans.blend.modal.titleEdit' : 'beans.blend.addBlend')}
                onClose={onClose}
            />
            <form
                noValidate
                onSubmit={(event) => {
                    event.preventDefault();
                    form.submit();
                }}
                className="flex min-h-0 flex-1 flex-col overflow-hidden"
            >
                <ModalScrollBody contentClassName="grid gap-4 px-6 pt-4 pb-5">
                    <BlendFields form={form} />
                </ModalScrollBody>
                <ModalFooter
                    note={roastableNote()}
                    onCancel={onClose}
                    primaryType="submit"
                    primaryDisabled={form.saving}
                    primaryLabel={t(editing ? 'common.saveAction' : 'common.addAction')}
                />
            </form>
        </ModalShell>
    );
};
