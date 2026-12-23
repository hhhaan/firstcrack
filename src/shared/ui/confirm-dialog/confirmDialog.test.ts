import { describe, expect, it } from 'vitest';
import { confirmDialog, getPendingConfirm, settleConfirm, splitConfirmMessage } from './confirmDialog';

describe('splitConfirmMessage', () => {
    it('splits at the first question mark, half or full width', () => {
        expect(splitConfirmMessage('Cancel this order? Stock is restored.')).toEqual({
            title: 'Cancel this order?',
            description: 'Stock is restored.',
        });
        expect(splitConfirmMessage('削除しますか？記録は保持されます。')).toEqual({
            title: '削除しますか？',
            description: '記録は保持されます。',
        });
    });

    it('keeps a leading question mark in the title and trims line breaks before the description', () => {
        expect(splitConfirmMessage('??\n  Stock is restored.')).toEqual({
            title: '??',
            description: 'Stock is restored.',
        });
        expect(splitConfirmMessage('?')).toEqual({ title: '?', description: '' });
    });

    it('keeps a period inside an interpolated name in the title', () => {
        expect(splitConfirmMessage('Delete "No.3 Kenya"?')).toEqual({ title: 'Delete "No.3 Kenya"?', description: '' });
        expect(splitConfirmMessage('No question here.')).toEqual({ title: 'No question here.', description: '' });
    });
});

describe('confirmDialog', () => {
    it('answers once, and a new question answers the open one false', async () => {
        const first = confirmDialog({ message: 'A?' });
        const second = confirmDialog({ message: 'B?' });
        await expect(first).resolves.toBe(false);
        expect(getPendingConfirm()?.message).toBe('B?');

        settleConfirm(true);
        settleConfirm(false);
        await expect(second).resolves.toBe(true);
        expect(getPendingConfirm()).toBeNull();
    });
});
