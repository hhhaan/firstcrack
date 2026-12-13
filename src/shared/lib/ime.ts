import type { KeyboardEvent } from 'react';

/** A key that belongs to an IME composition (e.g. the Enter that confirms Korean or Japanese text). */
export const isImeKey = (event: KeyboardEvent) =>
    event.nativeEvent.isComposing || event.key === 'Process' || event.nativeEvent.keyCode === 229;
