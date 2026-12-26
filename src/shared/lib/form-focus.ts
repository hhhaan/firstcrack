/** Fields a person fills in. Buttons that open a picker opt in with `data-form-field`. */
// One compound selector, so matches come back in document order in jsdom too.
const FIELD = `:is(${[
    'input:not([type="hidden"], [type="checkbox"], [type="radio"], [type="range"], [type="file"], [type="color"])',
    'textarea',
    '[role="combobox"]',
    '[data-form-field]',
].join(', ')}):not(:disabled, [readonly], [tabindex="-1"])`;

/** Picking a value moves on only inside these. Settings, filters and inline edits stay where they are. */
const SCOPE = 'form, [role="dialog"], [data-advance]';

const fieldsIn = (scope: Element) =>
    [...scope.querySelectorAll<HTMLElement>(FIELD)].filter((field) => !field.closest('[hidden], [inert]'));

const isEmpty = (field: HTMLElement) =>
    field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement
        ? field.value === ''
        : field.dataset.value === '';

/** Where typing starts when a form opens. Never a filled field, so a stray key cannot change it. */
export const firstEmptyField = (scope: Element) => fieldsIn(scope).find(isEmpty) ?? null;

export const nextField = (from: Element | null) => {
    const scope = from?.closest(SCOPE);
    if (!from || !scope) return null;
    return (
        fieldsIn(scope).find(
            (field) =>
                !from.contains(field) && (from.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
        ) ?? null
    );
};

/** Like Tab: the text is selected, so typing replaces it. */
export const focusField = (field: HTMLElement | null) => {
    field?.focus();
    if (field instanceof HTMLInputElement) field.select();
};

/** Auto-advance: call after a value was picked in `from`. Waits a frame, because a pick can add or reset fields. */
export const advanceFrom = (from: Element | null) => {
    const scope = from?.closest(SCOPE);
    if (!from || !scope) return;
    const before = document.activeElement;
    requestAnimationFrame(() => {
        // Someone already went to another field in between; do not pull them back.
        if (document.activeElement !== before && document.activeElement?.matches(FIELD)) return;
        // A pick can replace the whole picker; its stand-in is then the first field.
        focusField(nextField(from.isConnected ? from : (fieldsIn(scope)[0] ?? null)));
    });
};
