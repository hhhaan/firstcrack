import { useBeans } from '@entities/bean';
import { activeBeans } from '@entities/bean/lib';
import { useBlends } from '@entities/blend';
import { activeBlends } from '@entities/blend/lib';
import { ROAST_LEVELS } from '@entities/profile';
import { useRoastStockRecorded, useSetRoastLevel, useUpdateRoastSession } from '@entities/roast';
import { useUpdateRoastBeanOrigin } from '@features/update-roast-bean-origin';
import { cn } from '@shared/lib/cn';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { isImeKey } from '@shared/lib/ime';
import { useAuthStore } from '@shared/store/auth';
import { useCatalogVisibility } from '@shared/store/catalog-visibility';
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { BeanCombobox } from '@shared/ui/BeanCombobox';
import { FormSelect } from '@shared/ui/FormSelect';
import { inputSmCls } from '@shared/ui/form-styles';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRecordWriteAccess } from '../hooks/useRecordWriteAccess';

const labelCls = 'mb-1 block text-[11px] font-medium tracking-[0.3px] text-muted';

const isKnownLevel = (level: string): level is (typeof ROAST_LEVELS)[number] =>
    (ROAST_LEVELS as readonly string[]).includes(level);

/**
 * Rows saved before titles were snapshotted still derive their title from the linked bean.
 * Freeze what is shown now so changing the bean source cannot rename the roast.
 */
const frozenTitleFor = (session: RoastSessionWithRelations): string | null =>
    session.batch_name?.trim()
        ? null
        : session.blends?.name?.trim() || session.bean_label?.trim() || session.beans?.name?.trim() || null;

