import { useRef } from 'react';

const shallowEqual = (a: object, b: object): boolean => {
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    const left = a as Record<string, unknown>;
    const right = b as Record<string, unknown>;
    return keys.every((key) => Object.is(left[key], right[key]));
};

/**
 * Returns the previous object while every field is identical, so a group of values can be one dependency.
 * A discarded render can only make the identity change early, which costs one recomputation and never a stale value.
 */
export const useShallowStable = <T extends object>(next: T): T => {
    const ref = useRef(next);
    /* eslint-disable react-hooks/refs -- comparing with the last value is the purpose of this hook; see the note above */
    if (!shallowEqual(ref.current, next)) ref.current = next;
    return ref.current;
    /* eslint-enable react-hooks/refs */
};
