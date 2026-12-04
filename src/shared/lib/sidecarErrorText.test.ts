import i18n from 'i18next';
import { beforeAll, describe, expect, it } from 'vitest';
import { sidecarErrorText } from './sidecarErrorText';

describe('sidecarErrorText', () => {
    beforeAll(async () => {
        if (!i18n.isInitialized) await i18n.init({ lng: 'en', resources: {} });
    });

    it('keeps Korean sidecar text in Korean and replaces it elsewhere', async () => {
        const error = new Error('S7 PLC가 연결되지 않음');
        await i18n.changeLanguage('ko');
        expect(sidecarErrorText(error, 'fallback')).toBe('S7 PLC가 연결되지 않음');
        await i18n.changeLanguage('en');
        expect(sidecarErrorText(error, 'fallback')).toBe('fallback');
        expect(sidecarErrorText('invalid JSON', 'fallback')).toBe('invalid JSON');
        expect(sidecarErrorText(null, 'fallback')).toBe('fallback');
    });
});
