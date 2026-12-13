import {
    CUSTOM_EVENT_LIMIT,
    type EventNameError,
    effectiveCustomShortcuts,
    eventNameError,
    getRoastSettings,
    nextCustomEventShortcut,
    updateRoastSettings,
    useRoastSettings,
} from '@features/active-roast';
import { markDropLabel, roastEventLabel } from '@shared/i18n/roast-event-label';
import { cn } from '@shared/lib/cn';
import { isImeKey } from '@shared/lib/ime';
import { useShortcutCapture } from '@shared/lib/useShortcutCapture';
import {
    formatShortcut,
    type ShortcutBindingResult,
    shortcutCaptureError,
    useShortcutStore,
} from '@shared/store/keyboard-shortcuts';
import { Button } from '@shared/ui/Button';
import { checkboxCls, formErrorCls } from '@shared/ui/form-styles';
import { IconButton } from '@shared/ui/IconButton';
import { Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SettingsCheckRow } from './SettingsOptionRow';
import { SettingsSection } from './SettingsSection';

const nameInputCls =
    'h-8 min-w-0 flex-1 rounded-md border border-border bg-transparent px-3 text-xs text-primary outline-none focus-visible:border-secondary';
const shortcutBtnCls =
    'inline-flex h-7 shrink-0 cursor-pointer items-center rounded-md bg-transparent px-2 text-xs text-secondary ring-primary/30 hover:bg-surface hover:text-primary focus-visible:outline-2 focus-visible:outline-primary aria-pressed:bg-surface aria-pressed:ring-2 disabled:cursor-default disabled:opacity-40';

