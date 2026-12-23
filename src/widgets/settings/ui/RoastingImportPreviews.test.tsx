import { mapArtisanMachine } from '@entities/machine';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { singleConnection } from '../model/roastingImport';
import { RoastingMachinePreview } from './RoastingImportPreviews';

const preview = (settings: Record<string, unknown>, lockMessage: string | null = null) => {
    const mapping = mapArtisanMachine({
        status: 'found',
        source: { product: 'Artisan', version: null, sourceId: 'native' },
        settings,
    });
    return renderToStaticMarkup(
        <RoastingMachinePreview
            current
            connection={singleConnection(mapping)}
            mapping={mapping}
            imported={false}
            updateAvailable={false}
            lockMessage={lockMessage}
            selected={false}
            disabled={false}
            onSelectedChange={() => {}}
            tk={(key, options) => (options ? `${key}(${Object.values(options).join()})` : key)}
        />,
    );
};

describe('Artisan machine preview', () => {
    it('shows a Giesen as a selectable S7 machine with its address', () => {
        const html = preview({
            'Device/id': 79,
            roastertype_setup: 'Giesen W1A',
            'S7/host': '172.30.30.31',
            'S7/area': [6, 6],
            'S7/db_nr': [3, 3],
            'S7/start': [118, 114],
            'S7/type': [1, 1],
            'S7/mode': [1, 1],
        });
        expect(html).toContain('Giesen W1A / W1E');
        expect(html).toContain('network · Siemens S7');
        expect(html).toContain('172.30.30.31:102');
        expect(html).not.toContain('undefined');
        expect(html).not.toContain('disabled=""');
    });

    it('does not label an unsupported device as a Modbus network machine', () => {
        const html = preview({ 'Device/id': 34 });
        expect(html).toContain('issues.unsupported-device');
        expect(html).not.toMatch(/Modbus|network/);
        expect(html).toContain('disabled=""');
    });

    it('says why a locked model cannot be selected', () => {
        const html = preview(
            { 'Device/id': 29, roastertype_setup: 'IMF RM', 'Modbus/input1deviceId': 1 },
            'Enterprise only',
        );
        expect(html).toContain('Enterprise only');
        expect(html).toContain('disabled=""');
    });

    it('names dropped formulas and sensors but keeps the machine selectable', () => {
        const html = preview({
            'Device/id': 29,
            Mode: 'C',
            'Modbus/input1deviceId': 1,
            BTfunction: 'max(x, 0)',
            'ExtraDev/extradevices': [25],
            'ExtraDev/extraname1': ['Virtual'],
        });
        expect(html).toContain('formulaDropped(BT = max(x, 0))');
        expect(html).toContain('excludedSensors(Virtual)');
        expect(html).toContain('COM5 · 115200 8N1');
        expect(html).not.toContain('disabled=""');
    });
});
