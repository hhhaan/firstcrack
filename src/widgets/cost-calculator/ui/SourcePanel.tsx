import { cn } from '@shared/lib/cn';
import { formatAmount } from '@shared/lib/format';
import type { Bean } from '@shared/types/database.types';
import { BeanCombobox } from '@shared/ui/BeanCombobox';
import { FormSelect } from '@shared/ui/FormSelect';
import { capsLabelCls, inputCls, labelCls } from '@shared/ui/form-styles';
import { IconButton } from '@shared/ui/IconButton';
import { LinkButton } from '@shared/ui/LinkButton';
import { SegmentedControl } from '@shared/ui/SegmentedControl';
import { BlendCompositionBar, coloredSegmentsFromSources } from '@widgets/blend-list/ui/BlendCompositionBar';
import { AlertTriangle, Plus, X } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { formatPctValue, normalizePct, parseNumericInput, parsePctInput } from '../lib/format';
import type { BlendComponentCost, BlendSourceMode, SourceMode } from '../lib/types';
import { PricingSection } from './PricingSection';

type BlendOption = { id: string; name: string };

type SourcePanelProps = {
    mode: SourceMode;
    onModeChange: (mode: SourceMode) => void;
    beans: Bean[];
    blends: BlendOption[];
    selectedBeanId: string | null;
    onBeanSelect: (beanId: string) => void;
    greenCostPerKg: number;
    onGreenCostChange: (value: number) => void;
    missingBeanCost: boolean;
    onGoToBeans: () => void;
    blendSource: BlendSourceMode;
    onBlendSourceChange: (mode: BlendSourceMode) => void;
    selectedBlendId: string | null;
    onBlendSelect: (blendId: string) => void;
    blendComponents: BlendComponentCost[];
    onBlendComponentChange: (id: string, patch: Partial<BlendComponentCost>) => void;
    onBlendComponentBeanSelect: (id: string, beanId: string) => void;
    onAddBlendRow: () => void;
    onRemoveBlendRow: (id: string) => void;
};

