import { cn } from '@shared/lib/cn';
import { IconButton, type IconButtonProps } from '@shared/ui/IconButton';
import { X } from 'lucide-react';

type ModalCloseButtonProps = Omit<IconButtonProps, 'type' | 'children' | 'variant' | 'size' | 'tone'> & {
    corner?: boolean;
};

export const ModalCloseButton = ({ corner = true, className, ...props }: ModalCloseButtonProps) => (
    <IconButton size="lg" className={cn(corner && 'absolute top-3 end-3 z-10', className)} {...props}>
        <X size={18} strokeWidth={2.3} />
    </IconButton>
);
