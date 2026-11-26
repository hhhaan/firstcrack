import type { ProfileSource, SessionSummary } from '@entities/roast-profile';
import { formatDuration } from '@shared/lib/format';
import type { Bean } from '@shared/types/database.types';
import { FormSelect } from '@shared/ui/FormSelect';
import { filledInputCls, sectionLabelCls } from '@shared/ui/form-styles';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ChevronRight, History } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { fmtDate } from '../lib/format';
import { type ProfileFormState, ROAST_LEVELS } from '../lib/types';
import { ProfileCurveSummary } from './ProfileCurveSummary';
import { ProfileDefaultSourceFields } from './ProfileDefaultSourceFields';

type SessionSummaryRow = {
    beans?: { name?: string | null } | null;
    roasted_at: string | null;
};

type BlendOption = { id: string; name: string };

type ProfileFormBodyProps = {
    form: ProfileFormState;
    setField: (
        field: keyof ProfileFormState,
    ) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => void;
    nameRef: React.RefObject<HTMLInputElement | null>;
    isEditing: boolean;
    isValid: boolean;
    saveConflict: boolean;
    selectedSession: SessionSummaryRow | null;
    /** Curve numbers — read-only, cut from the source session. */
    summary: SessionSummary | null;
    beans: Bean[];
    blends: BlendOption[];
    sources: ProfileSource[];
    setSources: (sources: ProfileSource[]) => void;
    /** Back to the session list; absent when editing (the source session is fixed). */
    onBack?: () => void;
    onClose: () => void;
    onSubmit: (e: React.FormEvent) => void;
    onEditHeat?: () => void;
};

