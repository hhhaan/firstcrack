import type { ReactNode, Ref } from 'react';

type ModalScrollBodyProps = {
    ref?: Ref<HTMLDivElement>;
    children: ReactNode;
    className?: string;
    /**
     * Classes for the inner content node (padding lives here).
     * Do not put padding on the viewport — bottom padding collapses at scroll end.
     */
    contentClassName?: string;
};

export function ModalScrollBody({
    ref,
    children,
    className = '',
    contentClassName = 'px-7 py-7',
}: ModalScrollBodyProps) {
    return (
        <div ref={ref} className={`overflow-y-auto min-h-0 flex-1 ${className}`.trim()}>
            <div className={contentClassName}>{children}</div>
        </div>
    );
}
