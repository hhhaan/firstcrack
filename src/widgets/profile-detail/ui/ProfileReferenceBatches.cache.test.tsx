// @vitest-environment jsdom

import { profileHeaterEvents, type RoastProfileWithSource } from '@entities/roast-profile';
import { roastProfileApi } from '@entities/roast-profile/api';
import { roastProfileKeys } from '@entities/roast-profile/queries';
import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { profilePreviewBatches, profilePreviewReference } from '../lib/profile-preview-fixtures';
import { ProfileReferenceBatches } from './ProfileReferenceBatches';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock('@entities/organization', () => ({ useActiveWorkspace: () => ({ workspaceOwnerId: 'owner' }) }));
vi.mock('@entities/roast-profile', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@entities/roast-profile')>();
    return {
        ...actual,
        useProfileReferenceBatches: () => ({
            data: profilePreviewBatches.map((batch) => ({
                ...batch,
                bbp_tsv_path: `curves/${batch.id}-bbp.tsv`,
                bbp_seconds: 90,
                duration_seconds: 640,
                heater_events: [{ heater: batch.id === 's4' ? 8 : 3 }],
            })),
        }),
        useProfileReferenceChanges: () => ({
            data: [{ id: 1, from_session_id: 's4', to_session_id: 's3', changed_at: '2026-12-07T04:10:00Z' }],
        }),
    };
});
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

it.each(['set', 'restore'])(
    '%s caches the saved batch and its curve/heat while the list refresh waits',
    async (action) => {
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
        const initial: RoastProfileWithSource = {
            ...profilePreviewReference,
            drop_temp_celsius: 196,
            duration_sec: 725,
            heater_events: [{ heater: 4 }],
            source_session: {
                tsv_path: 'curves/s3.tsv',
                bbp_tsv_path: 'curves/s3-bbp.tsv',
                events: null,
                heater_events: [{ heater: 3 }],
            },
        };
        const key = roastProfileKeys.all('owner');
        qc.setQueryData(key, [initial]);
        const refresh = vi.fn(() => new Promise<RoastProfileWithSource[]>(() => {}));
        const observer = new QueryObserver(qc, { queryKey: key, queryFn: refresh, staleTime: Infinity });
        const unsubscribe = observer.subscribe(() => {});
        let resolveSave!: (updated: RoastProfileWithSource) => void;
        const save = vi.spyOn(roastProfileApi, 'setReferenceSession').mockImplementation(
            () =>
                new Promise((resolve) => {
                    resolveSave = resolve;
                }),
        );
        const host = document.createElement('div');
        document.body.appendChild(host);
        const root = createRoot(host);
        try {
            await act(async () => {
                root.render(
                    createElement(
                        QueryClientProvider,
                        { client: qc },
                        createElement(ProfileReferenceBatches, {
                            profileId: 'p1',
                            sourceSessionId: 's3',
                            profileCreatedAt: '2026-12-01T00:00:00Z',
                            previewSessionId: 's3',
                            onPreviewSession: vi.fn(),
                        }),
                    ),
                );
            });
            if (action === 'restore') {
                act(() => host.querySelectorAll<HTMLButtonElement>('[role="radio"]')[1]?.click());
            }
            const selector =
                action === 'restore'
                    ? '[data-testid="profile-reference-change"]:last-child button'
                    : '[data-testid="profile-reference-set"]';
            await act(async () => host.querySelector<HTMLButtonElement>(selector)?.click());
            expect(save).toHaveBeenCalledExactlyOnceWith('p1', 's4');
            expect(qc.getQueryData(key)).toEqual([initial]);
            await act(async () => resolveSave({ ...initial, source_session_id: 's4' }));

            const cached = qc.getQueryData<RoastProfileWithSource[]>(key)?.[0];
            expect(cached).toMatchObject({
                source_session_id: 's4',
                drop_temp_celsius: 196,
                duration_sec: 725,
                heater_events: [{ heater: 4 }],
                source_session: {
                    tsv_path: 'curves/s4.tsv',
                    bbp_tsv_path: 'curves/s4-bbp.tsv',
                    bbp_seconds: 90,
                    events: null,
                    heater_events: [{ heater: 8 }],
                    duration_seconds: 640,
                },
            });
            expect(profileHeaterEvents(cached)).toEqual([{ heater: 8 }]);
            expect(refresh).toHaveBeenCalledOnce();
            expect(qc.getQueryState(key)?.fetchStatus).toBe('fetching');
        } finally {
            await act(async () => root.unmount());
            host.remove();
            unsubscribe();
            qc.clear();
            save.mockRestore();
        }
    },
);
