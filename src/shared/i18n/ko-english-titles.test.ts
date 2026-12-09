import { describe, expect, it } from 'vitest';
import en from './locales/en.json';
import ko from './locales/ko.json';

// ko는 아래 타이틀·헤더를 의도적으로 영어로 둔다 (ja/zh-CN만 번역). 한국어로 "고치지" 말 것.
const KO_ENGLISH_KEYS: [string, string][] = [
    ['schedule', 'title'],
    ...(
        ['curveOverlay', 'noCurveData', 'events', 'phases', 'phaseDrying', 'phaseMaillard', 'phaseDevelopment'] as const
    ).map((k) => ['history.compare', k] as [string, string]),
    ...(['date', 'profile', 'duration', 'dtr', 'level', 'weight'] as const).map(
        (k) => ['history.compare', k] as [string, string],
    ),
];

const get = (o: unknown, path: string): unknown =>
    path.split('.').reduce((a, k) => (a as Record<string, unknown>)?.[k], o);

describe('ko 영어 타이틀 유지', () => {
    it.each([
        ['machines', 'Machines'],
        ['beans', 'Bean Inventory'],
        ['profiles', 'Profiles'],
        ['history', 'Roast History'],
        ['pricing', 'Pricing'],
        ['cupping', 'Cupping'],
        ['orders', 'Orders'],
    ])('%s main title retains its existing English wording', (key, title) => {
        expect(get(ko, `${key}.title`)).toBe(title);
    });

    it.each(KO_ENGLISH_KEYS)('%s.%s는 ko에서도 영어(en과 동일)', (prefix, key) => {
        expect(get(ko, `${prefix}.${key}`)).toBe(get(en, `${prefix}.${key}`));
    });
});
