// Stable fallbacks for render-time defaults (`const { data = EMPTY_ARRAY } = useX()`).
// A literal `[]`/`{}` is a new reference every render; once it reaches effect deps or a store
// write it loops the component (1.3.29 blank window, React #185). Frozen so no caller mutates
// the shared instance. Lint (eslint.config.js `no-restricted-syntax`) points here.
export const EMPTY_ARRAY = Object.freeze([]) as never[];
export const EMPTY_OBJECT = Object.freeze({}) as Record<string, never>;
