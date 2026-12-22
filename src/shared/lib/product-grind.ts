/** Stable grind keys, the same list as the `products_grind_check` constraint. Labels: `orders.product.grindOption.*`. */
export const PRODUCT_GRINDS = [
    'whole_bean',
    'espresso',
    'moka_pot',
    'hand_drip',
    'drip_machine',
    'french_press',
    'cold_brew',
] as const;

export type ProductGrind = (typeof PRODUCT_GRINDS)[number];

/** i18n key for a stored grind; unknown or missing values read as "not specified", never as whole bean. */
export const grindLabelKey = (grind: string | null | undefined): string =>
    (PRODUCT_GRINDS as readonly unknown[]).includes(grind)
        ? `orders.product.grindOption.${grind}`
        : 'orders.product.grindNone';
