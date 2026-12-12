// @vitest-environment jsdom

import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SummaryMetaEditor } from './SummaryMetaEditor';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { updateBean, updateSession, setRoastLevel, stockRecorded, planWritable } = vi.hoisted(() => ({
    planWritable: { value: true },
    updateBean: vi.fn(async () => ({ id: 'bean-1' })),
    updateSession: vi.fn(async () => ({ id: 's1' })),
    setRoastLevel: vi.fn(async () => undefined),
    stockRecorded: { value: false },
}));

vi.mock('@shared/lib/features', async (original) => ({
    ...(await original<typeof import('@shared/lib/features')>()),
    useWriteAccess: () => planWritable.value,
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@features/update-roast-bean-origin', () => ({
    useUpdateRoastBeanOrigin: () => ({ mutateAsync: updateBean, isPending: false }),
}));
vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ workspaceOwnerId: 'owner', isWorkspaceReady: true }),
}));
vi.mock('@entities/bean', () => ({
    useBeans: () => ({
        data: [
            { id: 'bean-1', name: 'Aricha' },
            { id: 'bean-2', name: 'Kenya Nyeri' },
        ],
    }),
    useUpdateBean: () => ({ mutateAsync: updateBean, isPending: false }),
}));
vi.mock('@entities/blend', () => ({
    useBlends: () => ({ data: [{ id: 'blend-1', name: 'House blend' }] }),
}));
vi.mock('@shared/store/auth', () => ({
    useAuthStore: (selector: (state: unknown) => unknown) => selector({ user: { id: 'owner' } }),
}));
vi.mock('@shared/store/catalog-visibility', () => ({
    useCatalogVisibility: () => ({ hidden: new Set<string>(), setHidden: vi.fn() }),
}));
vi.mock('@entities/roast-profile', () => ({
    useRoastProfiles: () => ({ data: [{ id: 'p1', name: 'Washed' }] }),
}));
vi.mock('@entities/roast', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@entities/roast')>();
    return {
        ...actual,
        useRoastStockRecorded: () => ({ data: stockRecorded.value, isPending: false }),
        useUpdateRoastSession: () => ({ mutateAsync: updateSession, isPending: false }),
        useSetRoastLevel: () => ({ mutateAsync: setRoastLevel, isPending: false }),
    };
});

const session = {
    id: 's1',
    user_id: 'owner',
    bean_id: 'bean-1',
    profile_id: null,
    roast_level: null,
    weight_grams: 1000,
    output_weight_grams: null,
    beans: { name: 'Aricha', origin: 'Ethiopia', region: null, variety: null, process: null, farm: null },
    roast_profiles: null,
} as RoastSessionWithRelations;

