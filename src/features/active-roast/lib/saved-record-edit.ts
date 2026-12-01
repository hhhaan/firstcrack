/**
 * Rules every Saved-record edit follows, whichever screen makes it: the review editor beside the
 * saved curve, or the History editor. The record RPC `update_roast_session_record` is the authority;
 * these match it, plus the client rules noted below. Screen-specific limits (Drop moves only in
 * History, review keeps End locked) stay with each editor.
 */

/** Key marks in phase order. Equal times are allowed. */
export const KEY_MARK_ORDER = ['Charge', 'TP', 'Yellow', 'FC Start', 'FC End', 'Drop', 'End'] as const;

export const keyMarkRank = (type: string): number => (KEY_MARK_ORDER as readonly string[]).indexOf(type);

/** Missing marks an editor may insert, each only when the record has none. */
export const ADDABLE_KEY_MARKS = ['TP', 'Yellow', 'FC Start', 'FC End'] as const;

export const isAddableKeyMark = (type: string): type is (typeof ADDABLE_KEY_MARKS)[number] =>
    (ADDABLE_KEY_MARKS as readonly string[]).includes(type);

/**
 * Rows a Saved-record edit never removes. The RPC refuses Charge, Drop, Now and Control.
 * TP is a client rule: an operator may move it, not remove it.
 */
const UNDELETABLE_ROWS = new Set(['Charge', 'Drop', 'TP', 'Now', 'Control']);

export const isSavedRowDeletable = (type: string): boolean => !UNDELETABLE_ROWS.has(type);

/**
 * Key-mark pairs out of phase order, earlier rank first. A pair already stored out of order is left
 * alone until a new or moved time is part of it, as the RPC does.
 */
export const keyMarkInversions = <T extends { type: string; time: number; touched: boolean }>(
    marks: readonly T[],
): [T, T][] =>
    marks.flatMap((left) =>
        marks
            .filter((right) => {
                const leftRank = keyMarkRank(left.type);
                const rightRank = keyMarkRank(right.type);
                return (
                    leftRank >= 0 &&
                    rightRank >= 0 &&
                    leftRank < rightRank &&
                    left.time > right.time &&
                    (left.touched || right.touched)
                );
            })
            .map((right): [T, T] => [left, right]),
    );
