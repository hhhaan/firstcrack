import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAutoRecordingJson } from './repro-input.mjs';

let replay;
async function realReplay() {
    if (replay) return replay;
    // Only trusted local source modules; no Vite config, plugins, server, or app initialization.
    const modules = new Map([
        [
            '@shared/lib/autoDetectionCapture',
            new URL('../src/shared/lib/autoDetectionCapture.ts', import.meta.url).href,
        ],
        ['@shared/lib/btFilter', new URL('../src/shared/lib/btFilter.ts', import.meta.url).href],
        // Only the preset table; the entity's index also pulls in React and Tauri code.
        ['@entities/machine', new URL('../src/entities/machine/roasterRegistry.ts', import.meta.url).href],
        ['./autoCharge', new URL('../src/features/active-roast/lib/autoCharge.ts', import.meta.url).href],
        ['./machineAutoEvent', new URL('../src/features/active-roast/lib/machineAutoEvent.ts', import.meta.url).href],
    ]);
    const hooks = registerHooks({
        resolve(specifier, context, nextResolve) {
            if (specifier === './roasterRegistry.generated.json')
                // Vite needs no attribute for JSON imports; Node does.
                return { ...nextResolve(specifier, context), importAttributes: { type: 'json' } };
            return nextResolve(modules.get(specifier) ?? specifier, context);
        },
    });
    try {
        replay = (await import('../src/features/active-roast/lib/autoDetectionReplay.ts')).replayAutoDetection;
        return replay;
    } finally {
        hooks.deregister();
    }
}

export async function main(args = process.argv.slice(2), options = {}) {
    if (args.length !== 1 || args[0].startsWith('-'))
        throw new Error('Usage: pnpm repro:auto <event-id|fc-auto-detection-v1.json>');
    const recording = await loadAutoRecordingJson(args[0], options);
    const run = await realReplay();
    const report = run(recording);
    (options.write || console.log)(JSON.stringify(report, null, 2));
    return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch(() => {
        console.error(
            'Could not replay auto-detection capture. Use pnpm repro:auto <event-id|local.json> with Node 22.18+ and project dependencies installed.',
        );
        process.exitCode = 1;
    });
}
