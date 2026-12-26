// @vitest-environment jsdom
import i18n from 'i18next';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { beforeAll, describe, expect, it } from 'vitest';
import en from '../../../shared/i18n/locales/en.json';
import { ReplaySteps, type ReplayStepsProps } from './ReplaySteps';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base: ReplayStepsProps = {
    replay: {
        plan: {
            tpTime: 75,
            events: [
                { t: 0, bt: 190, heater: 85 },
                { t: 60, bt: 97, heater: 80 },
                { t: 180, bt: 134.4, heater: 75 },
            ],
        },
        firedCount: 1,
        observationHold: false,
        deliveryAttempt: 0,
    },
    controlReplay: {
        plan: { tpTime: 75, steps: { fan: [{ role: 'fan', t: 240, bt: 149, value: 120 }] } },
        index: { fan: 0, drum: 0 },
    },
    roles: ['heater', 'fan'],
    limits: { heater: { min: 0, max: 100, unit: '%' }, fan: { min: 100, max: 170, unit: 'Pa' } },
    values: { heater: 85, fan: 110 },
    sample: { roasting: true, elapsed: 48, bt: 108, turningPoint: null },
    unit: 'C',
};
const afterTp = { roasting: true, elapsed: 150, bt: 129.4, turningPoint: { temp: 95 } };

const text = (over: Partial<ReplayStepsProps> = {}): string => {
    const host = document.createElement('div');
    const root = createRoot(host);
    act(() => root.render(createElement(I18nextProvider, { i18n }, createElement(ReplaySteps, { ...base, ...over }))));
    const content = host.textContent;
    act(() => root.unmount());
    return content;
};
const replay = (over: Partial<ReplayStepsProps['replay']>) => ({ replay: { ...base.replay, ...over } });

describe('ReplaySteps', () => {
    beforeAll(async () => {
        await i18n.init({ lng: 'en', resources: { en: { translation: en } }, interpolation: { escapeValue: false } });
    });

    it('shows what each role holds, the next change and what follows, in the machine’s units', () => {
        const content = text();
        expect(content).toContain('Airflow110Pa');
        expect(content).toContain('12s left');
        expect(content).toContain('85 → 80%');
        expect(content).toContain('1:00');
        expect(content).toContain('134°C75%');
        expect(content).toContain('149°C120Pa');
    });

    it('counts down in degrees after TP, scaled for °F', () => {
        expect(text({ ...replay({ firedCount: 2 }), sample: afterTp })).toContain('5.0° left');
        const fahrenheit = text({ ...replay({ firedCount: 2 }), sample: afterTp, unit: 'F' });
        expect(fahrenheit).toContain('9.0° left');
        expect(fahrenheit).toContain('274°F');
    });

    it.each([
        [null, 'Waiting for a turning point'],
        [{ temp: 95, fallback: true }, 'not a detected rise'],
    ])('waits for a real TP instead of counting down (%o)', (turningPoint, message) => {
        const content = text({ ...replay({ firedCount: 2 }), sample: { ...afterTp, turningPoint } });
        expect(content).toContain(message);
        expect(content).toContain('134°C');
        expect(content).not.toContain('left');
    });

    it('drops the countdown while the temperature is not trusted', () => {
        const content = text(replay({ observationHold: true }));
        expect(content).toContain('Waiting for temperature data');
        expect(content).not.toContain('left');
    });

    it('says a gas command is being retried', () => {
        expect(text(replay({ deliveryAttempt: 2 }))).toContain('Retrying gas command confirmation 2/3');
    });

    it('stands by before Charge', () => {
        const content = text({ sample: { roasting: false, elapsed: 0, bt: 190, turningPoint: null } });
        expect(content).toContain('Standby');
        expect(content).not.toContain('left');
        expect(content).not.toContain('turning point');
    });

    it('says so when every step is done', () => {
        const content = text({ ...replay({ firedCount: 3 }), controlReplay: { ...base.controlReplay, plan: null } });
        expect(content).toContain('All events replayed');
        expect(content).toContain('Gas85%');
    });

    it('counts the steps it does not list', () => {
        const events = Array.from({ length: 10 }, (_, i) => ({ t: 60 + i, bt: 95, heater: 80 - i }));
        expect(text(replay({ plan: { tpTime: 75, events }, firedCount: 0 }))).toContain('+4 more');
    });
});
