import { Button } from '@shared/ui/Button';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { AlertTriangle } from 'lucide-react';

type BeanDeleteBlockedModalProps = {
    title: string;
    description: string;
    closeLabel: string;
    onClose: () => void;
};

export const BeanDeleteBlockedModal = ({ title, description, closeLabel, onClose }: BeanDeleteBlockedModalProps) => (
    <ModalShell
        onClose={onClose}
        labelledBy="delete-bean-blocked-modal-title"
        overlayClassName="z-[10000]"
        contentClassName={modalPanel.sm}
    >
        <div className="mb-4.5 flex h-11 w-11 items-center justify-center rounded-[14px] bg-(--color-phase-danger-bg) text-(--color-phase-danger)">
            <AlertTriangle size={18} strokeWidth={2} />
        </div>
        <h2
            id="delete-bean-blocked-modal-title"
            className="mb-2.5 font-(--font-mono) text-[28px] leading-[1.05] tracking-[-0.5px] text-primary"
        >
            {title}
        </h2>
        <p role="alert" className="mb-5.5 text-sm leading-[1.6] text-secondary">
            {description}
        </p>
        <Button onClick={onClose} variant="secondary" className="w-full">
            {closeLabel}
        </Button>
    </ModalShell>
);
