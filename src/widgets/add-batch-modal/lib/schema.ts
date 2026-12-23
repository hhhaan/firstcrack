import type { RecurrenceInterval } from '@shared/lib/rrule';
import { z } from 'zod';
import { type BatchType, DEFAULT_BATCH_SIZE } from './types';

/** An empty size counter means "use the default"; only a typed non-positive number is rejected. */
export const batchSizeOrDefault = (text: string) => Number.parseFloat(text) || DEFAULT_BATCH_SIZE;

/** Counters stay text so a half-typed value survives. The source (bean or blend) is checked against the lists in the modal. */
export const batchFormSchema = z.object({
    date: z
        .date()
        .optional()
        // Not `date !== undefined`: a type guard would narrow the field and hide that the calendar can clear it.
        .refine((date) => Boolean(date)),
    machineId: z.string().min(1),
    batchType: z.custom<BatchType>(),
    profileId: z.string(),
    beanId: z.string(),
    blendId: z.string().nullable(),
    recurringInterval: z.custom<RecurrenceInterval | null>(),
    targetRoasted: z.string().refine((text) => (Number.parseFloat(text) || 0) > 0),
    batchSize: z.string().refine((text) => batchSizeOrDefault(text) > 0),
    yieldPct: z.string(),
    notes: z.string(),
});

export type BatchFormValues = z.infer<typeof batchFormSchema>;
