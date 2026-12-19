import { useRoastingStore } from '@features/active-roast';
import { type UpdateState, useUpdater } from '@features/updater';
import { useAppVersion } from '@shared/lib/useAppVersion';
import { useToastStore } from '@shared/store/toast';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { openUrl } from '@tauri-apps/plugin-opener';
import { useTranslation } from 'react-i18next';
import { SettingsOptionRow, settingsOptionDescCls, settingsOptionLabelCls } from './SettingsOptionRow';
import { SettingsSection } from './SettingsSection';

const TERMS_URL = 'https://firstcrackiscoming.com/terms';
const PRIVACY_URL = 'https://firstcrackiscoming.com/privacy';
const PRIVACY_URL_KO = 'https://firstcrackiscoming.com/privacy/ko';

function updateStatusText(t: (key: string, options?: Record<string, unknown>) => string, state: UpdateState) {
    switch (state.status) {
        case 'checking':
            return t('updater.checking');
        case 'available':
            return t('updater.available', { version: state.version ?? '' });
        case 'downloading':
            return state.progress > 0
                ? t('updater.downloadingProgress', { progress: state.progress })
                : t('updater.downloading');
        case 'ready':
            return t('updater.ready', { version: state.version ?? '' });
        case 'applying':
            return t('updater.applying');
        case 'error':
            return t(state.error ?? 'updater.checkError');
        case 'current':
            return t('updater.upToDate');
        default:
            return null;
    }
}

export const SoftwareSettingsTab = () => {
    const { t, i18n } = useTranslation();
    const privacyUrl = i18n.language.startsWith('ko') ? PRIVACY_URL_KO : PRIVACY_URL;
    const version = useAppVersion();
    const { state, checkForUpdate, checkAndDownload, applyAndRelaunch } = useUpdater();
    const roastPhase = useRoastingStore((s) => s.phase);
    const isRoastIdle = roastPhase === 'idle';
    const statusText = updateStatusText(t, state);
    const busy = state.status === 'checking' || state.status === 'downloading' || state.status === 'applying';
    const restart = state.status === 'ready';
    const available = state.status === 'available';

    return (
        <div className="grid gap-8">
            <SettingsSection>
                <SettingsSection.Header
                    title={t('settings.tabs.software.version')}
                    description={t('settings.tabs.software.versionDescription')}
                />
                <SettingsSection.Body>
                    <SettingsOptionRow justify="between" align="center">
                        <div className="min-w-0">
                            <div className={settingsOptionLabelCls}>{version ? `v${version}` : '—'}</div>
                            {statusText ? <div className={settingsOptionDescCls}>{statusText}</div> : null}
                        </div>
                        <SurfaceButton
                            disabled={busy}
                            onClick={() => {
                                if ((restart || available) && !isRoastIdle) {
                                    useToastStore
                                        .getState()
                                        .show(
                                            t(
                                                roastPhase === 'roasting'
                                                    ? 'updater.finishRoastFirst'
                                                    : 'updater.disconnectMachineFirst',
                                            ),
                                            'info',
                                        );
                                    return;
                                }
                                if (restart) {
                                    void applyAndRelaunch();
                                    return;
                                }
                                if (available) {
                                    void checkAndDownload();
                                    return;
                                }
                                void checkForUpdate();
                            }}
                        >
                            {restart
                                ? t('updater.restart')
                                : available
                                  ? t('updater.update')
                                  : t('settings.tabs.software.check')}
                        </SurfaceButton>
                    </SettingsOptionRow>
                </SettingsSection.Body>
            </SettingsSection>
            <SettingsSection>
                <SettingsSection.Header title={t('settings.tabs.software.license')} />
                <SettingsSection.Body>
                    <SettingsOptionRow justify="between" align="center">
                        <div className="min-w-0">
                            <div className={settingsOptionLabelCls}>{t('settings.tabs.software.licenseSummary')}</div>
                            <div className={settingsOptionDescCls}>
                                {t('settings.tabs.software.licenseDescription')}
                            </div>
                        </div>
                        <SurfaceButton onClick={() => void openUrl(TERMS_URL)}>
                            {t('settings.tabs.software.licenseTerms')}
                        </SurfaceButton>
                    </SettingsOptionRow>
                    <SettingsOptionRow justify="between" align="center">
                        <div className="min-w-0">
                            <div className={settingsOptionLabelCls}>{t('settings.tabs.software.privacySummary')}</div>
                        </div>
                        <SurfaceButton onClick={() => void openUrl(privacyUrl)}>
                            {t('settings.tabs.software.privacyPolicy')}
                        </SurfaceButton>
                    </SettingsOptionRow>
                </SettingsSection.Body>
            </SettingsSection>
        </div>
    );
};