describe('SummaryMetaEditor', () => {
    it('selects a pre-roast blend with its blend identifier and reloads its name', async () => {
        await render({ ...session, batch_name: 'Batch C' });
        await pickBean('House blend');
        expect(updateSession).toHaveBeenCalledWith({ id: 's1', bean_id: null, blend_id: 'blend-1', bean_label: null });
        await act(async () =>
            root.render(
                createElement(SummaryMetaEditor, {
                    session: {
                        ...session,
                        bean_id: null,
                        blend_id: 'blend-1',
                        beans: null,
                        blends: { name: 'House blend' },
                    },
                }),
            ),
        );
        expect(beanInput().value).toBe('House blend');
        expect(host.querySelector('[data-testid="history-origin"]')).toBeNull();
    });

    it('switches a blend back to a single bean while retaining the batch title', async () => {
        await render({
            ...session,
            batch_name: null,
            bean_id: null,
            blend_id: 'blend-1',
            beans: null,
            blends: { name: 'House blend' },
        });
        await pickBean('Kenya Nyeri');
        expect(updateSession).toHaveBeenCalledWith({
            id: 's1',
            bean_id: 'bean-2',
            blend_id: null,
            bean_label: null,
            batch_name: 'House blend',
        });
    });

    it('locks the blend source when stock has already moved', async () => {
        stockRecorded.value = true;
        await render({ ...session, bean_id: null, blend_id: 'blend-1', beans: null, blends: { name: 'House blend' } });
        expect(beanInput().value).toBe('House blend');
        expect(beanInput().disabled).toBe(true);
        expect(updateSession).not.toHaveBeenCalled();
    });
    let host: HTMLDivElement;
    let root: Root;

    afterEach(() => {
        act(() => root?.unmount());
        host?.remove();
        stockRecorded.value = false;
        planWritable.value = true;
        updateBean.mockClear();
        updateSession.mockClear();
        setRoastLevel.mockClear();
    });

    const render = async (value: RoastSessionWithRelations = session) => {
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        await act(async () => {
            root.render(createElement(SummaryMetaEditor, { session: value }));
        });
    };

    const setControl = async (testId: string, value: string) => {
        const el = host.querySelector(`[data-testid="${testId}"]`) as HTMLElement;
        if (el.getAttribute('role') === 'combobox') {
            Element.prototype.scrollIntoView = () => {};
            await act(async () => {
                el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });
            const option = document.querySelector(`[role="option"][data-value="${value}"]`);
            await act(async () => {
                option?.dispatchEvent(
                    new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, pointerType: 'mouse' }),
                );
                option?.dispatchEvent(
                    new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1, pointerType: 'mouse' }),
                );
            });
            return el;
        }
        const input = el as HTMLInputElement;
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        await act(async () => {
            setValue?.call(input, value);
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        return input;
    };

    const beanInput = () => host.querySelector('[data-testid="history-bean"] input') as HTMLInputElement;

    const pickBean = async (name: string) => {
        await act(async () => {
            beanInput().focus();
        });
        const option = [...document.querySelectorAll('[role="option"]')].find((el) => el.textContent === name);
        expect(option).not.toBeUndefined();
        await act(async () => {
            option?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        });
    };

    /** Type into the bean combobox and commit it the way blur does (120ms close guard). */
    const typeBean = async (value: string) => {
        const input = beanInput();
        await act(async () => {
            input.focus();
        });
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await act(async () => {
            input.blur();
            await new Promise((resolve) => setTimeout(resolve, 150));
        });
    };

    it('writes the bean origin and refreshes sessions that join it', async () => {
        await render();
        const input = host.querySelector('[data-testid="history-origin"]') as HTMLInputElement;
        await act(async () => {
            input.focus();
        });
        await setControl('history-origin', 'Kenya');
        await act(async () => {
            input.blur();
        });
        expect(updateBean).toHaveBeenCalledWith({ id: 'bean-1', origin: 'Kenya' });
    });

    it('restores the session caches when the origin save fails', async () => {
        updateBean.mockRejectedValueOnce(new Error('nope'));
        await render();
        const input = host.querySelector('[data-testid="history-origin"]') as HTMLInputElement;
        await act(async () => {
            input.focus();
        });
        await setControl('history-origin', 'Kenya');
        await act(async () => {
            input.blur();
        });
        expect(input.value).toBe('Ethiopia');
    });

    it('shows the saved profile with its profile batch number without an editable control', async () => {
        await render({
            ...session,
            profile_id: 'p1',
            roast_profiles: { name: 'Profile A', target_level: 'Medium' },
            profile_batch_number: 9,
            total_batch_number: 13,
        });
        const profile = host.querySelector('[data-testid="history-profile"]');
        expect(profile?.textContent).toBe('Profile A #9');
        expect(profile?.tagName).toBe('P');
        expect(updateSession).not.toHaveBeenCalled();
    });

    it('shows only the profile name when its batch number is missing', async () => {
        await render({
            ...session,
            profile_id: 'p1',
            roast_profiles: { name: 'Profile A', target_level: 'Medium' },
            profile_batch_number: null,
            total_batch_number: 13,
        });
        expect(host.querySelector('[data-testid="history-profile"]')?.textContent).toBe('Profile A');
    });

    it('relinks the roast to another green bean and drops the free-text label', async () => {
        await render({ ...session, bean_id: null, beans: null, bean_label: 'Sample bag', batch_name: 'Batch C' });
        await pickBean('Kenya Nyeri');
        expect(updateSession).toHaveBeenCalledWith({ id: 's1', bean_id: 'bean-2', blend_id: null, bean_label: null });
    });

    it('freezes the bean-derived title before relinking, so the title stops following the bean', async () => {
        await render({ ...session, batch_name: null });
        await pickBean('Kenya Nyeri');
        expect(updateSession).toHaveBeenCalledWith({
            id: 's1',
            bean_id: 'bean-2',
            blend_id: null,
            bean_label: null,
            batch_name: 'Aricha',
        });
    });

    it('keeps a stored title when the green bean changes', async () => {
        await render({ ...session, batch_name: 'Batch C' });
        await pickBean('Kenya Nyeri');
        expect(updateSession).toHaveBeenCalledWith({ id: 's1', bean_id: 'bean-2', blend_id: null, bean_label: null });
    });

    it('keeps a typed custom name as the bean label with no inventory link, freezing the old title', async () => {
        await render();
        await typeBean('Sample bag');
        expect(updateSession).toHaveBeenCalledWith({
            id: 's1',
            bean_id: null,
            blend_id: null,
            bean_label: 'Sample bag',
            batch_name: 'Aricha',
        });
    });

    it('clears the green bean and the label when the text is emptied', async () => {
        await render();
        await typeBean('');
        expect(updateSession).toHaveBeenCalledWith({
            id: 's1',
            bean_id: null,
            blend_id: null,
            bean_label: null,
            batch_name: 'Aricha',
        });
    });

    it('blocks every bean edit once stock has been recorded for the roast', async () => {
        stockRecorded.value = true;
        await render();
        expect(beanInput().disabled).toBe(true);
        expect(host.textContent).toContain('history.expanded.beanLocked');
        await typeBean('Sample bag');
        expect(updateSession).not.toHaveBeenCalled();
    });

    it('can link a green bean to a roast saved without one', async () => {
        await render({ ...session, bean_id: null, beans: null });
        await pickBean('Kenya Nyeri');
        expect(updateSession).toHaveBeenCalledWith({ id: 's1', bean_id: 'bean-2', blend_id: null, bean_label: null });
    });

    it('shows a saved free-text label in the bean field', async () => {
        await render({ ...session, bean_id: null, beans: null, bean_label: 'Sample bag' });
        expect(beanInput().value).toBe('Sample bag');
    });

    it('saves roast level and refreshes the unmeasured inbound estimate', async () => {
        await render();
        await setControl('history-level', 'Dark');
        expect(setRoastLevel).toHaveBeenCalledWith({
            sessionId: 's1',
            roastLevel: 'Dark',
        });
        expect(updateSession).not.toHaveBeenCalled();
    });

    it('does not rewrite measured output when only the level changes', async () => {
        await render({ ...session, output_weight_grams: 850, roast_level: 'Medium' });
        await setControl('history-level', 'Dark');
        expect(setRoastLevel).toHaveBeenCalledWith({ sessionId: 's1', roastLevel: 'Dark' });
        expect(updateSession).not.toHaveBeenCalled();
    });

    it('restores the selected level when its atomic correction fails', async () => {
        setRoastLevel.mockRejectedValueOnce(new Error('inbound failed'));
        await render({ ...session, roast_level: 'Medium' });
        await setControl('history-level', 'Dark');
        expect(host.querySelector('[data-testid="history-level"]')?.getAttribute('data-value')).toBe('Medium');
        expect(updateSession).not.toHaveBeenCalled();
    });

    const control = (testId: string) =>
        host.querySelector(`[data-testid="${testId}"]`) as HTMLInputElement | HTMLSelectElement;

    it('disables every control on a read-only plan', async () => {
        planWritable.value = false;
        await render(session);
        expect(beanInput().disabled).toBe(true);
        expect(control('history-origin').disabled).toBe(true);
        expect(control('history-level').disabled).toBe(true);
    });

    it('disables every control on a record owned by another workspace', async () => {
        await render({ ...session, user_id: 'someone-else' });
        expect(beanInput().disabled).toBe(true);
        expect(control('history-origin').disabled).toBe(true);
        expect(control('history-level').disabled).toBe(true);
    });

    it('leaves origin read-only when the roast has no bean', async () => {
        await render({ ...session, bean_id: null, beans: null });
        expect(host.querySelector('[data-testid="history-origin"]')).toBeNull();
    });
});