export const ProfileFormBody = ({
    form,
    setField,
    nameRef,
    isEditing,
    isValid,
    saveConflict,
    selectedSession,
    summary,
    beans,
    blends,
    sources,
    setSources,
    onBack,
    onClose,
    onSubmit,
    onEditHeat,
}: ProfileFormBodyProps) => {
    const { t } = useTranslation();

    return (
        <form onSubmit={onSubmit} className="flex flex-col flex-1 overflow-hidden">
            <div className="shrink-0">
                <ModalHeader
                    titleId="new-profile-modal-title"
                    title={isEditing ? t('newProfileModal.editTitle') : t('newProfileModal.fromSession')}
                    onClose={onClose}
                    closeLabel={t('common.close')}
                    className="px-7 pt-5 pb-4"
                    titleClassName="m-0 text-[22px] font-normal leading-[1.1] tracking-[-0.4px] text-primary"
                    closeClassName="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border-none bg-transparent text-muted transition-colors hover:bg-surface hover:text-primary dark:hover:bg-surface-elevated"
                    leading={
                        onBack ? (
                            <button
                                type="button"
                                onClick={onBack}
                                className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border-none bg-surface text-muted transition-colors hover:text-primary dark:bg-[#262B31]"
                            >
                                <ChevronRight size={14} strokeWidth={2.5} className="rotate-180" />
                            </button>
                        ) : undefined
                    }
                />

                {selectedSession ? (
                    <div className="px-7 pb-3">
                        <div className="flex items-center gap-2 rounded bg-surface px-3 py-2 text-[12px] text-secondary dark:border dark:border-border dark:bg-[#262B31]">
                            <History size={14} strokeWidth={2} className="text-muted flex-shrink-0" />
                            <span>
                                {t('newProfileModal.basedOn')}{' '}
                                <span className="font-medium text-primary">
                                    {selectedSession.beans?.name ?? t('newProfileModal.unknownBean')}
                                </span>
                                {' · '}
                                {fmtDate(selectedSession.roasted_at)}
                                {summary?.duration_sec != null && ` · ${formatDuration(summary.duration_sec)}`}
                            </span>
                        </div>
                    </div>
                ) : null}
            </div>

            <div className="grid flex-1 grid-cols-2 gap-x-14 overflow-y-auto px-7 pt-2 pb-6">
                <div className="flex min-w-0 flex-col gap-4">
                    <div>
                        <label className={`${sectionLabelCls} block`}>
                            {t('newProfileModal.profileName')} <span className="text-red-400">*</span>
                        </label>
                        <input
                            ref={nameRef}
                            type="text"
                            value={form.name}
                            onChange={setField('name')}
                            placeholder={t('newProfileModal.profileNamePlaceholder')}
                            className={filledInputCls}
                        />
                    </div>

                    <div>
                        <label className={`${sectionLabelCls} block`}>{t('newProfileModal.description')}</label>
                        <textarea
                            value={form.description}
                            onChange={setField('description')}
                            placeholder={t('newProfileModal.descriptionPlaceholder')}
                            rows={2}
                            className={`${filledInputCls} min-h-[56px] resize-none`}
                        />
                    </div>

                    <div>
                        <label className={`${sectionLabelCls} block`}>{t('newProfileModal.targetLevel')}</label>
                        <FormSelect
                            className={`${filledInputCls} h-9 px-3 py-1.5 shadow-none hover:border-transparent`}
                            value={form.target_level}
                            onChange={setField('target_level')}
                        >
                            {ROAST_LEVELS.map((l) => (
                                <option key={l} value={l}>
                                    {t(`newProfileModal.roastLevel.${l}`)}
                                </option>
                            ))}
                        </FormSelect>
                    </div>

                    {summary ? <ProfileCurveSummary summary={summary} /> : null}

                    {isEditing && onEditHeat ? (
                        <button
                            type="button"
                            onClick={onEditHeat}
                            className="w-full cursor-pointer rounded-lg border-none bg-surface py-2.5 text-[13px] font-medium text-secondary hover:text-primary dark:border dark:border-border dark:bg-[#262B31]"
                        >
                            {t('heaterEventsEditor.editHeat')}
                        </button>
                    ) : null}
                </div>

                <div className="flex min-w-0 flex-col gap-4">
                    <ProfileDefaultSourceFields
                        beans={beans}
                        blends={blends}
                        sources={sources}
                        setSources={setSources}
                    />

                    <div className="grid grid-cols-2 gap-3">
                        <div className="min-w-0">
                            <label htmlFor="profile-batch-size" className={`${sectionLabelCls} block`}>
                                {t('newProfileModal.batchSize')}
                            </label>
                            <div className="relative">
                                <input
                                    id="profile-batch-size"
                                    type="number"
                                    inputMode="decimal"
                                    min={0}
                                    step="any"
                                    value={form.batch_size_kg}
                                    onChange={setField('batch_size_kg')}
                                    placeholder="0.0"
                                    className="min-w-0 w-full pl-3 pr-9 py-2 rounded border border-transparent focus-visible:border-secondary dark:border-border bg-surface dark:bg-[#262B31] text-primary text-[15px] font-inconsolata outline-none box-border [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                                />
                                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-muted font-semibold tracking-[0.3px]">
                                    kg
                                </span>
                            </div>
                        </div>
                        <div className="min-w-0">
                            <label htmlFor="profile-loss-pct" className={`${sectionLabelCls} block`}>
                                {t('newProfileModal.lossPct')}
                            </label>
                            <div className="relative">
                                <input
                                    id="profile-loss-pct"
                                    type="number"
                                    inputMode="decimal"
                                    min={0}
                                    max={100}
                                    step="any"
                                    value={form.loss_pct}
                                    onChange={setField('loss_pct')}
                                    placeholder="0.0"
                                    className="min-w-0 w-full pl-3 pr-9 py-2 rounded border border-transparent focus-visible:border-secondary dark:border-border bg-surface dark:bg-[#262B31] text-primary text-[15px] font-inconsolata outline-none box-border [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                                />
                                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-muted font-semibold tracking-[0.3px]">
                                    %
                                </span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <div className="shrink-0 border-t border-black/5 bg-main-bg px-7 py-4 dark:border-border">
                {saveConflict && (
                    <p role="alert" className="mb-3 text-[12px] text-red-500">
                        {t('history.edit.conflict')}
                    </p>
                )}
                <div className="flex justify-end gap-2">
                    <button
                        type="button"
                        onClick={onClose}
                        className="min-w-24 cursor-pointer rounded-lg border-none bg-surface px-4 py-2.5 text-sm font-medium tracking-[0.14px] text-secondary dark:border dark:border-border dark:bg-[#262B31]"
                    >
                        {t('newProfileModal.cancel')}
                    </button>
                    <button
                        type="submit"
                        disabled={!isValid}
                        className="min-w-32 cursor-pointer rounded-lg border-none bg-action px-6 py-2.5 text-sm font-medium tracking-[0.14px] text-on-action disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        {isEditing ? t('newProfileModal.saveProfile') : t('newProfileModal.createProfile')}
                    </button>
                </div>
            </div>
        </form>
    );
};
