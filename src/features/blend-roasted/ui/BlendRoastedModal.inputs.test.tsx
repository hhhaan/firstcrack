// @vitest-environment jsdom
import { act, type ReactNode, type SelectHTMLAttributes } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BlendRoastedModal } from './BlendRoastedModal';

const { blendRoasted, blends } = vi.hoisted(() => ({
    blendRoasted: vi.fn(),
    blends: [
        {
            id: 'blend',
            name: 'House',
            archived_at: null,
            blend_components: [
                { bean_id: 'bean-a', ratio_pct: 60, beans: { name: 'A' } },
                { bean_id: 'bean-b', ratio_pct: 40, beans: { name: 'B' } },
            ],
        },
    ],
}));
vi.mock('@entities/blend', () => ({ useBlends: () => ({ data: blends }) }));
vi.mock('@entities/organization', () => ({ useActiveWorkspace: () => ({ workspaceOwnerId: 'owner' }) }));
vi.mock('@entities/roasted-stock-event', () => ({ useRoastedStock: () => ({ data: {} }) }));
vi.mock('../model/useBlendRoasted', () => ({ useBlendRoasted: () => ({ blendRoasted, isPending: false }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@shared/ui/FormSelect', () => ({
    FormSelect: (props: SelectHTMLAttributes<HTMLSelectElement>) => <select {...props} />,
}));
vi.mock('@shared/ui/modal-shell/ModalShell', () => ({
    ModalShell: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);

describe('measured bulk blend inputs', () => {
    let host: HTMLDivElement;
    let root: ReturnType<typeof createRoot>;

    beforeEach(() => {
        blendRoasted.mockReset().mockResolvedValue(undefined);
        host = document.createElement('div');
        document.body.append(host);
        root = createRoot(host);
        act(() => root.render(<BlendRoastedModal open onClose={() => {}} />));
        const select = host.querySelector('select') as HTMLSelectElement;
        act(() => {
            select.value = 'blend';
            select.dispatchEvent(new Event('change', { bubbles: true }));
        });
    });

    afterEach(() => {
        act(() => root.unmount());
        host.remove();
    });

    const numberInputs = () => [...host.querySelectorAll<HTMLInputElement>('input[type="number"]')];
    const change = (input: HTMLInputElement, value: string) => {
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
    };

    it('submits weighed component amounts after the actual output is edited', async () => {
        const [, first, second, output] = numberInputs();
        change(first, '2800');
        change(second, '1800');
        expect([first.value, second.value]).toEqual(['2800', '1800']);

        change(output, '4500');
        const submit = [...host.querySelectorAll('button')].find(
            (button) => button.textContent === 'inventory.blending.submit',
        );
        expect(submit).toBeTruthy();
        await act(async () => submit?.click());

        expect(blendRoasted).toHaveBeenCalledWith({
            blendId: 'blend',
            inputs: [
                { beanId: 'bean-a', grams: 2800 },
                { beanId: 'bean-b', grams: 1800 },
            ],
            outputGrams: 4500,
            note: undefined,
        });
    });

    it('still refills the recipe for a new target without replacing a measured output', () => {
        const [target, , , output] = numberInputs();
        change(output, '4500');
        change(target, '6000');
        expect(numberInputs().map((input) => input.value)).toEqual(['6000', '3600', '2400', '4500']);
    });

    it('keeps untouched output in step with the target', () => {
        change(numberInputs()[0], '6000');
        expect(numberInputs().map((input) => input.value)).toEqual(['6000', '3600', '2400', '6000']);
    });
});
