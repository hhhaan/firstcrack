import { useProfile } from '@entities/profile';
import { forgetAccountRoasts } from '@features/active-roast/lib/forgetAccountRoasts';
import { DeleteAccountButton } from '@features/delete-account';
import { useWeatherCoords } from '@shared/api/weather';
import { useAuthStore } from '@shared/store/auth';
import { Button } from '@shared/ui/Button';
import { Skeleton } from '@shared/ui/Skeleton';
import { LogOut, UserRound, UserX } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AccountProfileForm } from './AccountProfileForm';
import { SettingsSection } from './SettingsSection';

type AccountSettingsTabProps = {
    onClose: () => void;
};

export function AccountSettingsTab({ onClose }: AccountSettingsTabProps) {
    const { t } = useTranslation();
    const tk = (key: string) => t(`settings.tabs.account.${key}`);
    const user = useAuthStore((s) => s.user);
    const signOut = useAuthStore((s) => s.signOut);
    const { data: profile } = useProfile(user?.id ?? '');
    // Same cache as the weather widget; a failed read leaves the location empty instead of hiding the form.
    const savedCoords = useWeatherCoords();

    const empty = '—';

    return (
        <div className="grid gap-8">
            <SettingsSection>
                <SettingsSection.Header icon={<UserRound size={16} strokeWidth={1.8} />} title={tk('profile')} />
                <SettingsSection.Body className="gap-5 p-5">
                    {user && profile !== undefined && !savedCoords.isPending ? (
                        <AccountProfileForm
                            key={user.id}
                            userId={user.id}
                            email={user.email || empty}
                            defaultValues={{
                                displayName: profile?.display_name ?? '',
                                businessName: profile?.business_name ?? '',
                                businessRegNumber: profile?.business_registration_number ?? '',
                                location: savedCoords.data ? `${savedCoords.data.lat}, ${savedCoords.data.lng}` : '',
                            }}
                        />
                    ) : (
                        <Skeleton height={160} />
                    )}
                </SettingsSection.Body>
            </SettingsSection>

            <SettingsSection>
                <SettingsSection.Header icon={<LogOut size={16} strokeWidth={1.8} />} title={tk('session')} />
                <SettingsSection.Body>
                    <div className="flex items-center justify-between gap-4">
                        <div className="min-w-0">
                            <p className="m-0 truncate text-[13px] text-secondary">{user?.email || empty}</p>
                        </div>
                        <Button
                            onClick={() => {
                                void signOut().then(() => onClose());
                            }}
                            variant="danger"
                            size="sm"
                        >
                            {tk('signOut')}
                        </Button>
                    </div>
                </SettingsSection.Body>
            </SettingsSection>

            <SettingsSection>
                <SettingsSection.Header
                    icon={<UserX size={16} strokeWidth={1.8} />}
                    title={tk('deleteAccount.title')}
                />
                <SettingsSection.Body>
                    <div className="flex items-center justify-between gap-4">
                        <p className="m-0 min-w-0 text-[13px] leading-relaxed text-secondary">
                            {tk('deleteAccount.detail')}
                        </p>
                        <DeleteAccountButton
                            email={user?.email}
                            onDeleted={onClose}
                            forgetRoasts={forgetAccountRoasts}
                        />
                    </div>
                </SettingsSection.Body>
            </SettingsSection>
        </div>
    );
}
