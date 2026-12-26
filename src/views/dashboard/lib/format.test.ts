import i18n from 'i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { getGreeting, localeForDate } from './format';

describe('localeForDate (dashboard date localization contract)', () => {
    beforeAll(async () => {
        if (!i18n.isInitialized) {
            await i18n.init({
                lng: 'en',
                fallbackLng: 'en',
                resources: {
                    en: { translation: {} },
                    ko: { translation: {} },
                    ja: { translation: {} },
                    'zh-CN': { translation: {} },
                },
                interpolation: { escapeValue: false },
            });
        }
    });

    it('maps ko to en-US (known locale gap — Korean UI still gets English date tokens)', async () => {
        await i18n.changeLanguage('ko');
        expect(localeForDate()).toBe('en-US');
    });

    it('maps zh-CN and ja to matching BCP47 tags', async () => {
        await i18n.changeLanguage('zh-CN');
        expect(localeForDate()).toBe('zh-CN');
        await i18n.changeLanguage('ja');
        expect(localeForDate()).toBe('ja-JP');
    });

    it('defaults unknown languages to en-US', async () => {
        await i18n.changeLanguage('fr');
        expect(localeForDate()).toBe('en-US');
    });
});

describe('getGreeting', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it.each([
        [new Date(2026, 11, 24, 23, 59), 'evening'],
        [new Date(2026, 11, 25, 0, 0), 'christmas'],
        [new Date(2026, 11, 25, 23, 59), 'christmas'],
        [new Date(2026, 11, 26, 0, 0), 'morning'],
        [new Date(2026, 11, 30, 23, 59), 'evening'],
        [new Date(2026, 11, 31, 0, 0), 'newYearsEve'],
        [new Date(2026, 11, 31, 23, 59), 'newYearsEve'],
        [new Date(2027, 0, 1, 0, 0), 'newYear'],
        [new Date(2027, 0, 1, 23, 59), 'newYear'],
        [new Date(2027, 0, 2, 0, 0), 'morning'],
        [new Date(2027, 8, 30, 23, 59), 'evening'],
        [new Date(2027, 9, 1, 0, 0), 'coffeeDay'],
        [new Date(2027, 9, 2, 0, 0), 'morning'],
        [new Date(2027, 9, 30, 23, 59), 'evening'],
        [new Date(2027, 9, 31, 0, 0), 'halloween'],
        [new Date(2027, 10, 1, 0, 0), 'morning'],
    ])('at %s returns %s', (now, expected) => {
        vi.useFakeTimers({ now });
        expect(getGreeting()).toBe(expected);
    });

    it.each([
        ['ko', new Date(2027, 1, 6, 9), 'morning'],
        ['ko', new Date(2027, 1, 7, 9), 'lunarNewYear'],
        ['zh-CN', new Date(2027, 1, 6, 9), 'lunarNewYear'],
        ['zh-CN', new Date(2027, 1, 7, 9), 'morning'],
        ['en', new Date(2027, 1, 7, 9), 'morning'],
        ['ko', new Date(2027, 8, 15, 9), 'midAutumn'],
        ['zh-CN', new Date(2031, 9, 1, 9), 'midAutumn'],
        ['ja', new Date(2031, 9, 1, 9), 'coffeeDay'],
        ['ja', new Date(2027, 6, 7, 9), 'tanabata'],
        ['ko', new Date(2027, 6, 7, 9), 'morning'],
        ['en', new Date(2027, 10, 18, 9), 'morning'],
        ['en', new Date(2027, 10, 25, 9), 'thanksgiving'],
        ['en', new Date(2029, 10, 22, 9), 'thanksgiving'],
        ['en', new Date(2029, 10, 29, 9), 'morning'],
        ['ja', new Date(2027, 10, 25, 9), 'morning'],
    ])('in %s at %s returns %s', async (language, now, expected) => {
        await i18n.changeLanguage(language);
        vi.useFakeTimers({ now });
        expect(getGreeting()).toBe(expected);
    });
});
