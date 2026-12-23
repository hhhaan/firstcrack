import {
    groupRoastersByBrand,
    listProtocols,
    ROASTER_REGISTRY,
    type RoasterLock,
    roasterLock,
    roasterLockMessageKey,
} from '@entities/machine';
import { cn } from '@shared/lib/cn';
import { useAccountPlan } from '@shared/lib/features/useAccountPlan';
import { advanceFrom } from '@shared/lib/form-focus';
import { Badge } from '@shared/ui/Badge';
import { ComboboxPopover } from '@shared/ui/ComboboxPopover';
import { FormSelect } from '@shared/ui/FormSelect';
import { capsLabelCls, inputCls, labelCls, selectCls } from '@shared/ui/form-styles';
import { ChevronDown, Lock } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MachineModalTab } from '../model/types';

const PROTOCOLS = listProtocols(ROASTER_REGISTRY);
/** Brands roasters look up first. Unlisted brands follow, alphabetically. */
const BRAND_ORDER = [
    'Giesen',
    'Probat',
    'Loring',
    'Diedrich',
    'Bühler',
    'Proaster',
    'Easyster',
    'Kaleido',
    'Buja Roaster',
    'Trinitas',
    'Phidget',
];
const brandRank = (brand: string) => {
    const index = BRAND_ORDER.indexOf(brand);
    return index === -1 ? BRAND_ORDER.length : index;
};
const ROASTER_GROUPS = Object.entries(groupRoastersByBrand(ROASTER_REGISTRY))
    .map(([brand, items]) => ({
        brand,
        // Seeded when profiles.simulator_enabled is on. Not a public roaster choice.
        items: items.filter(({ key, def }) => def.protocol !== 'virtual' && key !== 'loring_smart_roast_auto'),
    }))
    .filter((group) => group.items.length > 0)
    .sort((a, b) => brandRank(a.brand) - brandRank(b.brand) || a.brand.localeCompare(b.brand));

type RoasterModelListProps = {
    id: string;
    query: string;
    selectedKey: string;
    onSelect: (key: string) => void;
    /** Brand groups flow into three columns (the inline picker before a roaster is chosen). */
    columns?: boolean;
};

/** Roaster options grouped by brand, with plan locks. Shared by the dropdown and the inline picker. */
const RoasterModelList = ({ id, query, selectedKey, onSelect, columns = false }: RoasterModelListProps) => {
    const { t } = useTranslation();
    const accountPlan = useAccountPlan();
    const [lockHint, setLockHint] = useState<RoasterLock | null>(null);
    const groups = useMemo(() => {
        const needle = query.trim().toLowerCase();
        if (!needle) return ROASTER_GROUPS;
        return ROASTER_GROUPS.map(({ brand, items }) => ({
            brand,
            items: brand.toLowerCase().includes(needle)
                ? items
                : items.filter(({ def }) =>
                      [def.display_name, ...def.models].some((value) => value.toLowerCase().includes(needle)),
                  ),
        })).filter(({ items }) => items.length > 0);
    }, [query]);

    return (
        <div id={id} role="listbox">
            {groups.length === 0 && <p className="px-3 py-3 text-sm text-muted">{t('addMachine.noRoasterResults')}</p>}
            <div className={cn(columns && 'columns-3 gap-6')}>
                {groups.map(({ brand, items }) => (
                    <div key={brand} className={cn(columns && 'break-inside-avoid pb-3')}>
                        <div className={cn(capsLabelCls, 'bg-surface px-3 py-1', columns && 'rounded-md')}>{brand}</div>
                        {items.map(({ key, def }) => {
                            const lock = roasterLock(key, accountPlan);
                            const locked = lock !== null;
                            const selected = key === selectedKey;
                            return (
                                <button
                                    key={key}
                                    type="button"
                                    role="option"
                                    aria-selected={selected}
                                    aria-disabled={locked}
                                    title={def.display_name}
                                    className={cn(
                                        'flex w-full items-center gap-2 py-1 pr-3 pl-5 text-left text-sm',
                                        columns && 'rounded-md',
                                        locked
                                            ? 'cursor-not-allowed text-muted'
                                            : 'cursor-pointer text-secondary hover:bg-surface',
                                        selected && !locked && 'font-medium text-primary',
                                    )}
                                    onClick={() => {
                                        if (locked) {
                                            setLockHint(lock);
                                            return;
                                        }
                                        setLockHint(null);
                                        onSelect(key);
                                    }}
                                >
                                    <span className="min-w-0 flex-1 truncate">{def.display_name}</span>
                                    {locked && (
                                        <>
                                            <Lock size={12} className="shrink-0 text-muted" aria-hidden />
                                            <Badge
                                                size="sm"
                                                className="bg-palette-teal/15 text-[11px] font-bold text-palette-teal"
                                            >
                                                {lock === 'starter_capacity' ? 'Pro' : 'Enterprise'}
                                            </Badge>
                                        </>
                                    )}
                                </button>
                            );
                        })}
                    </div>
                ))}
            </div>
            {lockHint && (
                <div className="flex items-center gap-1.5 border-t border-black/6 px-3 py-2 text-xs text-palette-teal">
                    <Lock size={12} className="shrink-0" aria-hidden />
                    {t(roasterLockMessageKey(lockHint))}
                </div>
            )}
        </div>
    );
};

