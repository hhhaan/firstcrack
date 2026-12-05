import { describe, expect, it } from 'vitest';
import { OPENAPI_SPEC } from './openapi.ts';
import { ROUTE_TEMPLATES, resolveRoute } from './routes.ts';

const paths = OPENAPI_SPEC.paths as Record<string, Record<string, unknown>>;
const components = OPENAPI_SPEC.components as unknown as Record<string, Record<string, unknown>>;

describe('OpenAPI document', () => {
    it('documents exactly the router path list', () => {
        expect(Object.keys(paths).sort()).toEqual([...ROUTE_TEMPLATES].sort());
    });

    it('has every documented path served by the router', () => {
        for (const template of Object.keys(paths)) {
            const path = template.replace('{id}', '7f2e91c4-1111-4111-8111-111111111111');
            const query = new URLSearchParams(template === '/v1/plans' ? { from: '2026-12-01', to: '2026-12-07' } : {});
            const route = resolveRoute(path, query);
            expect(route, template).not.toHaveProperty('error');
        }
    });

    it('declares GET only', () => {
        for (const item of Object.values(paths)) expect(Object.keys(item)).toEqual(['get']);
    });

    it('resolves every component reference', () => {
        const refs = JSON.stringify(OPENAPI_SPEC).match(/"#\/components\/[^"]+"/g) ?? [];
        expect(refs.length).toBeGreaterThan(0);
        for (const ref of refs) {
            const [, , group, name] = ref.slice(1, -1).split('/');
            expect(components[group]?.[name], ref).toBeDefined();
        }
    });
});
