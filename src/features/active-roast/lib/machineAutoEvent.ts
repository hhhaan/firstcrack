/** Loring Smart Roast Auto. Artisan input6 discrete 284, bit 0. */
export const LORING_SMART_ROAST_AUTO = 'loring_smart_roast_auto';
/** Loring presets and their simulator read the same 284 bit. */
const LORING_AUTO_BIT_KEYS: ReadonlySet<string> = new Set([
    'loring_smart_roast',
    LORING_SMART_ROAST_AUTO,
    'virtual_loring_smart_roast',
]);
export const isMachineAutoRoaster = (key: string | null | undefined) => key != null && LORING_AUTO_BIT_KEYS.has(key);

export type MachineAutoDecision = {
    event: 'charge' | 'drop' | null;
    /** Bit is high, so a BT dip must not start the batch. */
    suppressTemperatureCharge: boolean;
    /** Bit is high, so a BT dip must not end the batch. */
    suppressTemperatureDrop: boolean;
};

const IDLE: MachineAutoDecision = {
    event: null,
    suppressTemperatureCharge: false,
    suppressTemperatureDrop: false,
};

type Reading = { id: string; value: number | null };

/**
 * `undefined` — this payload has no auto_status channel.
 * `null` — the channel was not read this tick. Do not treat that as off.
 */
export const autoStatusFromReadings = (readings: Reading[] | undefined): number | null | undefined => {
    if (!readings) return undefined;
    const reading = readings.find((item) => item.id === 'auto_status');
    if (!reading) return undefined;
    return typeof reading.value === 'number' && Number.isFinite(reading.value) ? reading.value : null;
};

/**
 * Loring auto bit (284), edge-triggered like Cropster's Loring driver:
 * standby and a rise from a read 0 → Charge. After that bit has been on, the fall to 0 → Drop.
 * A bit already high on the first read (connected mid-roast) is no Charge: the real
 * Charge time is unknown. A missing or unread sample holds the last bit. Temperature
 * detection is the fallback while the bit is off or the channel is absent.
 */
export const createMachineAutoDetector = () => {
    let last: number | null = null;

    const reset = () => {
        last = null;
    };

    const push = (input: {
        roasterKey: string | null | undefined;
        autoStatus: number | null | undefined;
        phase: string;
    }): MachineAutoDecision => {
        if (!isMachineAutoRoaster(input.roasterKey) || input.autoStatus === undefined) {
            return IDLE;
        }
        if (input.autoStatus === null || !Number.isFinite(input.autoStatus)) {
            const high = last !== null && last > 0;
            return { event: null, suppressTemperatureCharge: high, suppressTemperatureDrop: high };
        }
        const high = input.autoStatus > 0;
        const rose = last !== null && last <= 0 && high;
        const fell = last !== null && last > 0 && !high;
        last = input.autoStatus;
        return {
            event: input.phase === 'standby' && rose ? 'charge' : input.phase === 'roasting' && fell ? 'drop' : null,
            suppressTemperatureCharge: high,
            suppressTemperatureDrop: high,
        };
    };

    return { push, reset };
};
