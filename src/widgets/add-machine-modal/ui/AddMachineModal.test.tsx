// @vitest-environment jsdom

import { type Machine, ROASTER_REGISTRY } from '@entities/machine';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { AddMachineModal } from './AddMachineModal';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const io = vi.hoisted(() => ({ connect: vi.fn(), disconnect: vi.fn(), temperatures: vi.fn() }));
vi.mock('@shared/lib/sidecar', () => ({
    sidecar: {
        getSerialPorts: async () => [],
        connect: io.connect,
        disconnect: io.disconnect,
        getTemperatures: io.temperatures,
    },
}));
vi.mock('@shared/lib/features', () => ({
    FEATURE: { customMachineControl: 'customMachineControl' },
    useFeature: () => true,
}));
vi.mock('@shared/lib/features/useAccountPlan', () => ({ useAccountPlan: () => 'enterprise' }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

it('offers one Loring preset, four shared segments, and IP/search alongside a compact port', async () => {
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
        expect(buttons.map((button) => button.getAttribute('data-state'))).not.toContain('on');
        expect(group?.classList.contains('bg-surface')).toBe(true);
        const label = [...document.querySelectorAll('label')].find((item) => item.textContent === 'IP Address');
        const input = document.getElementById(label?.htmlFor ?? '') as HTMLInputElement;
        expect(input.value).toBe('');
        const portLabel = [...document.querySelectorAll('label')].find((item) => item.textContent === 'Port');
        expect(label?.parentElement?.parentElement).toBe(portLabel?.parentElement?.parentElement);
        expect(label?.parentElement?.parentElement?.className).toContain('82px');
        await act(async () => buttons[1].click());
        expect(input.value).toBe('192.168.1.199');
        expect(input.getAttribute('aria-describedby')).toBeTruthy();
    } finally {
        await act(async () => root.unmount());
    }
});

it.each([false, true])(
    'keeps one cancel/submit pair through real test states and retains the tested connection (edit=%s)',
    async (isEdit) => {
        vi.clearAllMocks();
        const root = createRoot(document.createElement('div'));
        const def = ROASTER_REGISTRY.loring_smart_roast_auto;
        const editing: Machine = {
            id: 'legacy-auto',
            name: def.display_name,
            roasterKey: 'loring_smart_roast_auto',
            displayName: def.display_name,
            brand: def.brand,
            models: def.models,
            protocol: def.protocol,
            connectionParams: { mode: 'tcp', host: '10.0.0.9', port: 502 },
            capabilities: def.capabilities,
            createdAt: '2026-12-12T00:00:00Z',
        };
        const onClose = vi.fn();
        const onAdd = vi.fn();
        const onEdit = vi.fn().mockResolvedValue(undefined);
        const button = (text: string) => {
            const found = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
                (item) => item.textContent === text,
            );
            if (!found) throw new Error(`Missing button: ${text}`);
            return found;
        };
        const primaryLabel = isEdit ? 'addMachine.save' : 'machines.addMachine';
        try {
            await act(async () =>
                root.render(
                    createElement(AddMachineModal, {
                        open: true,
                        onClose,
                        onAdd,
                        onEdit,
                        editing: isEdit ? editing : undefined,
                    }),
                ),
            );
            if (!isEdit) {
                const preset = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
                    (item) => item.textContent === 'Loring Smart Roast',
                );
                if (!preset) throw new Error('Missing Loring preset');
                await act(async () => preset.click());
                await act(async () => button('S15').click());
            }
            const footer = button(primaryLabel).parentElement;
            if (!footer) throw new Error('Missing footer');
            const expectActions = () =>
                expect([...footer.querySelectorAll('button')].map((item) => item.textContent)).toEqual([
                    'common.cancel',
                    primaryLabel,
                ]);
            expectActions();
            const testButton = button('addMachine.testConnection');
            expect(testButton.closest('section')?.getAttribute('aria-label')).toBe('addMachine.connectionSettings');

            io.connect.mockResolvedValueOnce({ connected: false, error: 'No device' });
            await act(async () => testButton.click());
            expect(document.querySelector('[role="status"]')?.textContent).toBe('No device');
            expectActions();

            let finish!: (value: { connected: boolean }) => void;
            io.connect.mockReturnValueOnce(
                new Promise((resolve) => {
                    finish = resolve;
                }),
            );
            io.temperatures.mockResolvedValueOnce({ bt: 182 });
            await act(async () => testButton.click());
            expect(button(primaryLabel).disabled).toBe(true);
            expectActions();
            await act(async () => finish({ connected: true }));
            expect(document.querySelector('[role="status"]')?.textContent).toBe('addMachine.connectedWithBt');
            expectActions();
            expect(button(primaryLabel).classList.contains('bg-action')).toBe(true);
            await act(async () => button(primaryLabel).click());
            expect(onClose).toHaveBeenCalledOnce();
            expect(io.disconnect).not.toHaveBeenCalled();
            if (isEdit) {
                expect(onEdit).toHaveBeenCalledWith(
                    editing.id,
                    expect.objectContaining({ host: '10.0.0.9' }),
                    true,
                    undefined,
                );
            } else {
                expect(onAdd).toHaveBeenCalledOnce();
                expect(onAdd.mock.calls[0][3].id).toBe(io.connect.mock.calls[1][2]);
            }
        } finally {
            await act(async () => root.unmount());
        }
    },
);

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
