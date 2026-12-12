// @vitest-environment jsdom
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { TitleCell } from './HistoryInlineCells';

const mutateAsync = vi.fn(async () => undefined);
vi.mock('@shared/lib/features', async (original) => ({
    ...(await original<typeof import('@shared/lib/features')>()),
    useWriteAccess: () => true,
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ workspaceOwnerId: 'owner', isWorkspaceReady: true }),
}));
vi.mock('@entities/roast', () => ({
    useUpdateRoastSession: () => ({ mutateAsync }),
    useSetRoastLevel: () => ({ mutate: vi.fn(), isPending: false }),
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('edits the title in the cell without opening the row, Enter saves', async () => {
    const session = { id: 's1', user_id: 'owner', batch_name: 'Old' } as unknown as RoastSessionWithRelations;
    const onRowClick = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(createElement('div', { onClick: onRowClick }, createElement(TitleCell, { session }))));

    act(() => host.querySelector('button')?.click());
    expect(onRowClick).not.toHaveBeenCalled();
    const input = host.querySelector('input');
    expect(input?.value).toBe('Old');

    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    act(() => {
        setValue?.call(input, 'New');
        input?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
        input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        input?.blur();
    });
    expect(mutateAsync).toHaveBeenCalledWith({ id: 's1', batch_name: 'New' });
    expect(host.querySelector('input')).toBeNull();
    act(() => root.unmount());
    host.remove();
});