export const SourcePanel = ({
    mode,
    onModeChange,
    beans,
    blends,
    selectedBeanId,
    onBeanSelect,
    greenCostPerKg,
    onGreenCostChange,
    missingBeanCost,
    onGoToBeans,
    blendSource,
    onBlendSourceChange,
    selectedBlendId,
    onBlendSelect,
    blendComponents,
    onBlendComponentChange,
    onBlendComponentBeanSelect,
    onAddBlendRow,
    onRemoveBlendRow,
}: SourcePanelProps) => {
    const { t, i18n } = useTranslation();
    const lang = i18n.language;

    const compositionSegments = useMemo(
        () =>
            coloredSegmentsFromSources(
                blendComponents
                    .filter((c) => c.beanId && c.ratioPct > 0)
                    .map((c) => ({ ratioPct: c.ratioPct, label: c.name || c.beanId, id: c.id })),
            ),
        [blendComponents],
    );

    const ratioSum = useMemo(
        () => blendComponents.reduce((sum, c) => sum + (c.ratioPct > 0 ? c.ratioPct : 0), 0),
        [blendComponents],
    );
    const ratioOff = mode === 'blend' && ratioSum > 0 && Math.abs(ratioSum - 100) > 0.5;
    const ratioSumDisplay = normalizePct(ratioSum, lang);
    const beanOptions = useMemo(() => beans.map((b) => ({ id: b.id, name: b.name })), [beans]);

    return (
        <PricingSection step="01" title={t('pricing.source.title')}>
            <SegmentedControl
                className="mb-6 self-start"
                value={mode}
                onValueChange={onModeChange}
                options={(['single', 'blend'] as const).map((m) => ({
                    value: m,
                    label: t(`pricing.source.mode.${m}`),
                }))}
            />

            {mode === 'single' ? (
                <div data-advance className="grid grid-cols-1 gap-4 @md:grid-cols-2">
                    <div>
                        <label className={labelCls} htmlFor="pricing-bean-select">
                            {t('pricing.source.bean')}
                        </label>
                        <BeanCombobox
                            id="pricing-bean-select"
                            items={beanOptions}
                            selectedId={selectedBeanId ?? ''}
                            onSelect={onBeanSelect}
                            placeholder={t('pricing.source.selectBean')}
                            emptyLabel={t('pricing.source.emptyBeans')}
                        />
                        {beans.length === 0 && (
                            <p className="mt-2 text-xs text-muted tracking-[0.14px]">
                                {t('pricing.source.emptyBeans')}
                            </p>
                        )}
                    </div>
                    <div>
                        <label className={labelCls} htmlFor="pricing-green-cost">
                            {t('pricing.source.greenCost')}
                        </label>
                        <input
                            id="pricing-green-cost"
                            type="text"
                            inputMode="numeric"
                            className={inputCls}
                            placeholder={t('pricing.source.greenCostPlaceholder')}
                            value={greenCostPerKg > 0 ? formatAmount(greenCostPerKg, lang) : ''}
                            onChange={(e) => onGreenCostChange(parseNumericInput(e.target.value))}
                        />
                    </div>
                    {missingBeanCost && (
                        <div className="col-span-2 flex items-center gap-2 text-[13px] text-warning bg-warning-bg rounded-xl px-3 py-2.5">
                            <AlertTriangle size={14} className="shrink-0" />
                            <span>{t('pricing.source.missingCost')}</span>
                            <LinkButton onClick={onGoToBeans} variant="underline">
                                {t('pricing.source.goToBeans')}
                            </LinkButton>
                        </div>
                    )}
                </div>
            ) : (
                <div data-advance className="flex flex-col gap-4">
                    <SegmentedControl
                        className="self-start"
                        value={blendSource}
                        onValueChange={onBlendSourceChange}
                        options={(['saved', 'custom'] as const).map((m) => ({
                            value: m,
                            label: t(`pricing.source.blendSource.${m}`),
                        }))}
                    />

                    {blendSource === 'saved' ? (
                        <div>
                            <label className={labelCls} htmlFor="pricing-blend-select">
                                {t('pricing.source.blend')}
                            </label>
                            <FormSelect
                                id="pricing-blend-select"
                                value={selectedBlendId ?? ''}
                                onChange={(e) => onBlendSelect(e.target.value)}
                                wrapperClassName="max-w-md"
                            >
                                <option value="">{t('pricing.source.selectBlend')}</option>
                                {blends.map((b) => (
                                    <option key={b.id} value={b.id}>
                                        {b.name}
                                    </option>
                                ))}
                            </FormSelect>
                            {blends.length === 0 && (
                                <p className="mt-2 text-xs text-muted tracking-[0.14px]">
                                    {t('pricing.source.emptyBlends')}
                                </p>
                            )}
                            {compositionSegments.length > 0 && (
                                <div className="mt-3 max-w-md">
                                    <BlendCompositionBar segments={compositionSegments} height="md" showLegend />
                                </div>
                            )}
                        </div>
                    ) : null}

                    <div className="flex flex-col gap-1.5">
                        <span className={labelCls}>{t('pricing.source.components')}</span>
                        <div className={cn(capsLabelCls, 'grid grid-cols-[1fr_4rem_6.5rem_2rem] gap-2 px-2')}>
                            <span>{t('pricing.source.bean')}</span>
                            <span className="text-right">{t('pricing.source.ratioHeader')}</span>
                            <span className="text-right">{t('pricing.source.costShort')}</span>
                            <span />
                        </div>
                        {blendComponents.map((row, idx) => (
                            <div
                                key={row.id}
                                className={`grid grid-cols-[1fr_4rem_6.5rem_2rem] gap-2 items-center rounded-xl px-2 py-1.5 ${
                                    idx % 2 === 0 ? 'bg-surface/50' : ''
                                }`}
                            >
                                <BeanCombobox
                                    items={beanOptions}
                                    selectedId={row.beanId}
                                    onSelect={(beanId) => onBlendComponentBeanSelect(row.id, beanId)}
                                    onFreeText={(name) =>
                                        onBlendComponentChange(row.id, {
                                            beanId: '',
                                            name,
                                            ...(name === '' ? { costPerKg: null } : {}),
                                        })
                                    }
                                    placeholder={t('pricing.source.selectBean')}
                                    disabled={blendSource === 'saved'}
                                    compact
                                />
                                <input
                                    type="text"
                                    inputMode="decimal"
                                    className={`${inputCls} text-right text-[13px] py-2`}
                                    placeholder="%"
                                    value={formatPctValue(row.ratioPct, lang)}
                                    onChange={(e) =>
                                        onBlendComponentChange(row.id, {
                                            ratioPct: parsePctInput(e.target.value, lang),
                                        })
                                    }
                                    disabled={blendSource === 'saved'}
                                />
                                <input
                                    type="text"
                                    inputMode="numeric"
                                    className={`${inputCls} text-right text-[13px] py-2`}
                                    placeholder={t('pricing.source.greenCostPlaceholder')}
                                    value={row.costPerKg != null ? formatAmount(row.costPerKg, lang) : ''}
                                    onChange={(e) =>
                                        onBlendComponentChange(row.id, {
                                            costPerKg: e.target.value === '' ? null : parseNumericInput(e.target.value),
                                        })
                                    }
                                />
                                {blendSource === 'custom' && blendComponents.length > 1 ? (
                                    <IconButton
                                        variant="surface"
                                        tone="danger"
                                        onClick={() => onRemoveBlendRow(row.id)}
                                    >
                                        <X size={14} strokeWidth={2.5} />
                                    </IconButton>
                                ) : (
                                    <span />
                                )}
                            </div>
                        ))}
                        {blendSource === 'custom' && (
                            <LinkButton onClick={onAddBlendRow} className="mt-1 self-start">
                                <Plus size={14} />
                                {t('pricing.source.addComponent')}
                            </LinkButton>
                        )}
                        {ratioOff && (
                            <div className="flex items-center gap-2 text-xs text-warning bg-warning-bg rounded-xl px-3 py-2 mt-1">
                                <AlertTriangle size={13} className="shrink-0" />
                                <span>{t('pricing.source.ratioSum', { sum: ratioSumDisplay })}</span>
                            </div>
                        )}
                        {missingBeanCost && (
                            <div className="flex items-center gap-2 text-xs text-warning bg-warning-bg rounded-xl px-3 py-2 mt-1">
                                <AlertTriangle size={13} className="shrink-0" />
                                <span>{t('pricing.source.missingCost')}</span>
                                <LinkButton onClick={onGoToBeans} variant="underline">
                                    {t('pricing.source.goToBeans')}
                                </LinkButton>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </PricingSection>
    );
};
