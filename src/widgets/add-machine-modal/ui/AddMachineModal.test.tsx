// @vitest-environment jsdom

import { type Machine, ROASTER_REGISTRY } from '@entities/machine';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { AddMachineModal } from './AddMachineModal';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.mock('@shared/lib/sidecar', () => ({ sidecar: { getSerialPorts: async () => [] } }));
vi.mock('@shared/lib/features', () => ({
    FEATURE: { customMachineControl: 'customMachineControl' },
    useFeature: () => true,
}));
vi.mock('@shared/lib/features/useAccountPlan', () => ({ useAccountPlan: () => 'enterprise' }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

it('offers one Loring preset, exposes four models, and gives the editable IP the full row', async () => {
    const root = createRoot(document.createElement('div'));
    try {
        await act(async () =>
            root.render(createElement(AddMachineModal, { open: true, onClose: vi.fn(), onAdd: vi.fn() })),
        );
        const options = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')];
        const loring = options.filter((option) => option.textContent?.includes('Loring'));
        expect(loring.map((option) => option.textContent)).toEqual(['Loring Smart Roast']);
        await act(async () => loring[0].click());
        const group = document.querySelector('[aria-label="addMachine.loringModel"]');
        const buttons = [...(group?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
        expect(buttons.map((button) => button.textContent)).toEqual(['S7', 'S15', 'S35', 'S70']);
        expect(buttons[0].getAttribute('data-state')).toBe('on');
        const label = [...document.querySelectorAll('label')].find((item) => item.textContent === 'IP Address');
        const input = document.getElementById(label?.htmlFor ?? '') as HTMLInputElement;
        expect(input.value).toBe('192.168.1.69');
        expect(label?.parentElement?.classList.contains('col-span-2')).toBe(true);
        expect(input.getAttribute('aria-describedby')).toBeTruthy();
        await act(async () => buttons[1].click());
        expect(input.value).toBe('192.168.1.199');
    } finally {
        await act(async () => root.unmount());
    }
});

it('keeps the legacy Auto label editable without assuming a model from its shared IP', async () => {
    const root = createRoot(document.createElement('div'));
    const def = ROASTER_REGISTRY.loring_smart_roast_auto;
    const editing: Machine = {
        id: 'old-auto',
        name: def.display_name,
        roasterKey: 'loring_smart_roast_auto',
        displayName: def.display_name,
        brand: def.brand,
        models: def.models,
        protocol: def.protocol,
        connectionParams: { host: '192.168.1.199', mode: 'tcp', port: 502 },
        capabilities: def.capabilities,
        createdAt: '2026-12-12T00:00:00Z',
    };
    try {
        await act(async () =>
            root.render(createElement(AddMachineModal, { open: true, onClose: vi.fn(), onAdd: vi.fn(), editing })),
        );
        expect(document.body.textContent).toContain('Loring Smart Roast Auto');
        const group = document.querySelector('[aria-label="addMachine.loringModel"]');
        expect(group?.querySelector('[data-state="on"]')).toBeNull();
    } finally {
        await act(async () => root.unmount());
    }
});
