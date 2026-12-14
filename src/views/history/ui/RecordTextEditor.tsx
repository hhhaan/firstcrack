import { useUpdateRoastSession } from '@entities/roast';
import { formatRoastNote } from '@features/active-roast/lib/roast-note';
import { cn } from '@shared/lib/cn';
import { commitEditTime, isPartialTime, parseEditTime } from '@shared/lib/time-edit';
import { useTimeEditRoot } from '@shared/lib/useTimeEditRoot';
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { inputSmCls } from '@shared/ui/form-styles';
import { IconButton } from '@shared/ui/IconButton';
import { Plus, Trash2 } from 'lucide-react';
import { type CompositionEvent, type FocusEvent, type KeyboardEvent, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRecordWriteAccess } from '../hooks/useRecordWriteAccess';
import { useRoastRecordSave } from '../hooks/useRoastRecordSave';
import { insertRecordedNote, recordedNotes, removeRecordedNote, updateRecordedNote } from '../lib/recorded-notes';

const isImeKey = (event: KeyboardEvent) =>
    event.nativeEvent.isComposing || event.key === 'Process' || event.nativeEvent.keyCode === 229;

const inputIsComposing = (event: { nativeEvent: Event }) =>
    'isComposing' in event.nativeEvent && Boolean(event.nativeEvent.isComposing);

const loggedTimes = (logged: ReturnType<typeof recordedNotes>): Record<string, string> =>
    Object.fromEntries(logged.map((note) => [note.id ?? `legacy:${note.index}`, note.time]));

const NotesHeading = ({ title, hint }: { title: string; hint: string }) => (
    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="m-0 text-xs font-medium text-secondary">{title}</h3>
        <span className="text-[11px] text-muted">{hint}</span>
    </div>
);

