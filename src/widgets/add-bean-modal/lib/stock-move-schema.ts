import { z } from 'zod';

/**
 * Inputs of the restock and adjust tabs. Amounts stay as typed text: the tabs strip everything but
 * digits and dots, and a move is only submittable once its amount parses to more than zero grams.
 */
export const stockMoveFormSchema = z.object({
    restockAmount: z.string().max(20),
    restockCost: z.string().max(20),
    adjustType: z.enum(['adjustment', 'write_off']),
    adjustSign: z.enum(['+', '-']),
    adjustAmount: z.string().max(20),
    adjustNote: z.string().max(500),
});

export type StockMoveForm = z.infer<typeof stockMoveFormSchema>;

export const EMPTY_STOCK_MOVE_FORM: StockMoveForm = {
    restockAmount: '',
    restockCost: '',
    adjustType: 'adjustment',
    adjustSign: '+',
    adjustAmount: '',
    adjustNote: '',
};

/** Typed kilograms as whole grams; 0 when empty or not a number. */
export const typedKgToGrams = (kg: string): number => Math.round((parseFloat(kg) || 0) * 1000);
