// @vitest-environment jsdom
import type { PlanBatchWithProgress } from '@shared/types/database.types';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { BatchCard } from './BatchCard';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const batch = {
    id: 'batch-1',
    bean_name: 'Guji',
    batch_count: 3,
    completed_sessions: 1,
    status: 'pending',
    recurrence_rule_id: 'recurrence-1',
    target_roasted_kg: 9,
    batch_size_kg: 3,
} as PlanBatchWithProgress;

const actions = {
    onMove: vi.fn(),
    onDelete: vi.fn(),
    onStart: vi.fn(),
    onComplete: vi.fn(),
    onEdit: vi.fn(),
};

describe('BatchCard recurrence badge', () => {
    it.each([
        ['FREQ=DAILY', 'daily'],
        ['FREQ=WEEKLY', 'weekly'],
        ['FREQ=WEEKLY;INTERVAL=2', 'biweekly'],
        ['FREQ=MONTHLY', 'monthly'],
        ['FREQ=YEARLY', 'repeat'],
    ])('adds a neutral leading repeat icon for %s', async (rrule, label) => {
        const container = document.createElement('div');
        const root = createRoot(container);
        await act(async () => root.render(<BatchCard batch={{ ...batch, rrule }} index={0} total={1} {...actions} />));
        const badge = [...container.querySelectorAll('span')].find(
            (el) => el.textContent === `schedule.recurrence.${label}`,
        );
        expect(badge?.classList.contains('text-secondary')).toBe(true);
        expect(badge?.firstElementChild?.tagName.toLowerCase()).toBe('svg');
        expect(badge?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
        await act(async () => root.unmount());
    });

    it('does not show a repeat icon on one-off batches', async () => {
        const container = document.createElement('div');
        const root = createRoot(container);
        await act(async () =>
            root.render(<BatchCard batch={{ ...batch, recurrence_rule_id: null }} index={0} total={1} {...actions} />),
        );
        expect(container.querySelector('.lucide-repeat-2')).toBeNull();
        expect(container.textContent).not.toContain('schedule.recurrence.');
        await act(async () => root.unmount());
    });
    it.each([
        { status: 'pending', completed: 0, label: 'pending', complete: false },
        { status: 'pending', completed: 1, label: 'inProgressWith', complete: false },
        { status: 'done', completed: 0, label: 'done', complete: true },
        { status: 'pending', completed: 3, label: 'done', complete: true },
        { status: 'skipped', completed: 0, label: 'skipped', complete: false },
    ])('adds the green completion icon only to $status / $completed batches', async (example) => {
        const container = document.createElement('div');
        const root = createRoot(container);
        await act(async () =>
            root.render(
                <BatchCard
                    batch={{ ...batch, status: example.status, completed_sessions: example.completed }}
                    index={0}
                    total={1}
                    {...actions}
                />,
            ),
        );
        const badge = [...container.querySelectorAll('span')].find(
            (el) => el.textContent === `schedule.status.${example.label}`,
        );
        expect(badge).toBeTruthy();
        expect(Boolean(badge?.querySelector('.lucide-circle-check'))).toBe(example.complete);
        if (example.complete) {
            expect(badge?.classList.contains('text-success-text')).toBe(true);
            expect(badge?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
            expect(badge?.querySelector('svg')?.getAttribute('width')).toBe('11');
        }
        await act(async () => root.unmount());
    });
});