/** Batch memo (`roast_sessions.notes`, off the chart), then the timed notes recorded on the roast log. */
export const RecordTextEditor = ({ session }: { session: RoastSessionWithRelations }) => {
    const { t } = useTranslation();
    const { workspaceOwnerId, canWrite: canWriteSummary } = useRecordWriteAccess(session);
    const { mutateAsync, isPending: summaryPending } = useUpdateRoastSession(workspaceOwnerId);
    const record = useRoastRecordSave(session);
    const stored = session.notes ?? '';
    const logged = useMemo(() => recordedNotes(session.events), [session.events]);
    const [drafts, setDrafts] = useState(() => loggedTimes(logged));
    const [seenLogged, setSeenLogged] = useState(logged);
    if (seenLogged !== logged) {
        setSeenLogged(logged);
        setDrafts(loggedTimes(logged));
    }
    const [addTime, setAddTime] = useState('');
    const [addReady, setAddReady] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [timeError, setTimeError] = useState<string | null>(null);
    const [seenNotes, setSeenNotes] = useState(stored);
    if (seenNotes !== stored) {
        setSeenNotes(stored);
        setError(null);
    }
    const setTimeRoot = useTimeEditRoot((key, value) => {
        setTimeError((current) => (current === key ? null : current));
        if (key === 'new') {
            setAddTime(value);
            return;
        }
        setDrafts((prev) => ({ ...prev, [key]: value }));
    });
    const skipSave = useRef(false);
    const skipLogged = useRef<string | null>(null);
    const saving = useRef(false);
    const addCommentRef = useRef<HTMLInputElement>(null);
    const commentRefs = useRef(new Map<string, HTMLInputElement>());
    const composingInputs = useRef(new WeakSet<HTMLElement>());
    const blurWait = useRef(new WeakMap<HTMLElement, () => void>());
    const addAfterIme = useRef(false);
    // The batch memo stays open even once timed notes exist: a description of the batch must never
    // have to go through a timed note, which the chart draws as an event.
    const showSummary = canWriteSummary || stored.trim() !== '' || logged.length === 0;
    const writeLine = record.canWrite
        ? 'underline decoration-border decoration-1 underline-offset-4'
        : 'read-only:cursor-default';

    const onCompStart = (event: CompositionEvent<HTMLElement>) => {
        composingInputs.current.add(event.currentTarget);
    };
    const finishIme = (event: CompositionEvent<HTMLElement>) => {
        composingInputs.current.delete(event.currentTarget);
        const pending = blurWait.current.get(event.currentTarget);
        if (!pending) return;
        blurWait.current.delete(event.currentTarget);
        pending();
    };
    const blurWhenImeDone = (event: FocusEvent<HTMLElement>, commit: () => void) => {
        if (composingInputs.current.has(event.currentTarget)) {
            blurWait.current.set(event.currentTarget, commit);
            return;
        }
        commit();
    };

    const saveSummary = async (el: HTMLTextAreaElement) => {
        if (skipSave.current) {
            skipSave.current = false;
            return;
        }
        if (!canWriteSummary || summaryPending || saving.current) return;
        const next = el.value.trim() || null;
        if (next === (stored.trim() || null)) {
            el.value = stored;
            setError(null);
            return;
        }
        setError(null);
        saving.current = true;
        try {
            await mutateAsync({ id: session.id, notes: next });
            if (el.isConnected) el.value = next ?? '';
        } catch {
            // The global mutation toast reports it; the textarea keeps the typed text.
        } finally {
            saving.current = false;
        }
    };

    const saveLogged = async (id: string, commentRaw: string) => {
        if (skipLogged.current === id) {
            skipLogged.current = null;
            return;
        }
        const note = logged.find((item) => item.id === id);
        if (!note || !record.canWrite || record.isPending || saving.current) return;
        const committed = commitEditTime(drafts[id] ?? note.time);
        const timeSec = parseEditTime(committed);
        if (timeSec == null) {
            setTimeError(id);
            return;
        }
        const comment = commentRaw.trim();
        if (timeSec === note.timeSec && comment === note.comment) {
            setTimeError((current) => (current === id ? null : current));
            return;
        }
        const events = updateRecordedNote(session.events, note.index, timeSec, comment);
        if (!events) return;
        setError(null);
        setTimeError(null);
        saving.current = true;
        try {
            await record.saveEvents(events);
        } catch (err) {
            setError(record.errorText(err));
        } finally {
            saving.current = false;
        }
    };

    const removeLogged = async (id: string) => {
        if (!record.canWrite || record.isPending || saving.current) return;
        const note = logged.find((item) => item.id === id);
        if (!note) return;
        const events = removeRecordedNote(session.events, note.index);
        if (!events) return;
        setError(null);
        saving.current = true;
        try {
            await record.saveEvents(events);
        } catch (err) {
            setError(record.errorText(err));
        } finally {
            saving.current = false;
        }
    };

    const addLogged = async (rawComment: string) => {
        if (!record.canWrite || record.isPending || saving.current) return;
        const comment = rawComment.trim();
        // The empty field shows 00:00. Treat that placeholder as the time.
        const timeSec = parseEditTime(commitEditTime(addTime.trim() === '' ? '0:00' : addTime));
        if (!comment) return;
        if (timeSec == null) {
            setTimeError('new');
            return;
        }
        setError(null);
        setTimeError(null);
        saving.current = true;
        try {
            await record.saveEvents(insertRecordedNote(session.events, timeSec, comment));
            setAddTime('');
            setAddReady(false);
            if (addCommentRef.current) addCommentRef.current.value = '';
        } catch (err) {
            setError(record.errorText(err));
        } finally {
            saving.current = false;
        }
    };

    const commitAdd = () => {
        const el = addCommentRef.current;
        if (!el) return;
        if (composingInputs.current.has(el)) {
            addAfterIme.current = true;
            el.blur();
            if (!addAfterIme.current) return;
            addAfterIme.current = false;
        }
        void addLogged(el.value);
    };

    return (
        <div className="space-y-4">
            {showSummary && (
                <div>
                    <NotesHeading
                        title={t('history.recordText.batchMemo')}
                        hint={t('history.recordText.batchMemoHint')}
                    />
                    <textarea
                        key={stored}
                        data-testid="history-record-notes"
                        aria-label={t('history.recordText.batchMemo')}
                        defaultValue={stored}
                        placeholder={t(canWriteSummary ? 'history.recordText.batchMemoPlaceholder' : 'history.noNotes')}
                        readOnly={!canWriteSummary}
                        disabled={summaryPending}
                        rows={3}
                        autoComplete="off"
                        spellCheck={false}
                        onCompositionStart={onCompStart}
                        onCompositionEnd={finishIme}
                        onBlur={(event) => {
                            const el = event.currentTarget;
                            blurWhenImeDone(event, () => void saveSummary(el));
                        }}
                        onKeyDown={(event) => {
                            if (isImeKey(event)) return;
                            if (event.key !== 'Escape') return;
                            event.preventDefault();
                            event.currentTarget.value = stored;
                            setError(null);
                            if (document.activeElement === event.currentTarget) {
                                skipSave.current = true;
                                event.currentTarget.blur();
                            }
                        }}
                        className={cn(
                            inputSmCls,
                            'w-full resize-y leading-5 read-only:cursor-default read-only:border-transparent read-only:focus-visible:border-transparent read-only:bg-transparent read-only:px-0',
                        )}
                    />
                </div>
            )}
            {(logged.length > 0 || record.canWrite) && (
                <div className={cn(showSummary && 'border-t border-border-subtle pt-4')}>
                    <NotesHeading
                        title={t('history.recordText.timedNotes')}
                        hint={t('history.recordText.timedNotesHint')}
                    />
                    <ul ref={setTimeRoot} className="m-0 list-none p-0">
                        {logged.map((note) => {
                            const id = note.id ?? `legacy:${note.index}`;
                            const time = drafts[id] ?? note.time;
                            const controls = formatRoastNote(
                                { gas: note.gas, airflow: note.airflow, drum: note.drum, virtual: note.virtual },
                                ' · ',
                                session.machine_id,
                            );
                            const commentNow = () => commentRefs.current.get(id)?.value ?? note.comment;
                            return (
                                <li
                                    key={id}
                                    className="flex items-start gap-3 border-b border-border-subtle py-2 first:pt-0"
                                >
                                    <input
                                        data-testid="history-recorded-note-time"
                                        data-time-key={id}
                                        aria-label={`${note.time} ${t('history.edit.time')}`}
                                        value={time}
                                        inputMode="numeric"
                                        autoComplete="off"
                                        spellCheck={false}
                                        readOnly={!record.canWrite || !note.id}
                                        disabled={record.isPending}
                                        onChange={(event) => {
                                            if (inputIsComposing(event)) return;
                                            if (!isPartialTime(event.target.value)) {
                                                event.target.value = time;
                                                return;
                                            }
                                            setDrafts((prev) => ({ ...prev, [id]: event.target.value }));
                                            setTimeError((current) => (current === id ? null : current));
                                        }}
                                        onCompositionEnd={(event) => {
                                            const next = event.currentTarget.value;
                                            if (!isPartialTime(next)) {
                                                event.currentTarget.value = time;
                                                return;
                                            }
                                            setDrafts((prev) => ({ ...prev, [id]: next }));
                                        }}
                                        onBlur={() => void saveLogged(id, commentNow())}
                                        onKeyDown={(event) => {
                                            if (isImeKey(event)) return;
                                            if (event.key === 'Enter') event.currentTarget.blur();
                                        }}
                                        className="w-13 shrink-0 border-0 rounded-md bg-surface px-1.5 text-center font-mono text-xs leading-6 text-secondary outline-none focus-visible:ring-1 focus-visible:ring-strong-border read-only:bg-transparent read-only:px-0 read-only:text-left read-only:text-muted"
                                    />
                                    <span className="min-w-0 flex-1">
                                        <input
                                            key={`${id}:${note.comment}`}
                                            ref={(node) => {
                                                if (node) commentRefs.current.set(id, node);
                                                else commentRefs.current.delete(id);
                                            }}
                                            data-testid="history-recorded-note"
                                            aria-label={note.time}
                                            defaultValue={note.comment}
                                            readOnly={!record.canWrite || !note.id}
                                            disabled={record.isPending}
                                            autoComplete="off"
                                            spellCheck={false}
                                            onCompositionStart={onCompStart}
                                            onCompositionEnd={finishIme}
                                            onBlur={(event) => {
                                                const el = event.currentTarget;
                                                blurWhenImeDone(event, () => void saveLogged(id, el.value));
                                            }}
                                            onKeyDown={(event) => {
                                                if (isImeKey(event)) return;
                                                if (event.key === 'Enter') {
                                                    event.preventDefault();
                                                    event.currentTarget.blur();
                                                }
                                                if (event.key !== 'Escape') return;
                                                event.preventDefault();
                                                skipLogged.current = id;
                                                event.currentTarget.value = note.comment;
                                                setTimeError((current) => (current === id ? null : current));
                                                event.currentTarget.blur();
                                            }}
                                            className={`w-full border-0 bg-transparent p-0 text-[13px] leading-6 text-primary outline-none ${writeLine}`}
                                        />
                                        {controls && <span className="block text-xs text-muted">{controls}</span>}
                                        {timeError === id && (
                                            <span role="alert" className="block text-xs text-error">
                                                {t('history.edit.invalidTime')}
                                            </span>
                                        )}
                                    </span>
                                    {record.canWrite && (
                                        <IconButton
                                            data-testid="history-note-delete"
                                            aria-label={t('common.delete')}
                                            title={t('common.delete')}
                                            size="sm"
                                            tone="danger"
                                            disabled={record.isPending || !note.id}
                                            onClick={() => void removeLogged(id)}
                                            className="h-6 w-6"
                                        >
                                            <Trash2 size={14} strokeWidth={1.5} />
                                        </IconButton>
                                    )}
                                </li>
                            );
                        })}
                        {record.canWrite && (
                            <li className="mt-3 flex items-center gap-2 rounded-lg border border-border bg-input-bg py-1 pr-1 pl-1.5 focus-within:border-secondary">
                                <input
                                    data-testid="history-note-add-time"
                                    data-time-key="new"
                                    aria-label={t('history.edit.time')}
                                    value={addTime}
                                    placeholder="00:00"
                                    inputMode="numeric"
                                    autoComplete="off"
                                    spellCheck={false}
                                    disabled={record.isPending}
                                    onChange={(event) => {
                                        if (inputIsComposing(event)) return;
                                        if (!isPartialTime(event.target.value)) {
                                            event.target.value = addTime;
                                            return;
                                        }
                                        setAddTime(event.target.value);
                                        setTimeError((current) => (current === 'new' ? null : current));
                                    }}
                                    onCompositionEnd={(event) => {
                                        const next = event.currentTarget.value;
                                        if (!isPartialTime(next)) {
                                            event.currentTarget.value = addTime;
                                            return;
                                        }
                                        setAddTime(next);
                                    }}
                                    className="w-13 shrink-0 border-0 rounded-md bg-surface px-1.5 text-center font-mono text-xs leading-6 text-secondary outline-none focus-visible:ring-1 focus-visible:ring-strong-border placeholder:text-muted"
                                />
                                <input
                                    ref={addCommentRef}
                                    data-testid="history-note-add"
                                    aria-label={t('history.recordText.add')}
                                    defaultValue=""
                                    placeholder={t('history.recordText.add')}
                                    disabled={record.isPending}
                                    autoComplete="off"
                                    spellCheck={false}
                                    onInput={(event) => setAddReady(event.currentTarget.value.trim() !== '')}
                                    onCompositionStart={onCompStart}
                                    onCompositionEnd={(event) => {
                                        finishIme(event);
                                        setAddReady(event.currentTarget.value.trim() !== '');
                                        if (!addAfterIme.current) return;
                                        addAfterIme.current = false;
                                        void addLogged(event.currentTarget.value);
                                    }}
                                    onKeyDown={(event) => {
                                        if (isImeKey(event)) return;
                                        if (event.key !== 'Enter') return;
                                        event.preventDefault();
                                        void addLogged(event.currentTarget.value);
                                    }}
                                    className="min-w-0 flex-1 border-0 bg-transparent p-0 text-[13px] leading-6 text-primary outline-none placeholder:text-muted"
                                />
                                <IconButton
                                    aria-label={t('history.recordText.add')}
                                    title={t('history.recordText.add')}
                                    variant={addReady ? 'surface' : 'ghost'}
                                    size="sm"
                                    disabled={record.isPending}
                                    onMouseDown={(event) => event.preventDefault()}
                                    onClick={commitAdd}
                                    className={cn('h-6 w-6', addReady && 'text-primary')}
                                >
                                    <Plus size={14} strokeWidth={1.75} />
                                </IconButton>
                            </li>
                        )}
                    </ul>
                    {timeError === 'new' && (
                        <p role="alert" className="text-xs text-error">
                            {t('history.edit.invalidTime')}
                        </p>
                    )}
                </div>
            )}
            {error && (
                <p role="alert" className="text-xs text-error">
                    {error}
                </p>
            )}
        </div>
    );
};