type RoasterModelPickerProps = { selectRoaster: (key: string) => void; className?: string };

/** Before a roaster is chosen: search plus the full brand list fill the dialog body. */
export const RoasterModelPicker = ({ selectRoaster, className }: RoasterModelPickerProps) => {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const searchRef = useRef<HTMLInputElement>(null);

    return (
        <div className={cn('min-w-0', className)}>
            <div className="sticky top-0 z-10 bg-main-bg pb-3">
                <input
                    ref={searchRef}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={t('addMachine.searchRoaster')}
                    aria-label={t('addMachine.searchRoaster')}
                    role="combobox"
                    aria-expanded
                    aria-controls="roaster-model-picker"
                    aria-autocomplete="list"
                    className={inputCls}
                />
            </div>
            <RoasterModelList
                id="roaster-model-picker"
                query={query}
                selectedKey=""
                onSelect={(key) => {
                    selectRoaster(key);
                    advanceFrom(searchRef.current);
                }}
                columns
            />
        </div>
    );
};

function RoasterModelSelect({
    id,
    isEdit,
    selectedKey,
    selectRoaster,
}: {
    id: string;
    isEdit: boolean;
    selectedKey: string;
    selectRoaster: (key: string) => void;
}) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const searchRef = useRef<HTMLInputElement>(null);
    const selectedName = selectedKey in ROASTER_REGISTRY ? ROASTER_REGISTRY[selectedKey].display_name : '';

    useEffect(() => {
        if (open) searchRef.current?.focus();
    }, [open]);

    const changeOpen = (next: boolean) => {
        setOpen(next);
        if (!next) setQuery('');
    };

    return (
        <ComboboxPopover
            open={open}
            onOpenChange={changeOpen}
            anchorClassName="relative"
            className="max-h-64 overflow-y-auto"
            anchor={
                <>
                    {open ? (
                        <input
                            id={id}
                            ref={searchRef}
                            value={query}
                            onChange={(event) => setQuery(event.target.value)}
                            placeholder={t('addMachine.searchRoaster')}
                            aria-label={t('addMachine.searchRoaster')}
                            role="combobox"
                            aria-expanded={open}
                            aria-controls="roaster-model-list"
                            aria-autocomplete="list"
                            className={cn(selectCls, 'pr-10 placeholder:text-muted')}
                        />
                    ) : (
                        <button
                            id={id}
                            type="button"
                            className={cn(
                                selectCls,
                                'text-left',
                                !selectedName && 'text-muted',
                                isEdit && 'cursor-default opacity-70',
                            )}
                            disabled={isEdit}
                            data-form-field
                            data-value={selectedKey}
                            aria-haspopup="listbox"
                            aria-expanded={false}
                            onClick={() => setOpen(true)}
                        >
                            {selectedName || t('addMachine.selectRoaster')}
                        </button>
                    )}
                    <button
                        type="button"
                        aria-label={open ? t('common.close') : t('addMachine.selectRoaster')}
                        disabled={isEdit}
                        className="absolute inset-y-0 right-0 flex w-10 items-center justify-center border-none bg-transparent text-muted"
                        onClick={() => changeOpen(!open)}
                    >
                        <ChevronDown size={16} strokeWidth={2} />
                    </button>
                </>
            }
        >
            <RoasterModelList
                id="roaster-model-list"
                query={query}
                selectedKey={selectedKey}
                onSelect={(key) => {
                    selectRoaster(key);
                    changeOpen(false);
                    advanceFrom(searchRef.current);
                }}
            />
        </ComboboxPopover>
    );
}

