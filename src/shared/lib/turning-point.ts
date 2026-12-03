/**
 * No TP before this many seconds after Charge (Artisan checkTPalarmtime). The live detector and the
 * Replay reference must share it: a probe bump right after Charge read as TP shifts every BT-triggered
 * Replay row by minutes.
 */
export const TP_MIN_ELAPSED_S = 20;
