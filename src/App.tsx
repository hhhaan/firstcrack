import { isSimulatorMachine, ROASTER_REGISTRY } from '@entities/machine';
import { setMachineIncidentAlertContext } from '@features/machine-connection/lib/machineIncidentAlerts';
import { i18n } from '@shared/i18n';
import { cn } from '@shared/lib/cn';
import { FEATURE, useEffectivePlan, useFeature } from '@shared/lib/features';
import { logger } from '@shared/lib/logger';
import { roastChargeKeys } from '@shared/lib/query-keys';
import { setSentryIdentity } from '@shared/lib/sentry';
import { supabase } from '@shared/lib/supabase';
import { useBoundShortcut } from '@shared/lib/useDoubleShortcut';
import { useToastStore } from '@shared/store/toast';
import { useWorkspaceStore } from '@shared/store/workspace';
import { useQueryClient } from '@tanstack/react-query';
import { openUrl } from '@tauri-apps/plugin-opener';
import { useEffect, useRef, useState } from 'react';
import { useRoastingStore } from './features/active-roast';
import { useOAuthDeepLink } from './features/auth';
import './App.css';
import { Spinner } from '@shared/ui/Spinner';
import { useHotkeys } from 'react-hotkeys-hook';
import { useTranslation } from 'react-i18next';
import { useActiveWorkspace } from './entities/organization';
import { MoveToApplicationsCard, useAppLocation } from './features/app-location';
import { AppPinCard } from './features/app-pin';
import { useSidecarDeadListener } from './features/sidecar';
import { UpdateCheckerProvider, UpdateDownloadBar, useUpdater } from './features/updater';
import { useAuthStore } from './shared/store/auth';
import { useShortcutKeys, useShortcutStore } from './shared/store/keyboard-shortcuts';
import { useActiveView, useNavigationStore } from './shared/store/navigation';
import { setSidebarCollapsed, useSidebarPreferences } from './shared/store/sidebar-preferences';
import { useThemeStore } from './shared/store/theme';
import type { View } from './shared/types/view';
import { ConfirmDialogHost } from './shared/ui/confirm-dialog/ConfirmDialogHost';
import { ErrorBoundary, ViewErrorBoundary } from './shared/ui/ErrorBoundary';
import { ActiveRoast } from './views/active-roast/ActiveRoast';
import { ActiveRoastRuntime } from './views/active-roast/ActiveRoastRuntime';
import { Beans } from './views/bean/Beans';
import { Cupping } from './views/cupping/Cupping';
import { Dashboard } from './views/dashboard/Dashboard';
import { History } from './views/history/History';
import { Login } from './views/login/Login';
import { Machines } from './views/machines/Machines';
import { Orders } from './views/orders/Orders';
import { Pricing } from './views/pricing/Pricing';
import { Profiles } from './views/profiles/Profiles';
import { Schedule } from './views/schedule/Schedule';
import { Settings } from './views/settings/Settings';
import { InventoryAlertBanner } from './widgets/inventory-alert-banner';
import { KeyboardShortcutsModal } from './widgets/keyboard-shortcuts';
import { PendingRoastRecovery } from './widgets/pending-roast-recovery';
import { type RoastSettingsGroup, roastSettingsGroups, type SettingsTabId } from './widgets/settings/ui/tabConfig';
import { Sidebar } from './widgets/sidebar/ui/Sidebar';

// VOC: restore first-run theme picker
// import { ThemeSelectModal } from './widgets/theme-select-modal/ui/ThemeSelectModal';

const COMPARE_PLANS_URL = 'https://firstcrackiscoming.com/compare-plans';

export const App = () => {
    const autoDownload = useRoastingStore((s) => s.phase === 'idle');

    return (
        <UpdateCheckerProvider autoDownload={autoDownload}>
            <AppShell />
        </UpdateCheckerProvider>
    );
};

