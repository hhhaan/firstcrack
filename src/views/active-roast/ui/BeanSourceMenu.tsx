import { Popover, PopoverContent, PopoverTrigger } from '@shared/ui/popover/Popover';
import { Check, ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

const itemCls =
    'relative flex w-full min-w-0 cursor-pointer items-center overflow-hidden rounded-md py-1.5 pr-2.5 pl-7 text-left text-[13px] tracking-[0.14px] text-secondary hover:bg-surface hover:text-primary';
const checkedCls = 'font-medium text-primary';

type BeanSourceItem = { value: string; label: string; detail?: string };
export type BeanSourceGroup = { label: string; items: BeanSourceItem[] };
/** Today's open batches. `value` is the linked batch id, or null when none is linked. */
export type ScheduleSourceGroup = BeanSourceGroup & { value: string | null; onSelect: (id: string) => void };

export const BeanSourceMenu = ({
    value,
    groups,
    scheduleGroup = null,
    disabled = false,
    onSelect,
}: {
    value: string;
    groups: BeanSourceGroup[];
    scheduleGroup?: ScheduleSourceGroup | null;
    disabled?: boolean;
    onSelect: (value: string) => void;
}) => {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const choose = (next: string) => {
        setOpen(false);
        onSelect(next);
    };
    const scheduleChecked = scheduleGroup?.items.some((item) => item.value === scheduleGroup.value) ?? false;
    const setMenuOpen = (next: boolean) => {
        if (!disabled) setOpen(next);
    };

    return (
        <Popover open={disabled ? false : open} onOpenChange={setMenuOpen}>
            <PopoverTrigger asChild>
                <button
                    type="button"
                    aria-label={t('activeRoast.summary.bean')}
                    data-value={value}
                    disabled={disabled}
                    className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded border-none bg-transparent p-0 text-muted outline-none focus-visible:outline-2 focus-visible:outline-(--color-primary) disabled:cursor-default"
                >
                    <ChevronDown size={18} />
                </button>
            </PopoverTrigger>
            <PopoverContent
                align="start"
                sideOffset={6}
                className="w-max min-w-72 max-w-[32rem] overflow-hidden rounded-lg border border-black/15 bg-main-bg p-1 shadow-[0_2px_10px_rgba(0,0,0,0.06)]"
            >
                <div className="max-h-72 overflow-x-hidden overflow-y-auto">
                    {scheduleGroup && scheduleGroup.items.length > 0 && (
                        <div className="mb-1 border-b border-border-subtle pb-1">
                            <GroupLabel>{scheduleGroup.label}</GroupLabel>
                            {scheduleGroup.items.map((item) => (
                                <SourceRow
                                    key={item.value}
                                    label={item.label}
                                    detail={item.detail}
                                    checked={item.value === scheduleGroup.value}
                                    onChoose={() => {
                                        setOpen(false);
                                        scheduleGroup.onSelect(item.value);
                                    }}
                                />
                            ))}
                        </div>
                    )}
                    <SourceRow
                        label={t('activeRoast.header.noBeanSelected')}
                        checked={!scheduleChecked && value === ''}
                        onChoose={() => choose('')}
                    />
                    {groups.map((group) => (
                        <div key={group.label}>
                            <GroupLabel>{group.label}</GroupLabel>
                            {group.items.map((item, index) => (
                                <SourceRow
                                    key={`${group.label}:${item.value}:${index}`}
                                    label={item.label}
                                    checked={!scheduleChecked && item.value !== '' && item.value === value}
                                    onChoose={() => choose(item.value)}
                                />
                            ))}
                        </div>
                    ))}
                </div>
            </PopoverContent>
        </Popover>
    );
};

const GroupLabel = ({ children }: { children: string }) => (
    <div className="px-2 pt-2 pb-0.5 text-[11px] tracking-[0.04em] text-muted">{children}</div>
);

const SourceRow = ({
    label,
    detail,
    checked,
    onChoose,
}: {
    label: string;
    detail?: string;
    checked: boolean;
    onChoose: () => void;
}) => (
    <button
        type="button"
        className={checked ? `${itemCls} ${checkedCls}` : itemCls}
        aria-current={checked ? 'true' : undefined}
        onClick={onChoose}
    >
        {checked && <MenuCheck />}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {detail && <span className="ml-3 shrink-0 text-xs font-normal text-muted tabular-nums">{detail}</span>}
    </button>
);

const MenuCheck = () => (
    <Check size={11} strokeWidth={2.5} className="absolute left-2 text-primary" aria-hidden="true" />
);
