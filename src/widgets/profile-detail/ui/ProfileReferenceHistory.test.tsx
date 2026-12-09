// @vitest-environment jsdom
import type { ProfileReferenceBatch } from '@entities/roast-profile';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ProfileReferenceHistory } from './ProfileReferenceHistory';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const batch = (id: string, name: string) => ({ id, batch_name: name }) as ProfileReferenceBatch;

it('lists each reference newest first, ending with the original dated by the profile, and restores an earlier one', () => {
    const onRestore = vi.fn();
    const host = document.createElement('div');
    const root = createRoot(host);
    act(() =>
        root.render(
            createElement(ProfileReferenceHistory, {
                changes: [
                    { id: 3, from_session_id: 'c', to_session_id: 'b', changed_at: '2026-12-07T13:08:00Z' },
                    { id: 2, from_session_id: 'b', to_session_id: 'c', changed_at: '2026-12-07T04:10:00Z' },
                    { id: 1, from_session_id: 'gone', to_session_id: 'b', changed_at: '2026-12-07T02:30:00Z' },
                ],
                batches: [batch('b', 'Lot #3'), batch('c', 'Lot #5')],
                currentId: 'b',
                profileCreatedAt: '2026-12-01T00:12:00Z',
                disabled: false,
                onRestore,
            }),
        ),
    );
    const rows = [...host.querySelectorAll('[data-testid="profile-reference-change"]')];
    expect(rows.map((row) => row.querySelector('p')?.textContent)).toEqual([
        'Lot #3',
        'Lot #5',
        'Lot #3',
        'profiles.detail.missingBatch',
    ]);
    expect(rows[0].getAttribute('data-current')).toBe('true');
    // An older row of the current batch is not current and has nothing to restore.
    expect(rows[2].getAttribute('data-current')).toBe('false');
    expect(rows[2].querySelector('button')).toBeNull();
    expect(rows[3].querySelector('time')?.getAttribute('dateTime')).toBe('2026-12-01T00:12:00Z');
    expect(rows[3].querySelector('button')).toBeNull();
    act(() => rows[1].querySelector('button')?.click());
    expect(onRestore).toHaveBeenCalledWith(expect.objectContaining({ id: 'c' }));
    act(() => root.unmount());
});
