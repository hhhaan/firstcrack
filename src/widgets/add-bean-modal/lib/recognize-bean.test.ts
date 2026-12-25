import { describe, expect, it } from 'vitest';
import { recognizeBean } from './recognize-bean';

describe('recognizeBean', () => {
    it.each([
        ['Ethiopia Yirgacheffe Konga Washed', ['Ethiopia', 'Yirgacheffe', 'Washed', '']],
        ['colombia narino pink bourbon', ['Colombia', 'Nariño', '', 'Pink Bourbon']],
        ['Kenya Nyeri AA SL28 Anaerobic Natural', ['Kenya', 'Nyeri', 'Anaerobic Natural', 'SL28']],
        ['Panama Boquete Geisha', ['Panama', 'Boquete', '', 'Gesha (Geisha)']],
        // A region alone implies its country.
        ['Huehuetenango SHB', ['Guatemala', 'Huehuetenango', '', '']],
        // Whole words only, and nothing invented.
        ['Kenyatta Naturally', ['', '', '', '']],
        ['하우스 블렌드용 (벌크', ['', '', '', '']],
    ])('%s', (name, [origin, region, process, variety]) => {
        expect(recognizeBean(name)).toEqual({ origin, region, process, variety });
    });
});
