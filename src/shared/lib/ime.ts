import type { KeyboardEvent } from 'react';

type KeyEvent = Pick<KeyboardEvent, 'key' | 'nativeEvent'>;

/**
 * True while an IME (Korean, Japanese, Chinese) is composing. Enter then confirms the syllable,
 * not the field. Safari reports composition only through key `Process` / keyCode 229.
 */
export const isImeComposing = (event: KeyEvent): boolean =>
    event.nativeEvent.isComposing || event.key === 'Process' || event.nativeEvent.keyCode === 229;

export const isCommitEnter = (event: KeyEvent): boolean => event.key === 'Enter' && !isImeComposing(event);
