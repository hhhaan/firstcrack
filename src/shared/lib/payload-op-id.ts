/**
 * Op id keyed to the write's payload, for inventory writes deduped by a unique reference_id with
 * ON CONFLICT DO NOTHING. A retry of the same payload reuses the id, so a write that committed
 * while its response was lost no-ops. A different payload gets a new id, because reusing the id
 * would make the server silently drop that different write. `clear` after a confirmed commit so
 * an identical, intentional second action is recorded too.
 */
type PayloadOpIdSlot = {
    idFor: (payloadKey: string) => string;
    clear: () => void;
};

export function createPayloadOpIdSlot(createId: () => string = () => crypto.randomUUID()): PayloadOpIdSlot {
    let slot: { key: string; id: string } | null = null;
    return {
        idFor: (payloadKey) => {
            if (slot?.key !== payloadKey) slot = { key: payloadKey, id: createId() };
            return slot.id;
        },
        clear: () => {
            slot = null;
        },
    };
}
