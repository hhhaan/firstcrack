import { useBeans } from '@entities/bean';
import { activeBeans } from '@entities/bean/lib';
import { useBeanStockSummaries } from '@entities/bean-stock-event';
import type { BlendWithComponents } from '@entities/blend';
import { useCreateBlend, useUpdateBlend } from '@entities/blend';
import { useActiveWorkspace } from '@entities/organization';
import { zodResolver } from '@hookform/resolvers/zod';
import { blendMaxRoastableGrams } from '@shared/lib/blend-stock';
import { cn } from '@shared/lib/cn';
import { EMPTY_ARRAY, EMPTY_OBJECT } from '@shared/lib/empty';
import { formatKg } from '@shared/lib/format';
import { isOptimisticId } from '@shared/lib/optimistic-id';
import { useToastStore } from '@shared/store/toast';
import { compactLabelCls, inputCls } from '@shared/ui/form-styles';
import { LinkButton } from '@shared/ui/LinkButton';
import { ModalFooter } from '@shared/ui/modal-shell/ModalFooter';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ModalScrollBody } from '@shared/ui/modal-shell/ModalScrollBody';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { addRow, type BlendRow, initialRows, removeRow, rowTotal, typeRatio } from '../lib/rows';
import { type BlendForm, buildBlendFormSchema } from '../lib/schema';
import { BlendComponentRow } from './BlendComponentRow';

type Props = {
    editing: BlendWithComponents | null;
    onClose: () => void;
    onSaved: (blendId: string) => void;
};

const toComponents = (rows: BlendRow[]): BlendForm['components'] =>
    rows.map(({ bean_id, ratio_pct }) => ({ bean_id, ratio_pct }));

