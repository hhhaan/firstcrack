import generated from './roasterRegistry.generated.json';
import type { RoasterDef, RoastersResponse } from './types';

// Presets come from src-tauri/sidecar/roaster_registry.py. Edit that file, then run `pnpm gen:registry`.

/** Python picks the hint by host OS; the app shows one fixed hint. */
const COMPORT_PLACEHOLDER = '/dev/cu.usbserial-XXXX';

type FormFields = RoasterDef['form_fields'];
type GeneratedRegistry = {
    registry: Record<string, Omit<RoasterDef, 'form_fields'>>;
    form_fields: Record<string, FormFields>;
};
const { registry, form_fields } = generated as GeneratedRegistry;

export const PROTOCOL_FORM_FIELDS: Record<string, FormFields> = Object.fromEntries(
    Object.entries(form_fields).map(([protocol, fields]) => [
        protocol,
        fields.map((field) => (field.key === 'comport' ? { ...field, placeholder: COMPORT_PLACEHOLDER } : field)),
    ]),
);

export const ROASTER_REGISTRY: RoastersResponse = Object.fromEntries(
    Object.entries(registry).map(([key, entry]) => [
        key,
        { ...entry, form_fields: PROTOCOL_FORM_FIELDS[entry.protocol] ?? [] } satisfies RoasterDef,
    ]),
);
