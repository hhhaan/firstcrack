import { describe, expect, it } from 'vitest';
import { isCommitEnter, isImeComposing } from './ime';

const key = (k: string, native: { isComposing?: boolean; keyCode?: number } = {}) =>
    ({ key: k, nativeEvent: { isComposing: false, keyCode: 13, ...native } }) as Parameters<typeof isCommitEnter>[0];

describe('ime', () => {
    it('commits a plain Enter', () => {
        expect(isCommitEnter(key('Enter'))).toBe(true);
    });

    it('ignores Enter that confirms an IME syllable', () => {
        expect(isCommitEnter(key('Enter', { isComposing: true }))).toBe(false);
        expect(isCommitEnter(key('Enter', { keyCode: 229 }))).toBe(false);
        expect(isImeComposing(key('Process'))).toBe(true);
    });

    it('ignores other keys', () => {
        expect(isCommitEnter(key('a'))).toBe(false);
    });
});