const AppShell = () => {
    const user = useAuthStore((s) => s.user);
    const { workspaceOwnerId } = useActiveWorkspace();
    const activeOwnerId = useWorkspaceStore((s) => s.activeOwnerId);
    const loading = useAuthStore((s) => s.loading);
    const oauthPending = useAuthStore((s) => s.oauthPending);
    const cancelOAuth = useAuthStore((s) => s.cancelOAuth);
    const init = useAuthStore((s) => s.init);
    // VOC: restore first-run theme picker — const theme = useThemeStore((s) => s.theme);
    const initTheme = useThemeStore((s) => s.initTheme);

    useEffect(() => init(), [init]);
    useEffect(() => initTheme(), [initTheme]);
    useOAuthDeepLink();

    // 이슈를 사용자/워크스페이스 단위로 좁힌다 (id만 — 이메일·이름은 보내지 않는다).
    // 로그아웃/워크스페이스 미확정 시 초기화되어 다음 사용자에게 새지 않는다.
    useEffect(() => setSentryIdentity(user?.id, workspaceOwnerId), [user?.id, workspaceOwnerId]);
    useEffect(() => {
        const selectedOwner = activeOwnerId;
        let lastMachine = useRoastingStore.getState().machineSnapshot;
        const update = () => {
            if (
                useAuthStore.getState().user?.id !== user?.id ||
                useWorkspaceStore.getState().activeOwnerId !== selectedOwner
            ) {
                setMachineIncidentAlertContext(null);
                return;
            }
            const state = useRoastingStore.getState();
            const machine = state.machineSnapshot ?? lastMachine;
            lastMachine = machine;
            setMachineIncidentAlertContext({
                userId: user?.id ?? null,
                workspaceOwnerId,
                machineKey:
                    machine && (machine.machine_id || machine.machine_roaster_key)
                        ? `${machine.machine_id}:${machine.machine_roaster_key}:${machine.machine_protocol}`
                        : null,
                simulator:
                    machine?.machine_protocol === 'virtual' ||
                    (machine?.machine_id != null && isSimulatorMachine(machine.machine_id)) ||
                    ROASTER_REGISTRY[machine?.machine_roaster_key ?? '']?.protocol === 'virtual',
            });
        };
        update();
        const stopRoast = useRoastingStore.subscribe(update);
        const stopAuth = useAuthStore.subscribe(update);
        const stopWorkspace = useWorkspaceStore.subscribe(update);
        return () => {
            stopRoast();
            stopAuth();
            stopWorkspace();
            setMachineIncidentAlertContext(null);
        };
    }, [user?.id, workspaceOwnerId, activeOwnerId]);

    const { t } = useTranslation();
    const { state, checkAndDownload, applyAndRelaunch } = useUpdater();
    const { isDead: isSidecarDead } = useSidecarDeadListener();

    const roastPhase = useRoastingStore((s) => s.phase);
    const isRoastIdle = roastPhase === 'idle';
    // An app run from a disk image cannot install updates; the move card replaces the updater UI.
    const needsMove = useAppLocation().data?.needsMove === true;
    const hasUpdate = !needsMove && (state.status === 'available' || state.status === 'ready');
    const updateLabel = t(state.status === 'ready' ? 'updater.ready' : 'updater.available', { version: state.version });
    const handleUpdate = () => {
        if (!isRoastIdle) {
            useToastStore
                .getState()
                .show(
                    t(roastPhase === 'roasting' ? 'updater.finishRoastFirst' : 'updater.disconnectMachineFirst'),
                    'info',
                );
            return;
        }
        if (state.status === 'available') {
            void checkAndDownload();
        } else if (state.status === 'ready') {
            void applyAndRelaunch();
        }
    };

    // dev mode: Google OAuth 콜백 처리 (PKCE: ?code= / implicit: #access_token=)
    useEffect(() => {
        if (!import.meta.env.DEV) return;

        const search = new URLSearchParams(window.location.search);
        const hash = new URLSearchParams(window.location.hash.slice(1));

        const code = search.get('code');
        const accessToken = hash.get('access_token');
        const refreshToken = hash.get('refresh_token');

        if (code) {
            window.history.replaceState({}, '', '/');
            void supabase.auth.exchangeCodeForSession(code).then(({ error }) => {
                if (error) logger.error('[auth] dev exchangeCode failed:', error);
            });
        } else if (accessToken && refreshToken) {
            window.history.replaceState({}, '', '/');
            void supabase.auth
                .setSession({ access_token: accessToken, refresh_token: refreshToken })
                .then(({ error }) => {
                    if (error) logger.error('[auth] dev setSession failed:', error);
                });
        }
    }, []);

    const starter = useEffectivePlan() === 'starter';
    const qc = useQueryClient();
    const canUseProductionTools = useFeature(FEATURE.productionTools);
    const view = useActiveView();
    const { setView, requestRoastSummary } = useNavigationStore.getState();
    const [roastMount, setRoastMount] = useState(0);
    useEffect(() => {
        if (import.meta.env.VITE_E2E !== '1' && import.meta.env.VITE_E2E !== 'true') return;
        const bridge = window.__FC_E2E__;
        if (!bridge) return;
        bridge.remountRoast = () => setRoastMount((n) => n + 1);
    }, []);
    const { collapsed: sidebarCollapsed } = useSidebarPreferences();
    // 로스팅 탭에 들어올 때만 접는다. 탭 안에서 다시 펼치면 그대로 둔다.
    useEffect(() => {
        if (view === 'roast') setSidebarCollapsed(true);
    }, [view]);
    const [settingsTab, setSettingsTab] = useState<SettingsTabId>('general');
    const [settingsRoastGroup, setSettingsRoastGroup] = useState<RoastSettingsGroup | null>(null);
    const settingsReturnView = useRef<View>('dashboard');

    const openSettings = (tab: SettingsTabId = 'general', roastGroup: RoastSettingsGroup | null = null) => {
        if (view !== 'settings') settingsReturnView.current = view;
        setSettingsTab(tab);
        setSettingsRoastGroup(roastGroup);
        setView('settings');
    };
    const toggleSettings = () => {
        if (view === 'settings') {
            setView(settingsReturnView.current);
            return;
        }
        if (view === 'roast') openSettings('roast', roastSettingsGroups[0]);
        else openSettings();
    };

    const settingsKeys = useShortcutKeys('openSettings');
    const shortcutsKeys = useShortcutKeys('openShortcuts');
    const sidebarKeys = useShortcutKeys('toggleSidebar');
    const shortcutsOpen = useShortcutStore((s) => s.dialogOpen);
    const recordingShortcut = useShortcutStore((s) => s.recording);
    const setShortcutsOpen = useShortcutStore((s) => s.setDialogOpen);
    const appKeysEnabled = Boolean(user) && !loading && !oauthPending && !recordingShortcut;
    const settingsOnFormTags = settingsKeys.every((key) => /\b(mod|ctrl|alt)\+/.test(key));
    const shortcutsOnFormTags = shortcutsKeys.every((key) => /\b(mod|ctrl|alt)\+/.test(key));
    useBoundShortcut(settingsKeys, () => toggleSettings(), {
        enabled: appKeysEnabled && !shortcutsOpen,
        enableOnFormTags: settingsOnFormTags,
        preventDefault: true,
    });
    useBoundShortcut(shortcutsKeys, () => setShortcutsOpen(true), {
        enabled: appKeysEnabled,
        enableOnFormTags: shortcutsOnFormTags,
        preventDefault: true,
    });
    useBoundShortcut(sidebarKeys, () => setSidebarCollapsed((current) => !current), {
        enabled: appKeysEnabled && !shortcutsOpen && view !== 'settings',
        preventDefault: true,
    });
    useHotkeys(
        'escape',
        (event) => {
            if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
            event.preventDefault();
            setView(settingsReturnView.current);
        },
        {
            enabled: appKeysEnabled && view === 'settings' && !shortcutsOpen,
            enableOnFormTags: true,
            enableOnContentEditable: true,
        },
    );

    const openComparePlans = () => {
        void openUrl(COMPARE_PLANS_URL).catch((err) => {
            logger.capture(err, { context: 'open compare plans' });
        });
    };

    if (loading || oauthPending)
        return (
            <div
                style={{
                    display: 'flex',
                    height: '100vh',
                    flexDirection: 'column',
                    gap: 12,
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: 'var(--color-surface)',
                }}
            >
                <Spinner size={24} />
                {oauthPending && (
                    <>
                        <p style={{ fontSize: 13, color: 'var(--color-secondary)', letterSpacing: '0.14px' }}>
                            Completing sign-in…
                        </p>
                        <button
                            type="button"
                            onClick={() => cancelOAuth()}
                            style={{
                                marginTop: 4,
                                padding: '8px 16px',
                                borderRadius: 9999,
                                border: 'none',
                                background: 'var(--bg-warm)',
                                color: 'var(--color-primary)',
                                fontSize: 13,
                                fontWeight: 500,
                                cursor: 'pointer',
                                letterSpacing: '0.14px',
                                fontFamily: 'var(--font-body)',
                            }}
                        >
                            Cancel
                        </button>
                    </>
                )}
            </div>
        );
    if (!user) return <Login />;

    // 캡처는 하지 않는다 — React 19 root onCaughtError가 유일한 Sentry 경로다 (중복 이슈 방지).
    const appShellFallback = ({ error, reset }: { error: Error; reset: () => void }) => (
        <div className="flex flex-col items-center justify-center h-screen gap-4 p-8 text-center bg-[var(--color-surface)]">
            <p className="text-sm text-danger">{error.message || i18n.t('app.unknownError')}</p>
            <button
                type="button"
                onClick={reset}
                className="px-4 py-2 text-sm rounded-md bg-stone-700 hover:bg-stone-600 text-stone-100 transition-colors"
            >
                {i18n.t('app.retry')}
            </button>
        </div>
    );

    return (
        <ErrorBoundary fallback={appShellFallback}>
            <div className="flex h-screen flex-col overflow-hidden bg-shell-bg">
                {/* VOC: restore first-run theme picker — {theme === null && <ThemeSelectModal />} */}
                <PendingRoastRecovery
                    starter={starter}
                    onStarterDiscard={(owner) => void qc.invalidateQueries({ queryKey: roastChargeKeys.all(owner) })}
                    onReview={(ownerId, sessionId) => requestRoastSummary({ ownerId, sessionId })}
                />
                {shortcutsOpen && <KeyboardShortcutsModal />}
                <ConfirmDialogHost />
                <div className="flex min-h-0 flex-1 overflow-hidden">
                    {view !== 'settings' && (
                        <Sidebar
                            collapsed={sidebarCollapsed}
                            onToggleCollapse={() => setSidebarCollapsed((current) => !current)}
                            onOpenSettings={(tab) => openSettings(tab as SettingsTabId)}
                        />
                    )}
                    <main
                        data-testid="app-content"
                        className={cn(
                            'flex min-h-0 min-w-0 flex-1 flex-col bg-main-bg',
                            view === 'roast' || view === 'settings' ? 'overflow-hidden' : 'overflow-auto',
                            view !== 'settings' && 'mr-2 mb-2 rounded-2xl border border-border-subtle shadow-xs',
                        )}
                    >
                        {view !== 'settings' && canUseProductionTools && (
                            <InventoryAlertBanner userId={workspaceOwnerId || user.id} />
                        )}
                        {view === 'settings' && (
                            <ViewErrorBoundary>
                                <Settings
                                    activeTab={settingsTab}
                                    initialRoastGroup={settingsRoastGroup}
                                    onTabChange={setSettingsTab}
                                    onClose={() => setView(settingsReturnView.current)}
                                />
                            </ViewErrorBoundary>
                        )}
                        {view === 'dashboard' && (
                            <ViewErrorBoundary>
                                <Dashboard canUseProductionTools={canUseProductionTools} />
                            </ViewErrorBoundary>
                        )}
                        {/* 탭 전환 시 화면 상태를 유지한다. 수집·타이머는 화면 오류 경계 밖에서 계속 실행된다. */}
                        <div
                            style={{
                                display: view === 'roast' ? 'flex' : 'none',
                                flexDirection: 'column',
                                flex: view === 'roast' ? 1 : undefined,
                                height: view === 'roast' ? undefined : '100%',
                                minHeight: 0,
                                overflow: 'hidden',
                            }}
                        >
                            <ActiveRoastRuntime isActive={view === 'roast'} />
                            <ViewErrorBoundary>
                                <ActiveRoast key={roastMount} isActive={view === 'roast'} />
                            </ViewErrorBoundary>
                        </div>
                        {view === 'history' && (
                            <ViewErrorBoundary>
                                <History />
                            </ViewErrorBoundary>
                        )}
                        {view === 'cupping' && (
                            <ViewErrorBoundary>
                                <Cupping onUpgrade={openComparePlans} />
                            </ViewErrorBoundary>
                        )}
                        {view === 'orders' && (
                            <ViewErrorBoundary>
                                <Orders onUpgrade={openComparePlans} />
                            </ViewErrorBoundary>
                        )}
                        {view === 'beans' && (
                            <ViewErrorBoundary>
                                <Beans onUpgrade={openComparePlans} />
                            </ViewErrorBoundary>
                        )}
                        {view === 'pricing' && (
                            <ViewErrorBoundary>
                                <Pricing />
                            </ViewErrorBoundary>
                        )}
                        {view === 'profiles' && (
                            <ViewErrorBoundary>
                                <Profiles />
                            </ViewErrorBoundary>
                        )}
                        <div style={{ display: view === 'machines' ? 'block' : 'none' }}>
                            <ViewErrorBoundary>
                                <Machines isActive={view === 'machines'} />
                            </ViewErrorBoundary>
                        </div>
                        {view === 'schedule' && (
                            <ViewErrorBoundary>
                                <Schedule />
                            </ViewErrorBoundary>
                        )}
                    </main>
                </div>

                {/* The updater uses the same corner, so it goes first. */}
                {view === 'dashboard' && isRoastIdle && ['idle', 'checking', 'current'].includes(state.status) && (
                    <AppPinCard />
                )}

                {needsMove && isRoastIdle && <MoveToApplicationsCard />}

                {isSidecarDead && (
                    <div className="fixed bottom-6 left-6 z-[9999] flex items-center gap-3 px-4 py-3 rounded-lg bg-red-900/90 border border-red-700 text-red-100 text-sm shadow-lg">
                        <span>{t('updater.sidecarDead')}</span>
                        <span className="text-red-300">{t('updater.sidecarDeadRestart')}</span>
                    </div>
                )}

                {hasUpdate && roastPhase !== 'standby' && (
                    <button
                        type="button"
                        onClick={handleUpdate}
                        style={{
                            position: 'fixed',
                            bottom: 24,
                            right: 24,
                            zIndex: 9999,
                            padding: '10px 20px',
                            borderRadius: 9999,
                            border: 'none',
                            background: 'var(--color-accent, #2563eb)',
                            color: '#fff',
                            fontSize: 14,
                            fontWeight: 500,
                            cursor: 'pointer',
                            boxShadow: '0 2px 12px rgba(0,0,0,0.15)',
                        }}
                    >
                        {updateLabel}
                    </button>
                )}

                {state.status === 'downloading' && (
                    <div
                        style={{
                            position: 'fixed',
                            bottom: 24,
                            right: 24,
                            zIndex: 9999,
                            width: 260,
                            padding: '10px 16px',
                            borderRadius: 16,
                            background: 'var(--color-accent, #2563eb)',
                            color: '#fff',
                            fontSize: 14,
                            fontWeight: 500,
                            boxShadow: '0 2px 12px rgba(0,0,0,0.15)',
                        }}
                    >
                        <div style={{ marginBottom: 8 }}>
                            {state.progress > 0
                                ? t('updater.downloadingProgress', { progress: state.progress })
                                : t('updater.downloading')}
                        </div>
                        <UpdateDownloadBar progress={state.progress} label={t('updater.downloading')} />
                    </div>
                )}

                {state.status === 'applying' && (
                    <div
                        style={{
                            position: 'fixed',
                            bottom: 24,
                            right: 24,
                            zIndex: 9999,
                            padding: '10px 20px',
                            borderRadius: 9999,
                            background: 'var(--color-accent, #2563eb)',
                            color: '#fff',
                            fontSize: 14,
                            fontWeight: 500,
                            boxShadow: '0 2px 12px rgba(0,0,0,0.15)',
                        }}
                    >
                        {t('updater.applying')}
                    </div>
                )}

                {!needsMove && state.status === 'error' && state.error && (
                    <div className="fixed bottom-6 right-6 z-[9999] max-w-sm px-4 py-3 rounded-lg bg-red-900/90 border border-red-700 text-red-100 text-sm shadow-lg">
                        {t(state.error ?? '')}
                    </div>
                )}
            </div>
        </ErrorBoundary>
    );
};
