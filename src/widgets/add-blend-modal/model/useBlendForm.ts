import { useBeans } from '@entities/bean';
import { activeBeans } from '@entities/bean/lib';
import { useBeanStockSummaries } from '@entities/bean-stock-event';
import type { BlendWithComponents } from '@entities/blend';
import { useCreateBlend, useUpdateBlend } from '@entities/blend';
import { useActiveWorkspace } from '@entities/organization';
import { zodResolver } from '@hookform/resolvers/zod';
import { blendMaxRoastableGrams } from '@shared/lib/blend-stock';
import { EMPTY_ARRAY, EMPTY_OBJECT } from '@shared/lib/empty';
import { formatKg } from '@shared/lib/format';
import { isOptimisticId } from '@shared/lib/optimistic-id';
import { useToastStore } from '@shared/store/toast';
import { useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { type BlendRow, initialRows, rowTotal } from '../lib/rows';
import { type BlendForm, buildBlendFormSchema } from '../lib/schema';

const toComponents = (rows: BlendRow[]): BlendForm['components'] =>
    rows.map(({ bean_id, ratio_pct }) => ({ bean_id, ratio_pct }));

type Params = {
    editing: BlendWithComponents | null;
    onSaved: (blendId: string) => void;
};

/** Values, rules and saving of the blend form. */
export const useBlendForm = ({ editing, onSaved }: Params) => {
    const { t } = useTranslation();
    const schema = useMemo(() => buildBlendFormSchema(t), [t]);
    const { workspaceOwnerId: userId } = useActiveWorkspace();
    const { data: beans = EMPTY_ARRAY } = useBeans(userId);
    const { data: stock = EMPTY_OBJECT } = useBeanStockSummaries(userId);
    const createBlend = useCreateBlend(userId);
    const updateBlend = useUpdateBlend(userId);
    const fieldsRef = useRef<HTMLDivElement>(null);
    const submitting = useRef(false);

    const [rows, setRows] = useState(() => initialRows(editing));
    const { register, handleSubmit, setValue, setFocus, watch, formState } = useForm<BlendForm>({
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
    /** What the stock allows, once every row has a bean and the ratios add up. */
    const roastable = () => {
        if (total !== 100 || rows.some((row) => !row.bean_id || !row.ratio_pct)) return null;
        const inputs = rows.map((row) => ({
            beanId: row.bean_id,
            beanName: options.find((option) => option.value === row.bean_id)?.label ?? '',
            ratioPct: row.ratio_pct,
            effectiveGrams: stock[row.bean_id]?.effectiveGrams ?? 0,
        }));
        return { ...blendMaxRoastableGrams(inputs), inputs };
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
        } catch {
            // The global mutation toast reports it; the form stays open.
        } finally {
            submitting.current = false;
        }
    };

    /** The name shows its own message and takes focus first; otherwise go to the row that needs an answer. */
    const focusProblem = (errors: { name?: unknown }) => {
        if (errors.name) return;
        const missingBean = rows.find((row) => !row.bean_id);
        const row = missingBean ?? rows.find((r) => !r.ratio_pct) ?? rows[0];
        fieldsRef.current
            ?.querySelector<HTMLInputElement>(
                `[data-blend-row="${row.key}"] [data-field="${missingBean ? 'bean' : 'ratio'}"]`,
            )
            ?.focus();
    };

    return {
        rows,
        changeRows,
        options,
        total,
        roastable: roastable(),
        name: watch('name'),
        nameError: formState.errors.name?.message,
        hasDescription: Boolean(editing?.description),
        saving: createBlend.isPending || updateBlend.isPending,
        fieldsRef,
        register,
        setFocus,
        submit: (onValid?: () => void) =>
            void handleSubmit((data) => {
                onValid?.();
                return save(data);
            }, focusProblem)(),
    };
};

export type BlendFormState = ReturnType<typeof useBlendForm>;