type Props = {
    isEdit: boolean;
    isCustom: boolean;
    tab: MachineModalTab;
    switchTab: (next: MachineModalTab) => void;
    selectedKey: string;
    selectRoaster: (key: string) => void;
    customName: string;
    setCustomName: (v: string) => void;
    customBrand: string;
    setCustomBrand: (v: string) => void;
    customProtocol: string;
    selectCustomProtocol: (protocol: string) => void;
};

export const ConnectionMethodSection = ({
    isEdit,
    isCustom,
    selectedKey,
    selectRoaster,
    customName,
    setCustomName,
    customBrand,
    setCustomBrand,
    customProtocol,
    selectCustomProtocol,
}: Props) => {
    const { t } = useTranslation();
    const roasterModelId = useId();

    return (
        <>
            {/* 기타 / 직접 입력 탭 임시 숨김
            {!isEdit && (
                <div className="flex bg-surface p-1 rounded-2xl shadow-(--shadow-inset)">
                    <button
                        type="button"
                        onClick={() => switchTab('supported')}
                        className={tabCls(tab === 'supported')}
                    >
                        {t('addMachine.tabSupported')}
                    </button>
                    <button type="button" onClick={() => switchTab('custom')} className={tabCls(tab === 'custom')}>
                        {t('addMachine.tabCustom')}
                    </button>
                </div>
            )}
            */}

            {/* Connection method: known roaster model */}
            {!isCustom && (
                <div>
                    <label htmlFor={roasterModelId} className={labelCls}>
                        {t('addMachine.roasterModel')}
                    </label>
                    <RoasterModelSelect
                        id={roasterModelId}
                        isEdit={isEdit}
                        selectedKey={selectedKey}
                        selectRoaster={selectRoaster}
                    />
                </div>
            )}

            {/* Connection method: custom name / brand / protocol */}
            {isCustom && (
                <div className="grid grid-cols-1 gap-3 border-b border-border-subtle pb-4 sm:grid-cols-3">
                    <div className="min-w-0">
                        <label htmlFor="machine-custom-name" className={labelCls}>
                            {t('addMachine.customName')}
                            {!isEdit && <span className="text-danger"> *</span>}
                        </label>
                        <input
                            id="machine-custom-name"
                            className={cn(inputCls, isEdit && 'opacity-70 cursor-default')}
                            type="text"
                            value={customName}
                            onChange={(e) => setCustomName(e.target.value)}
                            placeholder={t('addMachine.customNamePlaceholder')}
                            disabled={isEdit}
                        />
                    </div>
                    <div className="min-w-0">
                        <label htmlFor="machine-custom-brand" className={labelCls}>
                            {t('addMachine.customBrand')}
                        </label>
                        <input
                            id="machine-custom-brand"
                            className={cn(inputCls, isEdit && 'opacity-70 cursor-default')}
                            type="text"
                            value={customBrand}
                            onChange={(e) => setCustomBrand(e.target.value)}
                            placeholder={t('addMachine.customBrandPlaceholder')}
                            disabled={isEdit}
                        />
                    </div>
                    <div className="min-w-0">
                        <label htmlFor="machine-custom-protocol" className={labelCls}>
                            {t('addMachine.protocol')}
                            <span className="text-danger"> *</span>
                        </label>
                        <FormSelect
                            id="machine-custom-protocol"
                            className={cn(isEdit && 'opacity-70 cursor-default')}
                            value={customProtocol}
                            onChange={(e) => selectCustomProtocol(e.target.value)}
                            disabled={isEdit}
                        >
                            <option value="">{t('addMachine.selectProtocol')}</option>
                            {PROTOCOLS.map((p) => (
                                <option key={p} value={p}>
                                    {p.toUpperCase()}
                                </option>
                            ))}
                        </FormSelect>
                    </div>
                </div>
            )}
        </>
    );
};
