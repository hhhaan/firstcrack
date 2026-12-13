// @vitest-environment jsdom

import en from '@shared/i18n/locales/en.json';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { History } from './History';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({ owner: 'owner', ready: true, canWrite: true, busy: null as string | null }));
vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ workspaceOwnerId: mocks.owner, isWorkspaceReady: mocks.ready }),
}));
vi.mock('@entities/roast', () => ({
    useDeleteRoastSession: () => ({ mutateAsync: vi.fn() }),
    useRefreshRoastSessions: () => vi.fn(),
    useRoastSession: () => ({ data: null, isLoading: false, isSuccess: false, isError: false, error: null }),
    useRoastSessionFilterMeta: () => ({ data: [] }),
    useRoastSessions: () => ({ data: [], isLoading: false, isError: false }),
    useRoastSessionsPaginated: () => ({ data: { data: [], total: 0 }, isLoading: false, isError: false }),
}));
vi.mock('@entities/roast-profile', () => ({
    useCreateRoastProfile: () => ({ mutateAsync: vi.fn() }),
    useRoastProfiles: () => ({ data: [], isSuccess: true }),
    useSetProfileReference: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@features/export-xlsx', () => ({ useExportXlsx: () => ({ exportSessions: vi.fn(), exporting: false }) }));
vi.mock('@widgets/new-profile-modal', () => ({ NewProfileModal: () => null }));
vi.mock('@widgets/session-compare/ui/SessionCompareModal', () => ({ SessionCompareModal: () => null }));
vi.mock('./ui/HistorySessionDetail', () => ({ HistorySessionDetail: () => null }));
vi.mock('./ui/HistoryTable', () => ({ HistoryTable: () => null }));
vi.mock('@features/import-cropster/model/useCropsterImport', () => ({
    useCropsterImport: () => ({
        rows: [],
        fileFailures: [],
        busy: mocks.busy,
        readFiles: vi.fn(),
        importRows: vi.fn(),
        matches: { data: [], isError: false, isFetching: false },
    }),
}));
vi.mock('@shared/lib/features', async (original) => ({
    ...(await original<typeof import('@shared/lib/features')>()),
    useWriteAccess: () => mocks.canWrite,
}));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string) =>
            key
                .split('.')
                .reduce<unknown>(
                    (value, part) =>
                        value && typeof value === 'object' ? (value as Record<string, unknown>)[part] : undefined,
                    en,
                ) ?? key,
    }),
}));

let root: Root;
let host: HTMLDivElement;
beforeEach(async () => {
    mocks.owner = 'owner';
    mocks.ready = true;
    mocks.canWrite = true;
    mocks.busy = null;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root.render(createElement(History)));
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
});
const button = (text: string) => {
    const result = Array.from(document.querySelectorAll('button')).find((item) => item.textContent?.trim() === text);
    if (!result) throw new Error(`Missing button: ${text}`);
    return result;
};
const click = (text: string) => act(() => button(text).click());
const rerender = () => act(() => root.render(createElement(History)));

it('opens the source chooser from the generic toolbar, then Cropster, with back and close', () => {
    expect(host.textContent).not.toContain('Import from Cropster');
    click('Import');
    const chooser = document.querySelector('[role="dialog"]');
    expect(chooser?.querySelector('h2')?.textContent).toBe('Import');
    expect(chooser?.querySelectorAll('input[type="file"]')).toHaveLength(0);
    const source = button('CropsterExcel files exported from Cropster (.xls)');
    act(() => source.click());
    expect(document.querySelector('[role="dialog"] h2')?.textContent).toBe('Import from Cropster');
    expect(document.querySelector('input[type="file"]')?.getAttribute('accept')).toBe('.xls');
    click('Back');
    expect(document.querySelector('[role="dialog"] h2')?.textContent).toBe('Import');
    click('Close');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it('disables entry until ready and closes the flow when the workspace changes', () => {
    mocks.ready = false;
    rerender();
    expect(button('Import').disabled).toBe(true);
    mocks.ready = true;
    rerender();
    click('Import');
    mocks.owner = 'other';
    rerender();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    mocks.owner = 'owner';
    rerender();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    mocks.owner = '';
    rerender();
    expect(button('Import').disabled).toBe(true);
});

it('retains read-only import protection and prevents going back during import', () => {
    mocks.canWrite = false;
    click('Import');
    click('CropsterExcel files exported from Cropster (.xls)');
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(en.history.edit.readOnly);
    mocks.busy = 'importing';
    rerender();
    expect(button('Back').disabled).toBe(true);
    expect(button('Close').disabled).toBe(true);
});
