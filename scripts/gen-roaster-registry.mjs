/**
 * Writes the app's copy of the roaster presets from the sidecar registry.
 *   source: src-tauri/sidecar/roaster_registry.py (the only file to edit)
 *   output: src/entities/machine/roasterRegistry.generated.json
 *
 * Usage: node scripts/gen-roaster-registry.mjs          (pnpm gen:registry)
 *        node scripts/gen-roaster-registry.mjs --check  (pnpm check:registry; fails when the output is stale)
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SIDECAR_DIR = join(root, 'src-tauri/sidecar');
const OUT_PATH = join(root, 'src/entities/machine/roasterRegistry.generated.json');

/** Address and write maps the UI never reads; they stay in the sidecar. */
const SIDECAR_ONLY_PARAMS = new Set([
    'write_map',
    'channels',
    'modbus_registers',
    'channel_nodes',
    'word_order',
    'path',
    'superseded_bt',
    'control_session',
    'temperature_unit_bit',
    'connect_writes',
    'disconnect_writes',
    'watchdog',
    'version_channels',
    'fetch_max_blocks',
    'analog_channels',
    'channel_scales',
    'ws_path',
]);

function pythonBin() {
    for (const p of [join(SIDECAR_DIR, '.venv/bin/python'), join(SIDECAR_DIR, '.venv/Scripts/python.exe')]) {
        if (existsSync(p)) return p;
    }
    return 'python3';
}

function loadPython() {
    const code = [
        'import json, sys',
        `sys.path.insert(0, ${JSON.stringify(SIDECAR_DIR)})`,
        'import roaster_registry as r',
        'print(json.dumps({"registry": r.ROASTER_REGISTRY, "form": r.PROTOCOL_FORM_FIELDS}))',
    ].join('\n');
    return JSON.parse(execFileSync(pythonBin(), ['-c', code], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
}

/**
 * BT/ET addresses the machine form pre-fills for a supported preset, read from
 * the same channel the sidecar polls. The form sends them back on connect and
 * manager._merge_connect_params overwrites every channel of that role, so S7
 * channels sharing a role must agree.
 */
function addressDefaults(key, preset) {
    if (key.startsWith('custom_')) return {};
    const params = preset.default_params ?? {};
    const out = {};
    for (const [prefix, role] of [
        ['bt', 'BT'],
        ['et', 'ET'],
    ]) {
        if (preset.protocol === 'modbus') {
            const channel = params.modbus_registers?.[role];
            if (channel && typeof channel === 'object') out[`${prefix}_register`] = channel.register;
        } else if (preset.protocol === 's7') {
            const channels = (params.channels ?? []).filter((ch) => ch?.role === role);
            if (!channels.length) continue;
            const [first] = channels;
            if (channels.some((ch) => ch.db !== first.db || ch.offset !== first.offset)) {
                throw new Error(`${key}: ${role} channels disagree on db/offset; the form can hold only one`);
            }
            out[`${prefix}_db`] = first.db;
            out[`${prefix}_offset`] = first.offset;
        }
    }
    return out;
}

function build(py) {
    const registry = {};
    for (const [key, preset] of Object.entries(py.registry)) {
        const params = Object.fromEntries(
            Object.entries(preset.default_params ?? {}).filter(
                ([name]) =>
                    !SIDECAR_ONLY_PARAMS.has(name) &&
                    // A virtual PLC keeps its real preset's addresses and host in the sidecar.
                    !(
                        name === 'device_params' &&
                        preset.protocol === 'virtual' &&
                        preset.default_params.emulates === 'modbus'
                    ),
            ),
        );
        registry[key] = {
            display_name: preset.display_name,
            brand: preset.brand,
            models: preset.models,
            protocol: preset.protocol,
            capabilities: preset.capabilities ?? [],
            default_params: { ...params, ...addressDefaults(key, preset) },
            // Absent unless the preset declares them.
            door_control: preset.door_control,
            auto_bit: preset.auto_bit,
        };
    }
    // Python picks the serial port hint by host OS; the app sets its own (roasterRegistry.ts).
    const formFields = Object.fromEntries(
        Object.entries(py.form).map(([protocol, fields]) => [
            protocol,
            fields.map(({ placeholder, ...field }) =>
                field.key === 'comport' || placeholder === undefined ? field : { ...field, placeholder },
            ),
        ]),
    );
    return { registry, form_fields: formFields };
}

const text = `${JSON.stringify(build(loadPython()), null, 2)}\n`;

if (process.argv.includes('--check')) {
    const current = existsSync(OUT_PATH) ? readFileSync(OUT_PATH, 'utf8') : '';
    if (current !== text) {
        process.stderr.write(
            'roasterRegistry.generated.json is out of date with src-tauri/sidecar/roaster_registry.py.\n' +
                'Run `pnpm gen:registry` and commit the result.\n',
        );
        process.exit(1);
    }
    process.stdout.write('roaster registry: generated copy is up to date\n');
} else {
    writeFileSync(OUT_PATH, text);
    process.stdout.write(`wrote ${OUT_PATH}\n`);
}
