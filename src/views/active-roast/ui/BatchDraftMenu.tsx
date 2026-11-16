import { MAX_BATCH_WEIGHT_KG, ROAST_LEVEL_VALUES } from '@features/active-roast/lib/roastSummarySchema';
import { summaryPrefill } from '@features/active-roast/lib/summaryPrefill';
import type { RoastSaveDraft } from '@features/active-roast/model/batch';
import { useRoastingStore } from '@features/active-roast/model/status';
import { Popover, PopoverContent, PopoverTrigger } from '@shared/ui/popover/Popover';
import { SlidersHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';

const labelCls = 'mb-1.5 text-[11px] font-semibold uppercase tracking-[0.4px] text-muted';
const fieldCls =
    'box-border w-full min-w-0 rounded border border-transparent bg-surface px-3 py-2 text-primary outline-none focus-visible:border-secondary dark:border-border dark:bg-[#262B31]';

/**
 * Save-form fields the operator can fill while the roast runs. Non-modal, so the
 * chart and machine controls stay usable. Every change is written to the running
 * batch at once: an auto Drop mid-typing must not lose it.
 */
export const BatchDraftMenu = ({ sessionId }: { sessionId: string }) => {
    const { t } = useTranslation();
    const selection = useRoastingStore((state) => state.activeSelection);
    const lastAdhoc = useRoastingStore((state) => state.lastAdhocSave);
    if (!selection) return null;
    // Same values the save form will open with, so the popover never disagrees with it.
    const shown = summaryPrefill(
        selection.planBatchHandoff,
        lastAdhoc,
        selection.beanId,
        selection.blendId ?? null,
        selection.draft,
    );
    const patch = (next: RoastSaveDraft) => useRoastingStore.getState().setRunningDraft(sessionId, next);

    return (
        <Popover>
            <PopoverTrigger asChild>
                <button
                    type="button"
                    aria-label={t('activeRoast.header.batchDraft')}
                    title={t('activeRoast.header.batchDraft')}
                    className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded border-none bg-transparent p-0 text-muted outline-none hover:text-primary focus-visible:outline-2 focus-visible:outline-(--color-primary)"
                >
                    <SlidersHorizontal size={16} strokeWidth={1.5} aria-hidden="true" />
                </button>
            </PopoverTrigger>
            <PopoverContent
                align="end"
                sideOffset={6}
                className="w-72 rounded-lg border border-black/15 bg-main-bg p-3 shadow-[0_2px_10px_rgba(0,0,0,0.06)]"
            >
                <div className={labelCls}>{t('activeRoast.summary.batchWeight')}</div>
                <div className="mb-3 flex items-center gap-2">
                    <input
                        type="number"
                        min={0}
                        max={MAX_BATCH_WEIGHT_KG}
                        step={0.1}
                        aria-label={t('activeRoast.summary.batchWeight')}
                        defaultValue={shown.weightGrams || ''}
                        placeholder="0.0"
                        onChange={(event) => {
                            const kg = event.target.valueAsNumber;
                            patch({
                                weightKg: Number.isFinite(kg)
                                    ? Math.min(Math.max(kg, 0), MAX_BATCH_WEIGHT_KG)
                                    : undefined,
                            });
                        }}
                        className={`${fieldCls} font-inconsolata text-[15px]`}
                    />
                    <span className="shrink-0 text-[11px] font-semibold tracking-[0.3px] text-muted">kg</span>
                </div>

                {/* PopoverContent forces white text in dark mode, where bg-action is white too. */}
                <div className={labelCls}>{t('activeRoast.summary.roastLevel')}</div>
                <div className="mb-3 flex flex-wrap gap-1">
                    {ROAST_LEVEL_VALUES.map(({ value, key }) => (
                        <button
                            key={value}
                            type="button"
                            aria-pressed={shown.roastLevel === value}
                            onClick={() => patch({ roastLevel: shown.roastLevel === value ? null : value })}
                            className={`cursor-pointer rounded-md border-none px-2.5 py-1 text-[11px] font-medium tracking-[0.2px] transition-colors ${
                                shown.roastLevel === value
                                    ? 'bg-action text-on-action dark:bg-white/25 dark:ring-1 dark:ring-white/70'
                                    : 'bg-surface text-secondary hover:text-primary dark:bg-[#262B31]'
                            }`}
                        >
                            {t(`activeRoast.summary.levels.${key}`)}
                        </button>
                    ))}
                </div>

                <div className={labelCls}>{t('activeRoast.summary.notes')}</div>
                <textarea
                    aria-label={t('activeRoast.summary.notes')}
                    defaultValue={selection.draft?.notes ?? ''}
                    placeholder={t('activeRoast.summary.notesPlaceholder')}
                    rows={3}
                    maxLength={2000}
                    onChange={(event) => patch({ notes: event.target.value })}
                    className={`${fieldCls} resize-none font-(--font-body) text-[13px]`}
                />
                <p className="mt-2 text-[11px] text-muted">{t('activeRoast.header.batchDraftHint')}</p>
            </PopoverContent>
        </Popover>
    );
};