/** History edit of the linked green bean, its origin, saved profile, and roast level. */
export const SummaryMetaEditor = ({ session }: { session: RoastSessionWithRelations }) => {
    const { t } = useTranslation();
    const { workspaceOwnerId, canWrite } = useRecordWriteAccess(session);
    const { data: beans = EMPTY_ARRAY } = useBeans(workspaceOwnerId);
    const { data: blends = EMPTY_ARRAY } = useBlends(workspaceOwnerId);
    const authUserId = useAuthStore((state) => state.user?.id ?? '');
    const { hidden: hiddenBeans } = useCatalogVisibility(authUserId, workspaceOwnerId, 'beans');
    const { mutateAsync: updateOrigin, isPending: beanPending } = useUpdateRoastBeanOrigin(workspaceOwnerId);
    const { mutateAsync: updateSession, isPending: sessionPending } = useUpdateRoastSession(workspaceOwnerId);
    const { mutateAsync: setRoastLevel, isPending: levelPending } = useSetRoastLevel(workspaceOwnerId);
    // Stock that already moved stays booked to the original bean — relinking would desync the ledgers.
    const { data: stockRecorded = false, isPending: stockCheckPending } = useRoastStockRecorded(
        session.id,
        session.plan_batch_id,
    );
    const beanLocked = stockRecorded || stockCheckPending;
    const storedOrigin = session.beans?.origin ?? '';
    const [origin, setOrigin] = useState(storedOrigin);
    const [level, setLevel] = useState(session.roast_level ?? '');

    useEffect(() => {
        setOrigin(storedOrigin);
        setLevel(session.roast_level ?? '');
    }, [storedOrigin, session.roast_level]);

    const beanOptions = useMemo(() => {
        const singleGroup = t('newProfileModal.singleOrigin');
        const blendGroup = t('newProfileModal.blend');
        const visible = activeBeans(beans, [session.bean_id])
            .filter((bean) => bean.id === session.bean_id || !hiddenBeans.has(bean.id))
            .map((bean) => ({ id: bean.id, name: bean.name, group: singleGroup }));
        if (session.bean_id && !visible.some((bean) => bean.id === session.bean_id)) {
            visible.unshift({ id: session.bean_id, name: session.beans?.name ?? session.bean_id, group: singleGroup });
        }
        const blendOptions = activeBlends(blends, [session.blend_id]).map((blend) => ({
            id: `blend:${blend.id}`,
            name: blend.name,
            group: blendGroup,
        }));
        if (session.blend_id && !blendOptions.some((blend) => blend.id === `blend:${session.blend_id}`)) {
            blendOptions.unshift({
                id: `blend:${session.blend_id}`,
                name: session.blends?.name ?? session.blend_id,
                group: blendGroup,
            });
        }
        return [...visible, ...blendOptions];
    }, [beans, blends, hiddenBeans, session.bean_id, session.beans?.name, session.blend_id, session.blends?.name, t]);

    const levelOptions = [...ROAST_LEVELS] as string[];
    if (session.roast_level && !isKnownLevel(session.roast_level)) levelOptions.unshift(session.roast_level);

    const levelLabel = (level: string) => (isKnownLevel(level) ? t(`newProfileModal.roastLevel.${level}`) : level);

    const commitOrigin = async () => {
        const next = origin.trim();
        if (next === storedOrigin.trim() || !session.bean_id || !canWrite) return;
        try {
            await updateOrigin({ id: session.bean_id, origin: next === '' ? null : next });
        } catch {
            setOrigin(storedOrigin);
        }
    };

    const commitBean = async (raw: string) => {
        if (beanLocked) return;
        const blendId = raw.startsWith('blend:') ? raw.slice('blend:'.length) : null;
        const next = blendId || raw === '' ? null : raw;
        if ((next === (session.bean_id ?? null) && blendId === (session.blend_id ?? null)) || !canWrite) return;
        const frozenTitle = frozenTitleFor(session);
        try {
            // A linked inventory bean supersedes the free-text label in the same write.
            await updateSession({
                id: session.id,
                bean_id: next,
                blend_id: blendId,
                ...(next || blendId ? { bean_label: null } : {}),
                ...(frozenTitle ? { batch_name: frozenTitle } : {}),
            });
        } catch {
            // The field falls back to the stored row on the next render.
        }
    };

    /** Free-text commit (blur/Enter): no inventory bean, the typed name is the label. */
    const commitBeanLabel = async (raw: string) => {
        if (beanLocked) return;
        const next = raw.trim() || null;
        if (!canWrite) return;
        if (next === (session.bean_label?.trim() || null) && !session.bean_id && !session.blend_id) return;
        const frozenTitle = frozenTitleFor(session);
        try {
            await updateSession({
                id: session.id,
                bean_id: null,
                blend_id: null,
                bean_label: next,
                ...(frozenTitle ? { batch_name: frozenTitle } : {}),
            });
        } catch {
            // Keep the typed text; the next refetch restores the stored label.
        }
    };

    const commitLevel = async (raw: string) => {
        const next = raw === '' ? null : raw;
        const prev = session.roast_level ?? null;
        if (next === prev || !canWrite) return;
        try {
            await setRoastLevel({ sessionId: session.id, roastLevel: next });
        } catch {
            setLevel(prev ?? '');
            return;
        }
    };

    const busy = sessionPending || levelPending;

    return (
        <div className="grid grid-cols-2 items-start gap-2">
            <div className="col-span-2 min-w-0">
                <label htmlFor={`history-bean-${session.id}`} className={labelCls}>
                    {t('activeRoast.summary.bean')}
                </label>
                <BeanCombobox
                    id={`history-bean-${session.id}`}
                    data-testid="history-bean"
                    items={beanOptions}
                    selectedId={session.blend_id ? `blend:${session.blend_id}` : (session.bean_id ?? '')}
                    initialQuery={session.bean_label ?? ''}
                    compact
                    className="[&_input]:h-8 [&_input]:min-h-8 [&_input]:rounded-md [&_input]:py-1 [&_input]:pl-2 [&_input]:shadow-none"
                    disabled={sessionPending || !canWrite || beanLocked}
                    placeholder={t('activeRoast.summary.beanComboboxPlaceholder')}
                    emptyLabel={t('activeRoast.summary.beanComboboxEmpty')}
                    listToggleLabel={t('activeRoast.summary.beanComboboxToggle')}
                    onSelect={(id) => {
                        if (id) void commitBean(id);
                    }}
                    onFreeTextCommit={(name) => {
                        void commitBeanLabel(name);
                    }}
                />
                {stockRecorded && (
                    <p className="mt-1 mb-0 text-[11px] text-muted">{t('history.expanded.beanLocked')}</p>
                )}
            </div>
            <div className="col-span-2 min-w-0">
                <span className={labelCls}>{t('history.table.profile')}</span>
                <p
                    id={`history-profile-${session.id}`}
                    data-testid="history-profile"
                    className="m-0 text-[13px] text-secondary"
                >
                    {session.roast_profiles?.name || '—'}
                    {session.profile_batch_number != null && ` #${session.profile_batch_number}`}
                </p>
            </div>
            <div className="min-w-0">
                <label htmlFor={`history-origin-${session.id}`} className={labelCls}>
                    {t('history.expanded.origin')}
                </label>
                {session.bean_id ? (
                    <input
                        id={`history-origin-${session.id}`}
                        data-testid="history-origin"
                        value={origin}
                        disabled={beanPending || !canWrite}
                        placeholder="—"
                        aria-label={t('history.expanded.origin')}
                        onChange={(e) => setOrigin(e.target.value)}
                        onBlur={() => void commitOrigin()}
                        onKeyDown={(e) => {
                            if (isImeKey(e)) return;
                            if (e.key === 'Enter') e.currentTarget.blur();
                        }}
                        className={cn(inputSmCls, 'w-full h-8')}
                    />
                ) : (
                    <p className="m-0 flex h-8 items-center text-[13px] text-secondary">—</p>
                )}
            </div>
            <div className="min-w-0">
                <label htmlFor={`history-level-${session.id}`} className={labelCls}>
                    {t('history.table.level')}
                </label>
                <FormSelect
                    id={`history-level-${session.id}`}
                    data-testid="history-level"
                    aria-label={t('history.table.level')}
                    value={level}
                    disabled={busy || !canWrite}
                    onChange={(e) => {
                        setLevel(e.target.value);
                        void commitLevel(e.target.value);
                    }}
                    className="min-h-8 rounded-md py-1 pl-2 text-[13px] shadow-none"
                >
                    <option value="">—</option>
                    {levelOptions.map((level) => (
                        <option key={level} value={level}>
                            {levelLabel(level)}
                        </option>
                    ))}
                </FormSelect>
            </div>
        </div>
    );
};
