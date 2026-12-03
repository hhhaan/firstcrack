/** Stored temperatures are °C; the display unit is the user's choice. Shared so every slice converts one way. */
export type TemperatureUnit = 'C' | 'F';

export const toDisplayTemp = (celsius: number, unit: TemperatureUnit): number =>
    unit === 'F' ? (celsius * 9) / 5 + 32 : celsius;

/** toDisplayTemp의 역변환 — 표시 단위 값을 저장 단위(°C)로 되돌린다 */
export const fromDisplayTemp = (display: number, unit: TemperatureUnit): number =>
    unit === 'F' ? ((display - 32) * 5) / 9 : display;

/** Cropster `temperatureUnit` preference (`CELSIUS` / `FAHRENHEIT`) → display unit; anything else is unsupported. */
export const cropsterTemperatureUnit = (value: unknown): TemperatureUnit | null => {
    if (value === 'CELSIUS') return 'C';
    if (value === 'FAHRENHEIT') return 'F';
    return null;
};
