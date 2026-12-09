import type { ProfileSource } from '@entities/roast-profile';
import { checkboxCls, filledInputCls, sectionLabelCls } from '@shared/ui/form-styles';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

export const ProfileDefaultSourceFields = ({
    beans,
    blends,
    sources,
    setSources,
}: {
    beans: { id: string; name: string }[];
    blends: { id: string; name: string }[];
    sources: ProfileSource[];
    setSources: (sources: ProfileSource[]) => void;
}) => {
    const { t } = useTranslation();
    const [search, setSearch] = useState('');
    const groups = [
        { kind: 'bean' as const, label: t('newProfileModal.singleOrigin'), items: beans },
        { kind: 'blend' as const, label: t('newProfileModal.blend'), items: blends },
    ];
    return (
        <fieldset className="m-0 min-w-0 border-0 p-0">
            <legend className={`${sectionLabelCls} p-0`}>{t('newProfileModal.registeredSources')}</legend>
            <p className="mt-0 mb-2 text-[11px] leading-snug text-muted">
                {t('newProfileModal.registeredSourcesHint')}
            </p>
            <input
                aria-label={t('newProfileModal.searchSources')}
                placeholder={t('newProfileModal.searchSources')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className={`${filledInputCls} mb-2`}
            />
            <div className="max-h-[420px] space-y-2.5 overflow-y-auto">
                {groups.map((group) => (
                    <div key={group.kind}>
                        <p className="mt-0 mb-1 text-[11px] font-semibold text-muted">{group.label}</p>
                        {group.items
                            .filter((item) => item.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
                            .map((item) => {
                                const checked = sources.some((s) =>
                                    group.kind === 'bean' ? s.bean_id === item.id : s.blend_id === item.id,
                                );
                                return (
                                    <label
                                        key={item.id}
                                        className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-[13px] text-primary hover:bg-surface"
                                    >
                                        <input
                                            className={checkboxCls}
                                            type="checkbox"
                                            checked={checked}
                                            onChange={() =>
                                                setSources(
                                                    checked
                                                        ? sources.filter((s) =>
                                                              group.kind === 'bean'
                                                                  ? s.bean_id !== item.id
                                                                  : s.blend_id !== item.id,
                                                          )
                                                        : [
                                                              ...sources,
                                                              {
                                                                  bean_id: group.kind === 'bean' ? item.id : null,
                                                                  blend_id: group.kind === 'blend' ? item.id : null,
                                                              },
                                                          ],
                                                )
                                            }
                                        />
                                        <span className="list-name">{item.name}</span>
                                    </label>
                                );
                            })}
                    </div>
                ))}
            </div>
        </fieldset>
    );
};
