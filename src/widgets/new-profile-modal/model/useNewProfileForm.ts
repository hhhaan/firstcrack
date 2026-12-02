import { activeBeans } from '@entities/bean/lib';
import { useBeans } from '@entities/bean/queries';
import { useBlends } from '@entities/blend';
import { activeBlends } from '@entities/blend/lib';
import { copyMachineSnapshot } from '@entities/machine';
import { useActiveWorkspace } from '@entities/organization';
import { useRoastSessions } from '@entities/roast';
import {
    type ProfileSource,
    type RoastProfileUpdate,
    type RoastProfileWithSource,
    referenceBatchDefaults,
    registeredProfileSources,
    resolveSourceSession,
    type SessionSummary,
    summarizeSessionEvents,
} from '@entities/roast-profile';
import { parseStoredRoastEvents } from '@features/active-roast/lib/serialize-roast-events';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import type { RoastProfile } from '@shared/types/database.types';
import { useEffect, useMemo, useRef, useState } from 'react';
import { fmtDate } from '../lib/format';
import {
    INITIAL_PROFILE_FORM,
    type ProfileFormMode,
    type ProfileFormState,
    parseBatchSizeKg,
    parseLossPct,
} from '../lib/types';

interface UseNewProfileFormArgs {
    onClose: () => void;
    onCreated: (profile: RoastProfile) => void;
    editingProfile?: RoastProfileWithSource | null;
    onUpdated?: (profile: RoastProfileUpdate) => void;
    /** 열릴 때 이 세션으로 바로 from-session 모드 진입 (History "프로파일로 저장") */
    initialSessionId?: string | null;
}

export type NewProfileFormFields = {
    mode: ProfileFormMode;
    form: ProfileFormState;
    selectedSessionId: string | null;
    sources: ProfileSource[];
};

const PROFILE_FIELDS = ['name', 'description', 'target_level', 'batch_size_kg', 'loss_pct'] as const;

/** Form text → the column values it would save, so edits and conflicts compare like with like. */
const profileColumns = (form: ProfileFormState) => ({
    name: form.name.trim(),
    description: form.description.trim() || null,
    target_level: form.target_level,
    batch_size_kg: parseBatchSizeKg(form.batch_size_kg),
    loss_pct: parseLossPct(form.loss_pct),
});

const numberText = (n: number | null) => (n == null ? '' : String(n));
const batchFields = (d: { batchSizeKg: number | null; lossPct: number | null }) => ({
    batch_size_kg: numberText(d.batchSizeKg),
    loss_pct: numberText(d.lossPct),
});

/** The keyed modal owns reset: each open starts a fresh draft. */
export const resolveNewProfileFormState = (editingProfile?: RoastProfileWithSource | null): NewProfileFormFields => {
    if (!editingProfile) {
        return {
            mode: 'session-list',
            form: INITIAL_PROFILE_FORM,
            selectedSessionId: null,
            sources: [],
        };
    }
    // Fields show the value roasts will use: the profile's own, else its reference batch's.
    const reference = referenceBatchDefaults(resolveSourceSession(editingProfile.source_session));
    return {
        mode: 'from-session',
        form: {
            name: editingProfile.name ?? '',
            description: editingProfile.description ?? '',
            target_level: editingProfile.target_level ?? 'Medium',
            ...batchFields({
                batchSizeKg: editingProfile.batch_size_kg ?? reference.batchSizeKg,
                lossPct: editingProfile.loss_pct ?? reference.lossPct,
            }),
        },
        selectedSessionId: editingProfile.source_session_id,
        sources: registeredProfileSources(editingProfile),
    };
};

