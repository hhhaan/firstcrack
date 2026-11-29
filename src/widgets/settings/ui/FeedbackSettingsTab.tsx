import { logger } from '@shared/lib/logger';
import { Button } from '@shared/ui/Button';
import { openUrl } from '@tauri-apps/plugin-opener';
import { ExternalLink, Mail } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SettingsOptionRow, settingsOptionLabelCls } from './SettingsOptionRow';
import { SettingsSection } from './SettingsSection';

const SUPPORT_EMAIL = 'support@firstcrackiscoming.com';
const WEBSITE_URL = 'https://firstcrackiscoming.com';

async function openExternal(url: string, context: string) {
    try {
        await openUrl(url);
    } catch (e) {
        logger.capture(e, { context });
    }
}

export function FeedbackSettingsTab() {
    const { t } = useTranslation();

    return (
        <div className="grid gap-8">
            <SettingsSection>
                <SettingsSection.Header
                    icon={<Mail size={16} strokeWidth={1.8} />}
                    title={t('settings.tabs.feedback.contactTitle')}
                    description={t('settings.tabs.feedback.contactDescription')}
                />
                <SettingsSection.Body className="flex flex-col gap-3">
                    <SettingsOptionRow tone="muted">
                        <span className={settingsOptionLabelCls}>{SUPPORT_EMAIL}</span>
                    </SettingsOptionRow>
                    <Button
                        onClick={() => void openExternal(`mailto:${SUPPORT_EMAIL}`, 'feedback open email')}
                        variant="outline"
                        shape="rect"
                    >
                        <Mail size={14} strokeWidth={2} />
                        {t('settings.tabs.feedback.contactAction')}
                        <ExternalLink size={13} strokeWidth={2} className="text-[#9CA3AF] dark:text-[#666] ml-auto" />
                    </Button>
                </SettingsSection.Body>
            </SettingsSection>

            <SettingsSection>
                <SettingsSection.Header
                    icon={<ExternalLink size={16} strokeWidth={1.8} />}
                    title={t('settings.tabs.feedback.websiteTitle')}
                    description={t('settings.tabs.feedback.websiteDescription')}
                />
                <SettingsSection.Body>
                    <Button
                        onClick={() => void openExternal(WEBSITE_URL, 'feedback open website')}
                        variant="outline"
                        shape="rect"
                    >
                        <span className="truncate">{WEBSITE_URL.replace(/^https?:\/\//, '')}</span>
                        <ExternalLink
                            size={13}
                            strokeWidth={2}
                            className="text-[#9CA3AF] dark:text-[#666] ml-auto shrink-0"
                        />
                    </Button>
                </SettingsSection.Body>
            </SettingsSection>
        </div>
    );
}
