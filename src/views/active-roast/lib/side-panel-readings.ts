import { type FeedbackRole, feedbackLabel } from '@shared/lib/feedback';
import type { ExtraSensorReading, TemperatureReading } from '@shared/types/sidecar';

type FeedbackChannel = {
    id: string;
    label: string;
} & ({ role: FeedbackRole } | { reading: ExtraSensorReading });

/** The picker and strip use the same measured-channel names and availability. */
export const sidePanelFeedbackChannels = (
    live: Pick<TemperatureReading, 'processing' | 'extra_readings'> | null,
): FeedbackChannel[] => {
    if (!live) return [];
    const units = live.processing?.read_units ?? {};
    return [
        ...(['heater', 'fan', 'drum'] as const)
            .filter((role) => units[role] !== undefined)
            .map((role) => ({ id: `feedback:${role}`, label: feedbackLabel(role, units), role })),
        ...(live.extra_readings ?? [])
            .filter((reading) => !reading.record_only && reading.id !== 'auto_status')
            .map((reading) => ({ id: `extra:${reading.id}`, label: reading.label, reading })),
    ];
};
