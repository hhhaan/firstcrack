import { describe, expect, it } from 'vitest';
import { profileExportBasename, profileToCsv } from './export-profile-csv';

const profile = {
    name: 'Colombia, Pink Bourbon',
    description: 'line1\nline2',
    target_level: 'City',
    charge_temp_celsius: 180,
    drop_temp_celsius: 205,
    duration_sec: 720,
    dev_time_sec: 90,
    dev_pct: 12.5,
    default_bean: { id: 'b1', name: 'Santander' },
    default_blend: null,
};

describe('profileToCsv', () => {
    it('includes BOM, meta row, and curve points', () => {
        const csv = profileToCsv(
            profile,
            [
                { t: 0, bt: 180 },
                { t: 60, bt: 190.5 },
            ],
            'session',
        );
        expect(csv.startsWith('\uFEFF')).toBe(true);
        expect(csv).toContain('name,description,target_level');
        expect(csv).toContain('"Colombia, Pink Bourbon"');
        expect(csv).toContain('session');
        expect(csv).toContain('time_s,bt_c');
        expect(csv).toContain('0,180');
        expect(csv).toContain('60,190.5');
        expect(csv).toContain('Santander');
    });

    it('neutralises formulas in user text but keeps negative numbers numeric', () => {
        const csv = profileToCsv(
            {
                ...profile,
                name: '=HYPERLINK("http://evil","x")',
                description: '@SUM(1)',
                target_level: '+1',
                charge_temp_celsius: -1.5,
                default_bean: { id: 'b1', name: "-2+3+cmd|' /C calc'!A0" },
                default_blend: { id: 'x1', name: '\t=1+1' },
            },
            [{ t: 0, bt: -1.5, extraReadings: [{ id: 'x', label: '=1+1', unit: '', value: -2 }] }],
            'session',
        );
        const [, meta, , curveHeader, firstPoint] = csv.slice(1).split('\n');
        expect(meta).toBe(
            `"'=HYPERLINK(""http://evil"",""x"")",'@SUM(1),'+1,-1.5,205,720,90,12.5,session,'-2+3+cmd|' /C calc'!A0,'\t=1+1`,
        );
        expect(curveHeader).toBe("time_s,bt_c,'=1+1 [x]");
        expect(firstPoint).toBe('0,-1.5,-2');
    });

    it('exports heterogeneous extra sensor metadata and nulls', () => {
        const csv = profileToCsv(
            profile,
            [
                {
                    t: 0,
                    bt: 180,
                    extraReadings: [
                        { id: 'inlet', label: 'Inlet', unit: '°C', value: 220 },
                        { id: 'pressure', label: 'Pressure', unit: 'Pa', value: null },
                    ],
                },
                {
                    t: 1,
                    bt: 181,
                    extraReadings: [{ id: 'inlet', label: 'Inlet', unit: '°F', value: 430 }],
                },
            ],
            'session',
        );

        expect(csv).toContain('Inlet [inlet] (°C),Pressure [pressure] (Pa),Inlet [inlet] (°F)');
        expect(csv).toContain('0,180,220,,');
        expect(csv).toContain('1,181,,,430');
    });
});

describe('profileExportBasename', () => {
    it('sanitizes name and appends the local calendar day', () => {
        // 01:00 local is still the previous day in UTC for zones east of Greenwich (KST).
        const base = profileExportBasename('Colombia · Pink / Bourbon', new Date(2026, 6, 23, 1));
        expect(base).toBe('Colombia-Pink-Bourbon-2026-07-23');
    });
});
