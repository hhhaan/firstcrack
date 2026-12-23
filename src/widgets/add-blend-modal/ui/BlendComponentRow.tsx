import { cn } from '@shared/lib/cn';
import { inputCls } from '@shared/ui/form-styles';
import { IconButton } from '@shared/ui/IconButton';
import { SuggestInput, type SuggestOption } from '@shared/ui/SuggestInput';
import { UnitInput } from '@shared/ui/UnitInput';
import { X } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BlendRow } from '../lib/rows';

type BlendComponentRowProps = {
    row: BlendRow;
    position: number;
    /** Beans this row may use: not the ones other rows already took. */
    options: SuggestOption[];
    autoFocus: boolean;
    canRemove: boolean;
    onPickBean: (beanId: string) => void;
    onTypeRatio: (text: string) => void;
    onRemove: () => void;
};

export const BlendComponentRow = ({
    row,
    position,
    options,
    autoFocus,
    canRemove,
    onPickBean,
    onTypeRatio,
    onRemove,
}: BlendComponentRowProps) => {
    const { t } = useTranslation();
    const ratioRef = useRef<HTMLInputElement>(null);
    /** Search text while the field is being used. null = show the chosen bean. */
    const [draft, setDraft] = useState<string | null>(null);
    const chosen = options.find((option) => option.value === row.bean_id);

    return (
        <div className="grid grid-cols-[minmax(0,1fr)_80px_32px] items-center gap-2" data-blend-row={row.key}>
            <div className="relative">
                <SuggestInput
                    pickFirst
                    autoFocus={autoFocus}
                    data-field="bean"
                    aria-label={t('beans.blend.modal.beanAt', { n: position })}
                    placeholder={t('beans.blend.modal.selectBean')}
                    emptyText={t('beans.blend.modal.noBeanMatch')}
                    className={cn('truncate', chosen && draft == null && 'pr-20')}
                    text={draft ?? chosen?.label ?? ''}
                    options={options}
                    onFocus={(event) => event.currentTarget.select()}
                    onBlur={() => setDraft(null)}
                    onTextChange={setDraft}
                    onPick={(option) => {
                        setDraft(null);
                        onPickBean(option.value);
                        ratioRef.current?.focus();
                    }}
                />
                {chosen && draft == null && (
                    <span
                        className={cn(
                            'pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs tabular-nums',
                            chosen.danger ? 'text-danger' : 'text-muted',
                        )}
                    >
                        {chosen.hint}
                    </span>
                )}
            </div>
            <UnitInput
                ref={ratioRef}
                unit="%"
                data-field="ratio"
                aria-label={t('beans.blend.modal.ratioAt', { n: position })}
                inputMode="numeric"
                autoComplete="off"
                className={cn(inputCls, 'pr-7 text-right')}
                value={row.ratio_pct || ''}
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => onTypeRatio(event.target.value.replace(/\D/g, '').slice(0, 3))}
            />
            <IconButton
                aria-label={t('beans.blend.modal.removeAt', { n: position })}
                disabled={!canRemove}
                onClick={onRemove}
            >
                <X size={14} strokeWidth={2} />
            </IconButton>
        </div>
    );
};
