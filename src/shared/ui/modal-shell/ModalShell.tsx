import * as Dialog from '@radix-ui/react-dialog';
import { firstEmptyField, focusField } from '@shared/lib/form-focus';
import { useModalStackStore } from '@shared/store/modalStack';
import { type MouseEvent, type PointerEvent, type ReactNode, type Ref, useEffect, useRef, useState } from 'react';

interface ModalShellProps {
    ref?: Ref<HTMLDivElement>;
    children: ReactNode;
    onClose: () => void;
    labelledBy: string;
    overlayClassName?: string;
    contentClassName?: string;
    /**
     * When false, backdrop click does not call onClose (explicit actions only).
     * Default true — existing modals keep dismiss-on-overlay behavior.
     */
    dismissable?: boolean;
    /** When false, Escape does not close the dialog. Only the roast summary uses this. */
    closeOnEscape?: boolean;
    /** When false, opening does not put the cursor in a field. For a dialog that opens on its own mid-roast. */
    focusFirstField?: boolean;
    /** `alertdialog` for a yes/no question that interrupts the user (confirm dialogs). */
    role?: 'dialog' | 'alertdialog';
    /** Stable selector for e2e (dialog root). */
    'data-testid'?: string;
}

/** An open combobox list inside the dialog takes Escape first; the dialog stays open. */
const isOpenCombobox = (target: EventTarget | null) =>
    target instanceof Element && target.closest('[role="combobox"][aria-expanded="true"]') !== null;

export const ModalShell = ({
    ref,
    children,
    onClose,
    labelledBy,
    overlayClassName,
    contentClassName,
    dismissable = true,
    closeOnEscape = true,
    focusFirstField = true,
    role = 'dialog',
    'data-testid': testId,
}: ModalShellProps) => {
    // Chromium clicks the common ancestor when a press and a release land on different nodes.
    // A title selection that starts in the dialog and ends here would otherwise dismiss.
    const pointerDownOnBackdrop = useRef(false);
    const pointerUpOnBackdrop = useRef(false);
    // Read during the first render, before the dialog moves focus inside itself.
    const [returnFocus] = useState(() => (typeof document === 'undefined' ? null : document.activeElement));

    useEffect(() => {
        useModalStackStore.getState().register();
        return () => useModalStackStore.getState().unregister();
    }, []);

    const trackPointerDown = (event: PointerEvent<HTMLDivElement>) => {
        pointerUpOnBackdrop.current = false;
        pointerDownOnBackdrop.current = event.button === 0 && event.target === event.currentTarget;
    };

    const trackPointerUp = (event: PointerEvent<HTMLDivElement>) => {
        pointerUpOnBackdrop.current = event.button === 0 && event.target === event.currentTarget;
    };

    const dismissFromBackdrop = (event: MouseEvent<HTMLDivElement>) => {
        if (event.target !== event.currentTarget) return;
        const pressedOnBackdrop = pointerDownOnBackdrop.current && pointerUpOnBackdrop.current;
        pointerDownOnBackdrop.current = false;
        pointerUpOnBackdrop.current = false;
        // detail 0 is HTMLElement.click() and other activations with no pointer gesture.
        if (event.detail === 0 || pressedOnBackdrop) onClose();
    };

    // Callers mount this only while open, so the Radix root is always open.
    // Radix owns Escape, focus trapping, scroll lock and hiding the background from assistive tech.
    // Backdrop dismissal stays on the overlay click above so text selection never closes a dialog.
    return (
        <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
            <Dialog.Portal>
                <Dialog.Overlay
                    onPointerDownCapture={dismissable ? trackPointerDown : undefined}
                    onPointerUpCapture={dismissable ? trackPointerUp : undefined}
                    onClick={dismissable ? dismissFromBackdrop : undefined}
                    role="presentation"
                    className={`fixed inset-0 bg-[rgba(23,23,23,0.32)] backdrop-blur-sm flex items-center justify-center p-6 z-1000 ${overlayClassName ?? ''}`}
                >
                    <Dialog.Content
                        ref={ref}
                        role={role}
                        aria-modal="true"
                        aria-labelledby={labelledBy}
                        aria-describedby={undefined}
                        data-testid={testId}
                        className={contentClassName}
                        onPointerDownOutside={(event) => event.preventDefault()}
                        onEscapeKeyDown={(event) => {
                            if (!closeOnEscape || isOpenCombobox(event.target)) {
                                event.preventDefault();
                                return;
                            }
                            // Radix closes on capture and React unmounts the dialog before bubble listeners run.
                            // Without this, the settings screen's Escape shortcut sees no dialog and closes too.
                            event.stopPropagation();
                        }}
                        onOpenAutoFocus={(event) => {
                            // Radix would focus the first button. In the roast summary that is Cancel Drop,
                            // so a stray Enter could undo a drop. Focus a field to fill in, or the dialog itself.
                            event.preventDefault();
                            const dialog = event.currentTarget;
                            if (!(dialog instanceof HTMLElement)) return;
                            const asked = dialog.querySelector<HTMLElement>('[data-autofocus]');
                            focusField(asked ?? (focusFirstField ? firstEmptyField(dialog) : null) ?? dialog);
                        }}
                        onCloseAutoFocus={(event) => {
                            if (!(returnFocus instanceof HTMLElement) || !returnFocus.isConnected) return;
                            event.preventDefault();
                            returnFocus.focus();
                        }}
                    >
                        {children}
                    </Dialog.Content>
                </Dialog.Overlay>
            </Dialog.Portal>
        </Dialog.Root>
    );
};
