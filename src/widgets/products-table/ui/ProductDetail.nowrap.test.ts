import button from '@shared/ui/Button.tsx?raw';
import { describe, expect, it } from 'vitest';
import src from './ProductDetail.tsx?raw';

describe('Product panel buttons (#516)', () => {
    it('panel actions are shared Buttons, which keep icon + CJK labels on one line', () => {
        expect(src).not.toMatch(/<button[^>]*rounded-full/);
        expect(src).toContain('<Button');
        const base = button.match(/cn\(\s*'([^']+)'/)?.[1];
        expect(base).toContain('whitespace-nowrap');
        expect(base).toContain('shrink-0');
    });
});