export const useNewProfileForm = ({
    onClose,
    onCreated,
    editingProfile,
    onUpdated,
    initialSessionId,
}: UseNewProfileFormArgs) => {
    const [initial] = useState(() => resolveNewProfileFormState(editingProfile));
    const [mode, setMode] = useState<ProfileFormMode>(initial.mode);
    const [form, setForm] = useState<ProfileFormState>(initial.form);
    const [selectedSessionId, setSelectedSessionId] = useState<string | null>(initial.selectedSessionId);
    const [sources, setSources] = useState<ProfileSource[]>(initial.sources);
    const [saveConflict, setSaveConflict] = useState(false);
    const nameRef = useRef<HTMLInputElement>(null);

    const { workspaceOwnerId } = useActiveWorkspace();
    const { data: sessions = EMPTY_ARRAY } = useRoastSessions(workspaceOwnerId, 'completed');
    const { data: beans = EMPTY_ARRAY } = useBeans(workspaceOwnerId);
    const { data: blends = EMPTY_ARRAY } = useBlends(workspaceOwnerId);

    useEffect(() => {
        if (mode === 'from-session') {
            const id = setTimeout(() => nameRef.current?.focus(), 50);
            return () => clearTimeout(id);
        }
    }, [mode]);

    const setField =
        (field: keyof ProfileFormState) =>
        (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
            setForm((prev) => ({ ...prev, [field]: e.target.value }));

    const handleSessionSelect = (sessionId: string) => {
        const session = sessions.find((s) => s.id === sessionId);
        if (!session) return;
        setSelectedSessionId(sessionId);

        const beanName = session.beans?.name ?? '';
        const date = fmtDate(session.roasted_at);
        setForm({
            name: beanName ? `${beanName} ${date}` : date,
            description: '',
            target_level: session.roast_level ?? 'Medium',
            ...batchFields(referenceBatchDefaults(session)),
        });
        setMode('from-session');
    };

    // History promote: select the session once the list holds it. Selecting leaves 'session-list',
    // and this entry has no back button, so it runs once per keyed modal.
    if (
        initialSessionId &&
        !editingProfile &&
        mode === 'session-list' &&
        sessions.some((s) => s.id === initialSessionId)
    ) {
        handleSessionSelect(initialSessionId);
    }

    const selectedSession = selectedSessionId ? (sessions.find((s) => s.id === selectedSessionId) ?? null) : null;

    /** Curve numbers are never typed — always cut from the source session's marks (legacy 90/13 rows show "—"). */
    const summary: SessionSummary | null = useMemo(() => {
        if (editingProfile) {
            return summarizeSessionEvents(
                parseStoredRoastEvents(resolveSourceSession(editingProfile.source_session)?.events),
                {
                    duration_seconds: editingProfile.duration_sec,
                    drop_temp_celsius: editingProfile.drop_temp_celsius,
                    charge_temp_celsius: editingProfile.charge_temp_celsius,
                },
            );
        }
        if (!selectedSession) return null;
        return summarizeSessionEvents(parseStoredRoastEvents(selectedSession.events), selectedSession);
    }, [editingProfile, selectedSession]);

    const isValid = form.name.trim().length > 0 && (!!editingProfile || (selectedSession != null && summary != null));

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (!isValid || !workspaceOwnerId) return;

        if (editingProfile) {
            const current = profileColumns(form);
            const previousValues = profileColumns(initial.form);
            const latestValues = profileColumns(resolveNewProfileFormState(editingProfile).form);
            const changed = PROFILE_FIELDS.filter((field) => current[field] !== previousValues[field]);
            const sourcesChanged = JSON.stringify(sources) !== JSON.stringify(initial.sources);
            const patch: RoastProfileUpdate = {
                id: editingProfile.id,
                ...Object.fromEntries(changed.map((field) => [field, current[field]])),
                ...(sourcesChanged
                    ? {
                          sources,
                          default_bean_id: sources.length === 1 ? sources[0].bean_id : null,
                          default_blend_id: sources.length === 1 ? sources[0].blend_id : null,
                      }
                    : {}),
            };
            const latest = resolveNewProfileFormState(editingProfile);
            const conflict =
                changed.some(
                    (field) => latestValues[field] !== previousValues[field] && latestValues[field] !== current[field],
                ) ||
                (sourcesChanged &&
                    JSON.stringify(latest.sources) !== JSON.stringify(initial.sources) &&
                    JSON.stringify(latest.sources) !== JSON.stringify(sources));
            if (conflict) {
                setSaveConflict(true);
                return;
            }
            if (Object.keys(patch).length > 1) onUpdated?.(patch);
        } else if (selectedSession && summary) {
            const { fc_time_sec: _fc, ...columns } = summary;
            void _fc;
            const profile: Omit<RoastProfile, 'id' | 'created_at' | 'updated_at'> & { sources?: ProfileSource[] } = {
                sources,
                user_id: workspaceOwnerId,
                name: form.name.trim(),
                description: form.description.trim() || null,
                target_level: form.target_level,
                batch_size_kg: parseBatchSizeKg(form.batch_size_kg),
                loss_pct: parseLossPct(form.loss_pct),
                ...columns,
                source_session_id: selectedSession.id,
                heater_events: null,
                default_bean_id: sources.length === 1 ? sources[0].bean_id : null,
                default_blend_id: sources.length === 1 ? sources[0].blend_id : null,
                ...copyMachineSnapshot(selectedSession),
            };

            onCreated(profile as RoastProfile);
        }
        onClose();
    };

    return {
        sources,
        setSources,
        mode,
        setMode,
        form,
        setField,
        nameRef,
        sessions,
        // Registered sources stay listed even when archived, so they can still be unchecked.
        beans: activeBeans(
            beans,
            sources.map((s) => s.bean_id),
        ),
        blends: activeBlends(
            blends,
            sources.map((s) => s.blend_id),
        ),
        selectedSession,
        summary,
        handleSessionSelect,
        isValid,
        saveConflict,
        handleSubmit,
    };
};

export type NewProfileFormApi = ReturnType<typeof useNewProfileForm>;
