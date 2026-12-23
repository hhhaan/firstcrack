import { type RefObject, useRef } from 'react';
import { focusField, nextField } from './form-focus';

/** Auto-advance for a Radix list or popover, which hands focus back to its button when it closes. */
export const useAdvanceOnClose = (fieldRef: RefObject<HTMLElement | null>) => {
    const picked = useRef(false);
    return {
        /** Call with true when a value is picked, false when the list opens. */
        setPicked: (value: boolean) => {
            picked.current = value;
        },
        onCloseAutoFocus: (event: Event) => {
            const next = picked.current ? nextField(fieldRef.current) : null;
            picked.current = false;
            if (!next) return;
            event.preventDefault();
            focusField(next);
        },
    };
};