/** Add or edit one blend. Mount it only while open. */
export const AddBlendModal = ({ editing, onClose, onSaved }: Props) => {
    const { t } = useTranslation();
    const schema = useMemo(() => buildBlendFormSchema(t), [t]);
    const { workspaceOwnerId: userId } = useActiveWorkspace();
    const { data: beans = EMPTY_ARRAY } = useBeans(userId);
    const { data: stock = EMPTY_OBJECT } = useBeanStockSummaries(userId);
    const createBlend = useCreateBlend(userId);
    const updateBlend = useUpdateBlend(userId);
    const formRef = useRef<HTMLFormElement>(null);
    const submitting = useRef(false);

    const [rows, setRows] = useState(() => initialRows(editing));
    const [addedKey, setAddedKey] = useState<string | null>(null);
    const [showDescription, setShowDescription] = useState(Boolean(editing?.description));
    const { register, handleSubmit, setValue, setFocus, formState } = useForm<BlendForm>({
        resolver: zodResolver(schema),
        defaultValues: {
            name: editing?.name ?? '',
            description: editing?.description ?? '',
            components: toComponents(rows),
        },
    });

    const changeRows = (next: BlendRow[]) => {
        setRows(next);
        setValue('components', toComponents(next));
    };

    const options = activeBeans(
        beans,
        editing?.blend_components.map((c) => c.bean_id),
    )
        .filter((bean) => !isOptimisticId(bean.id))
        .map((bean) => {
            const left = stock[bean.id]?.effectiveGrams;
            return {
                value: bean.id,
                label: bean.name,
                hint: left === undefined ? undefined : `${formatKg(left)} kg`,
                danger: left !== undefined && left < 0,
            };
        })
        .sort((a, b) => a.label.localeCompare(b.label));

    const total = rowTotal(rows);
    const totalText = () => {
        if (total === 100) return t('beans.blend.modal.totalRatio', { total });
        if (total < 100) return t('beans.blend.modal.totalShort', { n: 100 - total });
        return t('beans.blend.modal.totalOver', { n: total - 100 });
    };

    const roastableNote = () => {
        if (total !== 100 || rows.some((row) => !row.bean_id || !row.ratio_pct)) return null;
        const inputs = rows.map((row) => ({
            beanId: row.bean_id,
            beanName: options.find((option) => option.value === row.bean_id)?.label ?? '',
            ratioPct: row.ratio_pct,
            effectiveGrams: stock[row.bean_id]?.effectiveGrams ?? 0,
        }));
        const { maxGrams } = blendMaxRoastableGrams(inputs);
        if (maxGrams > 0) return t('beans.blend.modal.roastable', { kg: formatKg(maxGrams) });
        return t('beans.blend.modal.short', { name: inputs.find((input) => input.effectiveGrams <= 0)?.beanName });
    };

    const save = async (data: BlendForm) => {
        if (submitting.current) return;
        submitting.current = true;
        try {
            const fields = { name: data.name.trim(), description: data.description.trim() || null };
            const { components } = data;
            const saved = editing
                ? await updateBlend.mutateAsync({ id: editing.id, fields, components })
                : await createBlend.mutateAsync({ fields, components });
            onSaved(saved.id);
            useToastStore.getState().show(t(`beans.blend.modal.${editing ? 'saved' : 'added'}`), 'success');
            onClose();
        } catch {
            // The global mutation toast reports it; the modal stays open.
        } finally {
            submitting.current = false;
        }
    };

    /** The name shows its own message and takes focus first; otherwise go to the row that needs an answer. */
    const focusProblem = (errors: { name?: unknown }) => {
        if (errors.name) return;
        const missingBean = rows.find((row) => !row.bean_id);
        const row = missingBean ?? rows.find((r) => !r.ratio_pct) ?? rows[0];
        formRef.current
            ?.querySelector<HTMLInputElement>(
                `[data-blend-row="${row.key}"] [data-field="${missingBean ? 'bean' : 'ratio'}"]`,
            )
            ?.focus();
    };

    return (
        <ModalShell onClose={onClose} labelledBy="add-blend-modal-title" contentClassName={modalPanel.formSm}>
            <ModalHeader
                compact
                titleId="add-blend-modal-title"
                title={t(editing ? 'beans.blend.modal.titleEdit' : 'beans.blend.addBlend')}
                onClose={onClose}
            />
            <form
                ref={formRef}
                noValidate
                onSubmit={(event) => void handleSubmit(save, focusProblem)(event)}
                className="flex min-h-0 flex-1 flex-col overflow-hidden"
            >
                <ModalScrollBody contentClassName="grid gap-4 px-6 pt-4 pb-5">
                    <div>
                        <label htmlFor="blend-name" className={compactLabelCls}>
                            {t('beans.blend.modal.nameLabel')}
                        </label>
                        <input
                            id="blend-name"
                            data-autofocus
                            autoComplete="off"
                            className={inputCls}
                            placeholder={t('beans.blend.modal.namePlaceholder')}
                            {...register('name')}
                        />
                        {formState.errors.name && (
                            <p className="mt-1 text-xs text-danger">{formState.errors.name.message}</p>
                        )}
                    </div>

                    <div>
                        <div className="mb-1 grid grid-cols-[minmax(0,1fr)_80px_32px] gap-2 text-xs text-secondary">
                            <span>{t('beans.blend.modal.beanColumn')}</span>
                            <span>{t('beans.blend.modal.ratioColumn')}</span>
                        </div>
                        <div className="grid gap-2">
                            {rows.map((row, i) => (
                                <BlendComponentRow
                                    key={row.key}
                                    row={row}
                                    position={i + 1}
                                    options={options.filter(
                                        ({ value }) => value === row.bean_id || !rows.some((r) => r.bean_id === value),
                                    )}
                                    autoFocus={row.key === addedKey}
                                    canRemove={rows.length > 1}
                                    onPickBean={(beanId) =>
                                        changeRows(rows.map((r) => (r === row ? { ...r, bean_id: beanId } : r)))
                                    }
                                    onTypeRatio={(text) => changeRows(typeRatio(rows, i, text))}
                                    onRemove={() => changeRows(removeRow(rows, i))}
                                />
                            ))}
                        </div>
                        <div className="mt-3 flex items-center justify-between pr-10 text-[13px]">
                            <LinkButton
                                variant="underline"
                                className="font-normal"
                                onClick={() => {
                                    const next = addRow(rows);
                                    setAddedKey(next[next.length - 1].key);
                                    changeRows(next);
                                }}
                            >
                                {t('beans.blend.modal.addComponent')}
                            </LinkButton>
                            <span className={cn('tabular-nums', total === 100 ? 'text-muted' : 'text-danger')}>
                                {totalText()}
                            </span>
                        </div>
                    </div>

                    {showDescription ? (
                        <div>
                            <label htmlFor="blend-description" className={compactLabelCls}>
                                {t('beans.blend.description')}
                            </label>
                            <input
                                id="blend-description"
                                autoComplete="off"
                                maxLength={500}
                                className={inputCls}
                                {...register('description')}
                            />
                        </div>
                    ) : (
                        <LinkButton
                            variant="underline"
                            className="justify-self-start font-normal"
                            onClick={() => {
                                setShowDescription(true);
                                requestAnimationFrame(() => setFocus('description'));
                            }}
                        >
                            {t('beans.blend.modal.addDescription')}
                        </LinkButton>
                    )}
                </ModalScrollBody>
                <ModalFooter
                    note={roastableNote()}
                    onCancel={onClose}
                    primaryType="submit"
                    primaryDisabled={createBlend.isPending || updateBlend.isPending}
                    primaryLabel={t(editing ? 'common.saveAction' : 'common.addAction')}
                />
            </form>
        </ModalShell>
    );
};
