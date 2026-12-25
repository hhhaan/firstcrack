export type BatchTitleNumbering = 'profile' | 'total' | 'both' | 'none';
/** Parts of the daily mark: `day` = D17, `profile` = D-3, `both` = D17-3. */
export type BatchTitleDaily = 'day' | 'profile' | 'both' | 'none';

import type { ExtraSensorReading, TemperatureProcessing } from './sidecar';

/** Logical values acknowledged by an app control write, independent of sensor feedback. */
export type AppliedRoastControl = Partial<Record<'heater' | 'fan' | 'drum', number>>;

/** Manual observations only; never sent as machine control commands. */
export type RoastNoteControls = {
    gas?: string;
    airflow?: string;
    drum?: string;
    /** Added virtual controls, keyed by settings id. Not a machine channel. */
    virtual?: Record<string, string>;
};

/** Live roast event log row (UI + in-memory). */
export interface LogEntry extends RoastNoteControls {
    appliedControl?: AppliedRoastControl;
    id?: string;
    /** Display "m:ss" (derived). */
    time: string;
    /** Charge-relative seconds — preferred for persist / chart. */
    timeSec?: number;
    event: string;
    /** Display temperature string. */
    temp: string;
    /** Raw BT °C at event time — preferred for persist. */
    tempC?: number | null;
    note: string;
    current?: boolean;
    chartLabel?: string;
    color?: string;
}

/** Persisted on roast_sessions.events jsonb. */
export type StoredRoastEvent = RoastNoteControls & {
    applied_control?: AppliedRoastControl;
    id: string;
    type: string;
    time_sec: number;
    temp_c?: number | null;
    note?: string | null;
};

/** A collected roast sample. Survives view recovery with the active session. */
export interface LiveRoastPoint {
    /** App receipt time used to recover an auto-Charge lookback before its clock origin is known. */
    observedAtMs?: number;
    time: number;
    label: string;
    bt: number;
    et: number | null;
    ror: number | null;
    ror_et: number | null;
    /** null = no heater feedback channel; TSV stores a blank cell. */
    heater: number | null;
    fan: number | null;
    drum: number | null;
    extraReadings?: ExtraSensorReading[];
    /** Last heater setpoint written by the sidecar, when supported. */
    heaterSet?: number | null;
    /** Unsmoothed ET for the archive; charts use `et`. */
    etRaw?: number | null;
    /** Unsmoothed BT for the archive; charts use `bt`. */
    btRaw?: number | null;
    sensorTimestamp?: number | null;
    sensorClock?: string | null;
    processing?: TemperatureProcessing;
}
