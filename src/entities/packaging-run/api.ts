import { supabase } from '@shared/lib/supabase';
import type { Json } from '@shared/types/database.types';

export const PACKAGING_CHECKLIST_KEYS = ['lot', 'grind', 'weigh', 'seal', 'label'] as const;
export type PackagingChecklistKey = (typeof PACKAGING_CHECKLIST_KEYS)[number];

/** Order number and units only: no buyer data on work orders. */
export interface PackagingOrderRef {
    order_id: string;
    platform: string;
    platform_order_id: string;
    units: number;
}

export interface PackagingProduct {
    product_id: string;
    name: string;
    sku: string | null;
    bean_id: string | null;
    blend_id: string | null;
    source_name: string | null;
    net_weight_grams: number;
    grind: string | null;
    package_material: string | null;
    ordered_units: number;
    on_hand_units: number;
    shortfall_units: number;
    /** Roasted stock of the product's own bean or blend, shared by every product of that source. Null without one. */
    bulk_grams: number | null;
    orders: PackagingOrderRef[];
}

interface RoastRef {
    session_id: string;
    roasted_at: string | null;
    total_batch_number: number | null;
    batch_name: string | null;
}

/** A recent weighed roast the packer can declare as the lot. */
export interface PackagingSource extends RoastRef {
    bean_id: string | null;
    blend_id: string | null;
    output_grams: number;
}

export interface PackagingRun {
    id: string;
    product_id: string;
    product_name: string;
    net_weight_grams: number;
    grind: string | null;
    package_material: string | null;
    units_packed: number;
    units_defect: number;
    loss_grams: number;
    checklist: PackagingChecklistKey[];
    assignee_id: string | null;
    note: string | null;
    inspected_at: string | null;
    inspection_failed_units: number | null;
    inspection_note: string | null;
    created_at: string;
    sources: (RoastRef & { failed_qc: boolean })[];
}

export interface PackagingWorkOrder {
    products: PackagingProduct[];
    sources: PackagingSource[];
    runs: PackagingRun[];
}

export interface PackagingRunInput {
    product_id: string;
    units_packed: number;
    units_defect?: number;
    loss_grams?: number;
    source_session_ids?: string[];
    checklist?: PackagingChecklistKey[];
    assignee_id?: string | null;
    note?: string;
}

const ERROR_CODES = [
    'packaging_source_failed_qc',
    'packaging_source_mismatch',
    'packaging_product_not_found',
    'packaging_already_inspected',
    'work_assignee_not_member',
] as const;
export type PackagingErrorCode = (typeof ERROR_CODES)[number];

/** The refusal behind a failed packaging write, or null for anything unexpected. */
export const packagingErrorCode = (error: unknown): PackagingErrorCode | null => {
    const message = (error as { message?: unknown } | null)?.message;
    return ERROR_CODES.find((code) => code === message) ?? null;
};

export const packagingApi = {
    workOrder: async (userId: string): Promise<PackagingWorkOrder> => {
        const { data, error } = await supabase.rpc('get_packaging_work_order', { p_user_id: userId });
        if (error) throw error;
        return data as unknown as PackagingWorkOrder;
    },

    /** Books goods, the coffee used and any loss in one transaction. The request id makes a retry a no-op. */
    record: async (userId: string, requestId: string, runs: PackagingRunInput[]): Promise<void> => {
        const { error } = await supabase.rpc('record_packaging_runs', {
            p_user_id: userId,
            p_request_id: requestId,
            p_runs: runs as unknown as Json,
        });
        if (error) throw error;
    },

    /** One decision per run. The same decision again is a no-op on the server. */
    inspect: async (runId: string, failedUnits: number, note?: string): Promise<void> => {
        const { error } = await supabase.rpc('inspect_packaging_run', {
            p_run_id: runId,
            p_failed_units: failedUnits,
            p_note: note,
        });
        if (error) throw error;
    },
};
