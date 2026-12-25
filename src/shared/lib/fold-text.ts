/** Text for loose matching: case and accents removed, so "Narino" finds "Nariño". Hangul stays composed. */
export const foldText = (text: string): string =>
    text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .normalize('NFC')
        .toLowerCase();
