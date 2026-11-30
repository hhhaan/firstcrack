// @vitest-environment jsdom

import type { PlanBatchWithProgress } from '@shared/types/database.types';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PlanBatchContinueModal } from './PlanBatchContinueModal';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const batch = (id: string) =>
    ({ id, bean_name: id, batch_size_kg: 1, batch_count: 2, completed_sessions: 0 }) as PlanBatchWithProgress;
const candidates = [batch('first'), batch('second')];
const click = (testId: string) =>
    act(async () => {
        (document.querySelector(`[data-testid="${testId}"]`) as HTMLButtonElement).click();
    });

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => {
    act(() => root.unmount());
    container.remove();
});

it('starts the picked batch, and returns to the first batch after the modal closes and reopens', async () => {
    const onStartNext = vi.fn().mockResolvedValue(undefined);
    const render = (show: boolean) =>
        act(() =>
            root.render(createElement(PlanBatchContinueModal, { show, candidates, onStartNext, onDismiss: vi.fn() })),
        );
    render(true);
    await click('plan-batch-candidate-second');
    await click('plan-batch-continue');
    expect(onStartNext).toHaveBeenLastCalledWith(candidates[1]);

    render(false);
    render(true);
    await click('plan-batch-continue');
    expect(onStartNext).toHaveBeenLastCalledWith(candidates[0]);
});
