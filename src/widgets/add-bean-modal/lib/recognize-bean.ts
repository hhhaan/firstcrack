import {
    COMMON_ORIGINS,
    COMMON_PROCESSES,
    REGIONS_BY_ORIGIN,
    VARIETIES_BY_ORIGIN,
} from '@entities/bean/lib/coffee-origins';
import { foldText } from '@shared/lib/fold-text';

/** The parts of a bean that its name usually spells out. */
export type BeanTraits = { origin: string; region: string; process: string; variety: string };

export const ALL_VARIETIES = [...new Set(Object.values(VARIETIES_BY_ORIGIN).flat())];

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** "Gesha (Geisha)" and "Thermic / Thermal Shock" also match by either half. */
const spellings = (value: string) =>
    [value, ...value.split(/[()/]/)].map((part) => foldText(part.trim())).filter(Boolean);

/** The value whose longest spelling appears in `name` as whole words, or ''. */
const findIn = (name: string, values: readonly string[]): string => {
    const text = foldText(name);
    let best = { value: '', length: 0 };
    for (const value of values) {
        for (const spelling of spellings(value)) {
            if (spelling.length <= best.length) continue;
            if (new RegExp(`(^|[^a-z0-9])${escapeRegExp(spelling)}($|[^a-z0-9])`).test(text)) {
                best = { value, length: spelling.length };
            }
        }
    }
    return best.value;
};

/** Reads origin, region, process and variety out of a bean name. '' where the name does not say. */
export const recognizeBean = (name: string): BeanTraits => {
    const named = findIn(name, COMMON_ORIGINS);
    const region = findIn(name, named ? REGIONS_BY_ORIGIN[named] : Object.values(REGIONS_BY_ORIGIN).flat());
    const origin = named || (region && COMMON_ORIGINS.find((o) => REGIONS_BY_ORIGIN[o].includes(region))) || '';
    return {
        origin,
        region,
        process: findIn(name, COMMON_PROCESSES),
        // "Colombia" is also a variety; next to the country it means the country.
        variety: findIn(
            name,
            ALL_VARIETIES.filter((variety) => variety !== origin),
        ),
    };
};

/** Name for a bean described by its fields first. */
export const nameFromTraits = ({ origin, region, variety, process }: BeanTraits): string =>
    [origin, region, variety, process]
        .map((part) => part.trim())
        .filter(Boolean)
        .join(' ');
