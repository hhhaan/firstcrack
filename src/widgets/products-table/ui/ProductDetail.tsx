import { runningBalances } from '@entities/bean-stock-event';
import type { Product } from '@entities/product';
import { useProductStockEvents } from '@entities/product-stock-event';
import { InlineAdjustForm, parseAdjustUnits } from '@features/adjust-stock';
import { cn } from '@shared/lib/cn';
import { Button } from '@shared/ui/Button';
import { InlineField, InlineForm, inlineFieldCls } from '@shared/ui/InlineForm';
import { InspectorFacts, InspectorHeader, InspectorSection } from '@shared/ui/Inspector';
import { LedgerHistory } from '@shared/ui/LedgerHistory';
import { RowActionMenu } from '@shared/ui/RowActionMenu';
import { UnitInput } from '@shared/ui/UnitInput';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

/** `listByProduct` loads this many rows, so a full page may hide older ones. */
const HISTORY_LIMIT = 50;

interface PackageFormProps {
    saving: boolean;
    onPackage: (units: number) => Promise<boolean>;
    onClose: () => void;
}

const PackageForm = ({ saving, onPackage, onClose }: PackageFormProps) => {
    const { t } = useTranslation();
    const amountRef = useRef<HTMLInputElement>(null);
    const [amount, setAmount] = useState('');

    const submit = async () => {
        const units = parseAdjustUnits(amount);
        if (units == null) return amountRef.current?.focus();
        if (await onPackage(units)) onClose();
    };

    return (
        <InlineForm submitLabel={t('inventory.products.inbound')} saving={saving} onSubmit={submit} onClose={onClose}>
            <InlineField label={t('inventory.products.inboundUnits')}>
                <UnitInput
                    ref={amountRef}
                    autoFocus
                    unit={t('inventory.products.unitSuffix')}
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="0"
                    className={cn(inlineFieldCls, 'pr-12')}
                    value={amount}
                    onChange={(event) => setAmount(event.target.value.replace(/[^0-9.]/g, ''))}
                />
            </InlineField>
        </InlineForm>
    );
};

interface ProductDetailProps {
    userId: string;
    product: Product;
    /** Bags; undefined while the balance is unknown. */
    units: number | undefined;
    source: string;
    packaging: boolean;
    /** Resolves true once booked. */
    onPackage: (units: number) => Promise<boolean>;
    shortage: string | null;
    onEdit: () => void;
    onMapChannel: () => void;
    onDelete: () => void;
    onRestore: () => void;
    restoring: boolean;
    onClose: () => void;
}

/** Side panel of one finished product. Mount it with `key={product.id}`. */
export const ProductDetail = ({
    userId,
    product,
    units,
    source,
    packaging,
    onPackage,
    shortage,
    onEdit,
    onMapChannel,
    onDelete,
    onRestore,
    restoring,
    onClose,
}: ProductDetailProps) => {
    const { t } = useTranslation();
    const panelRef = useRef<HTMLDivElement>(null);
    const [form, setForm] = useState<'package' | 'adjust' | null>(null);
    const history = useProductStockEvents(userId, product.id);
    const events = history.data ?? [];
    const balances =
        units === undefined
            ? null
            : runningBalances(
                  events.map((e) => ({ delta_grams: e.delta_units })),
                  units,
              );
    const archived = !product.is_active;

    const closeForm = () => {
        setForm(null);
        // The focused field is gone; keep focus in the panel so Escape still closes it.
        panelRef.current?.focus();
    };

    return (
        <div ref={panelRef} tabIndex={-1} className="outline-none">
            <InspectorHeader
                title={product.name}
                actions={
                    !archived && (
                        <RowActionMenu
                            label={t('common.more')}
                            actions={[
                                { label: t('common.edit'), onSelect: onEdit },
                                { label: t('orders.mapping.channelButton'), onSelect: onMapChannel },
                                { label: t('common.delete'), onSelect: onDelete, tone: 'danger' },
                            ]}
                        />
                    )
                }
                onClose={onClose}
            />
            <div
                className={cn(
                    'mt-4 text-3xl leading-9 tabular-nums text-primary',
                    units !== undefined && units < 0 && 'text-danger',
                )}
            >
                {units ?? '—'}
                <span className="ml-1 text-sm text-muted">{t('inventory.products.unitSuffix')}</span>
            </div>
            {shortage && <p className="mt-1 text-warning">{shortage}</p>}

            {archived ? (
                <Button size="sm" variant="secondary" className="mt-4 w-full" disabled={restoring} onClick={onRestore}>
                    {t('orders.product.restore')}
                </Button>
            ) : form === 'package' ? (
                <PackageForm saving={packaging} onPackage={onPackage} onClose={closeForm} />
            ) : form === 'adjust' ? (
                <InlineAdjustForm
                    target={{ kind: 'product', productId: product.id }}
                    current={units}
                    onClose={closeForm}
                />
            ) : (
                <div className="mt-4 grid grid-cols-2 gap-2">
                    <Button size="sm" variant="secondary" disabled={packaging} onClick={() => setForm('package')}>
                        {t('inventory.products.inbound')}
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setForm('adjust')}>
                        {t('beanDetail.menu.adjust')}
                    </Button>
                </div>
            )}

            <InspectorSection title={t('inventory.products.about')}>
                <InspectorFacts
                    facts={[
                        { label: t('inventory.products.col.source'), value: source },
                        { label: t('inventory.products.col.weight'), value: `${product.net_weight_grams} g` },
                        { label: t('inventory.products.col.sku'), value: product.sku },
                    ]}
                />
            </InspectorSection>

            {history.isError && !history.data ? (
                <p className="mt-5 text-warning">{t('inventory.stockLoad.historyError')}</p>
            ) : (
                <LedgerHistory
                    format={String}
                    partial={events.length >= HISTORY_LIMIT}
                    rows={events.map((e, i) => ({
                        id: e.id,
                        createdAt: e.created_at,
                        label: t(`inventory.event.${e.event_type}`, { defaultValue: e.event_type }),
                        delta: e.delta_units,
                        balance: balances?.[i] ?? null,
                        note: e.note,
                    }))}
                />
            )}
        </div>
    );
};
