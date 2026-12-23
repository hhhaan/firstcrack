import { cn } from '@shared/lib/cn';
import { compactLabelCls, inputCls } from '@shared/ui/form-styles';
import { LinkButton } from '@shared/ui/LinkButton';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { addRow, removeRow, typeRatio } from '../lib/rows';
import type { BlendFormState } from '../model/useBlendForm';
import { BlendComponentRow } from './BlendComponentRow';

/** The blend form without its frame: the modal and the empty inventory both show it. */
export const BlendFields = ({ form }: { form: BlendFormState }) => {
    const { t } = useTranslation();
    const { rows, changeRows, options, total, nameError, fieldsRef, register, setFocus } = form;
    const [addedKey, setAddedKey] = useState<string | null>(null);
    const [showDescription, setShowDescription] = useState(form.hasDescription);

    const totalText = () => {
        if (total === 100) return t('beans.blend.modal.totalRatio', { total });
        if (total < 100) return t('beans.blend.modal.totalShort', { n: 100 - total });
        return t('beans.blend.modal.totalOver', { n: total - 100 });
    };

    return (
        <div ref={fieldsRef} className="contents">
            <div>
                <label htmlFor="blend-name" className={compactLabelCls}>
                    {t('beans.blend.modal.nameLabel')}
                </label>
                <input
                    id="blend-name"
                    data-autofocus
                    aria-invalid={Boolean(nameError)}
                    autoComplete="off"
                    className={inputCls}
                    placeholder={t('beans.blend.modal.namePlaceholder')}
                    {...register('name')}
                />
                {nameError && <p className="mt-1 text-xs text-danger">{nameError}</p>}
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
        </div>
    );
};