export function EventButtonSection() {
    const { t } = useTranslation();
    const tk = (key: string) => t(`settings.tabs.roast.${key}`);
    const buttons = useRoastSettings().eventButtons;
    const bindings = useShortcutStore((state) => state.bindings);
    const dialogOpen = useShortcutStore((state) => state.dialogOpen);
    const setRecording = useShortcutStore((state) => state.setRecording);
    const [draft, setDraft] = useState('');
    const [error, setError] = useState<EventNameError | null>(null);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [shortcutError, setShortcutError] = useState<Exclude<ShortcutBindingResult, undefined> | null>(null);
    // The global shortcut dialog takes over key capture, so opening it drops any row being edited.
    const [prevDialogOpen, setPrevDialogOpen] = useState(dialogOpen);
    if (dialogOpen !== prevDialogOpen) {
        setPrevDialogOpen(dialogOpen);
        if (dialogOpen) {
            setEditingId(null);
            setShortcutError(null);
        }
    }
    const atLimit = buttons.custom.length >= CUSTOM_EVENT_LIMIT;
    const takenGlobals = Object.values(bindings).flat();
    const liveShortcuts = effectiveCustomShortcuts(buttons.custom, takenGlobals);

    const save = (next: typeof buttons) => updateRoastSettings({ eventButtons: next });

    const add = () => {
        const nameError = eventNameError(
            draft,
            buttons.custom.map((item) => item.name),
            atLimit,
        );
        if (nameError) {
            setError(nameError);
            return;
        }
        const shortcut = nextCustomEventShortcut([
            ...takenGlobals,
            ...liveShortcuts.filter((key): key is string => Boolean(key)),
        ]);
        save({
            ...buttons,
            custom: [
                ...buttons.custom,
                {
                    id: crypto.randomUUID(),
                    name: draft.trim(),
                    enabled: true,
                    ...(shortcut ? { shortcut } : {}),
                },
            ],
        });
        setDraft('');
        setError(null);
    };

    const shortcutDraft = useShortcutCapture({
        active: editingId !== null && !dialogOpen,
        onCandidate: (chord) => {
            const current = getRoastSettings().eventButtons;
            const globals = Object.values(useShortcutStore.getState().bindings).flat();
            const others = effectiveCustomShortcuts(
                current.custom.filter((row) => row.id !== editingId),
                globals,
            ).filter((item): item is string => Boolean(item));
            const failure = shortcutCaptureError(chord, [...globals, ...others]);
            if (failure) {
                setShortcutError(failure);
                return 'reject';
            }
            setShortcutError(null);
            return 'accept';
        },
        onCommit: (shortcut) => {
            const current = getRoastSettings().eventButtons;
            updateRoastSettings({
                eventButtons: {
                    ...current,
                    custom: current.custom.map((row) => (row.id === editingId ? { ...row, shortcut } : row)),
                },
            });
            setEditingId(null);
            setShortcutError(null);
            setRecording(false);
        },
        onCancel: () => {
            setEditingId(null);
            setShortcutError(null);
            setRecording(false);
        },
    });

    useEffect(() => {
        if (!editingId || dialogOpen) return;
        setRecording(true);
        return () => setRecording(false);
    }, [dialogOpen, editingId, setRecording]);

    return (
        <SettingsSection group="events">
            <SettingsSection.Header title={tk('eventButtons')} description={tk('eventButtonsDescription')} />
            <SettingsSection.Body>
                <SettingsCheckRow
                    type="checkbox"
                    checked={buttons.yellow}
                    label={roastEventLabel('Yellow')}
                    onChange={() => save({ ...buttons, yellow: !buttons.yellow })}
                />
                {/* One first-crack button cycles FC Start → FC End, so both flags move together. */}
                <SettingsCheckRow
                    type="checkbox"
                    checked={buttons.fcStart || buttons.fcEnd}
                    label={t('roastEvent.firstCrack')}
                    onChange={() => {
                        const on = !(buttons.fcStart || buttons.fcEnd);
                        save({ ...buttons, fcStart: on, fcEnd: on });
                    }}
                />
                <SettingsCheckRow
                    type="checkbox"
                    checked={buttons.scStart}
                    label={roastEventLabel('SC Start')}
                    onChange={() => save({ ...buttons, scStart: !buttons.scStart })}
                />
                <SettingsCheckRow type="checkbox" checked disabled label={markDropLabel()} onChange={() => undefined} />
                <div className="flex items-center gap-2 py-2">
                    <input
                        value={draft}
                        maxLength={16}
                        placeholder={tk('eventButtonName')}
                        aria-label={tk('eventButtonName')}
                        aria-invalid={error != null}
                        aria-describedby={error ? 'event-button-name-error' : undefined}
                        className={nameInputCls}
                        onChange={(event) => {
                            setDraft(event.target.value);
                            if (error) setError(null);
                        }}
                        onKeyDown={(event) => {
                            if (isImeKey(event)) return;
                            if (event.key === 'Enter') {
                                event.preventDefault();
                                add();
                            }
                        }}
                    />
                    <Button variant="outline" size="sm" disabled={atLimit} onClick={add}>
                        {tk('eventButtonAdd')}
                    </Button>
                </div>
                {error ? (
                    <p id="event-button-name-error" role="alert" className={cn(formErrorCls, 'm-0')}>
                        {tk(error === 'limit' ? 'eventButtonLimit' : 'eventButtonNameInvalid')}
                    </p>
                ) : null}
                {buttons.custom.map((item, index) => {
                    const live = liveShortcuts[index];
                    const storedConflict = Boolean(item.shortcut) && !live && editingId !== item.id;
                    return (
                        <div key={item.id}>
                            <div className="flex items-start gap-2.5 py-2">
                                <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5">
                                    <input
                                        type="checkbox"
                                        checked={item.enabled}
                                        className={cn(checkboxCls, 'mt-0.5')}
                                        onChange={() =>
                                            save({
                                                ...buttons,
                                                custom: buttons.custom.map((row) =>
                                                    row.id === item.id ? { ...row, enabled: !row.enabled } : row,
                                                ),
                                            })
                                        }
                                    />
                                    <span className="min-w-0 flex-1 text-[13px] font-medium text-primary">
                                        {item.name}
                                    </span>
                                </label>
                                <button
                                    type="button"
                                    className={shortcutBtnCls}
                                    aria-label={t('shortcuts.change', { action: item.name })}
                                    aria-pressed={editingId === item.id}
                                    disabled={dialogOpen || (editingId !== null && editingId !== item.id)}
                                    onClick={() => {
                                        setEditingId(item.id);
                                        setShortcutError(null);
                                    }}
                                >
                                    <kbd className="whitespace-nowrap font-sans">
                                        {editingId === item.id
                                            ? shortcutDraft
                                                ? formatShortcut(shortcutDraft)
                                                : t('shortcuts.pressKeys')
                                            : live
                                              ? formatShortcut(live)
                                              : item.shortcut
                                                ? formatShortcut(item.shortcut)
                                                : tk('eventButtonShortcutUnset')}
                                    </kbd>
                                </button>
                                <IconButton
                                    size="sm"
                                    tone="danger"
                                    aria-label={tk('eventButtonRemove')}
                                    onClick={() =>
                                        save({
                                            ...buttons,
                                            custom: buttons.custom.filter((row) => row.id !== item.id),
                                        })
                                    }
                                >
                                    <Trash2 size={14} />
                                </IconButton>
                            </div>
                            {editingId === item.id && shortcutError ? (
                                <p role="alert" className={cn(formErrorCls, 'm-0 pb-1')}>
                                    {t(`shortcuts.errors.${shortcutError}`)}
                                </p>
                            ) : null}
                            {storedConflict ? (
                                <p role="alert" className={cn(formErrorCls, 'm-0 pb-1')}>
                                    {t('shortcuts.errors.conflict')}
                                </p>
                            ) : null}
                        </div>
                    );
                })}
                {editingId ? (
                    <p role="status" className="m-0 text-xs text-secondary">
                        {t('shortcuts.recordingHint')}
                    </p>
                ) : null}
            </SettingsSection.Body>
        </SettingsSection>
    );
}
