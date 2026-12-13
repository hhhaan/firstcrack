import type { KeyboardEvent } from 'react';
import { describe, expect, it } from 'vitest';
import { isImeKey } from './ime';

const keyEvent = (key: string, isComposing: boolean, keyCode: number) =>
    ({ key, nativeEvent: { isComposing, keyCode } }) as unknown as KeyboardEvent;

describe('isImeKey', () => {
    it.each([
        ['composing Enter', keyEvent('Enter', true, 13)],
        ['Enter with keyCode 229 after composition ended', keyEvent('Enter', false, 229)],
        ['Process key', keyEvent('Process', false, 0)],
    ])('treats %s as IME input', (_, event) => {
        expect(isImeKey(event)).toBe(true);
    });

    it('lets a plain Enter through', () => {
        expect(isImeKey(keyEvent('Enter', false, 13))).toBe(false);
    });
});
