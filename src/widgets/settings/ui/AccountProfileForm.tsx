import { useUpdateProfile } from '@entities/profile';
import { zodResolver } from '@hookform/resolvers/zod';
import { cn } from '@shared/lib/cn';
import { locationStore, parseLocationString } from '@shared/lib/locationStore';
import { weatherKeys } from '@shared/lib/query-keys';
import { useToastStore } from '@shared/store/toast';
import { formErrorCls, inputCls } from '@shared/ui/form-styles';
import { PillButton } from '@shared/ui/PillButton';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { useQueryClient } from '@tanstack/react-query';
import { openUrl } from '@tauri-apps/plugin-opener';
import { ExternalLink } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { type AccountProfileValues, buildAccountProfileSchema } from '../lib/accountProfileSchema';

const valueCls = cn(inputCls, 'min-w-0 rounded-lg py-2 text-[13px] leading-5 placeholder:text-muted outline-none');

function FieldRow({
    label,
    htmlFor,
    children,
    trailing,
}: {
    label: string;
    htmlFor: string;
    children: ReactNode;
    trailing?: ReactNode;
}) {
    return (
        <div className="grid min-w-0 content-start gap-2">
            <label htmlFor={htmlFor} className="text-sm text-primary">
                {label}
            </label>
            {children}
            {trailing}
        </div>
    );
}

type AccountProfileFormProps = {
    userId: string;
    email: string;
    defaultValues: AccountProfileValues;
};

/** Mounted once the profile and saved location are loaded; the parent keys it on the user. */
export function AccountProfileForm({ userId, email, defaultValues }: AccountProfileFormProps) {
    const { t } = useTranslation();
    const tk = (key: string) => t(`settings.tabs.account.${key}`);
    const qc = useQueryClient();
    const updateProfile = useUpdateProfile(userId);
    const schema = useMemo(() => buildAccountProfileSchema(t), [t]);

    const {
        register,
        handleSubmit,
        control,
        reset,
        formState: { errors },
    } = useForm<AccountProfileValues>({
        resolver: zodResolver(schema),
        mode: 'onChange',
        defaultValues,
    });

    const [saveStatus, setSaveStatus] = useState<'idle' | 'saved'>('idle');
    const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Unmount cleanup for the status timer, so it cannot set state on an unmounted form.
    useEffect(
        () => () => {
            if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        },
        [],
    );

    // Read synchronously from the watched value: the error must show on first render when the
    // stored name is empty, before any resolver run.
    const displayName = useWatch({ control, name: 'displayName' });
    const displayNameCheck = schema.shape.displayName.safeParse(displayName);
    const displayNameError = displayNameCheck.success ? undefined : displayNameCheck.error.issues[0]?.message;

    const save = async (values: AccountProfileValues) => {
        try {
            const coords = parseLocationString(values.location);
            await Promise.all([
                updateProfile.mutateAsync({
                    display_name: values.displayName,
                    business_name: values.businessName || null,
                    business_registration_number: values.businessRegNumber || null,
                }),
                // The profile mutation toasts its own failure; the local location write does not.
                coords
                    ? locationStore.set(coords).catch((err: unknown) => {
                          useToastStore.getState().show(tk('saveFailed'));
                          throw err;
                      })
                    : Promise.resolve(),
            ]);
            if (coords) void qc.invalidateQueries({ queryKey: weatherKeys.coords });
            // Show the trimmed values that were saved.
            reset(values);
            setSaveStatus('saved');
        } catch {
            // MutationCache reports the profile write; locationStore.set reports its own failure.
        }
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        saveTimerRef.current = setTimeout(() => setSaveStatus('idle'), 2500);
    };

    return (
        <>
            <FieldRow label={tk('displayName')} htmlFor="account-display-name">
                <input
                    id="account-display-name"
                    {...register('displayName')}
                    required
                    placeholder={tk('displayNamePlaceholder')}
                    aria-invalid={Boolean(displayNameError)}
                    aria-describedby={displayNameError ? 'account-display-name-error' : undefined}
                    className={valueCls}
                />
                {displayNameError ? (
                    <p id="account-display-name-error" className={formErrorCls}>
                        {displayNameError}
                    </p>
                ) : null}
            </FieldRow>
            <div className="grid gap-5 @[480px]:grid-cols-2">
                <FieldRow label={tk('businessName')} htmlFor="account-business-name">
                    <input
                        id="account-business-name"
                        {...register('businessName')}
                        placeholder={tk('businessNamePlaceholder')}
                        className={valueCls}
                    />
                </FieldRow>
                <FieldRow label={tk('businessRegNumber')} htmlFor="account-business-reg">
                    <input
                        id="account-business-reg"
                        {...register('businessRegNumber')}
                        inputMode="numeric"
                        placeholder={tk('businessRegNumberPlaceholder')}
                        className={`${valueCls} tabular-nums tracking-[0.02em]`}
                    />
                </FieldRow>
            </div>
            <FieldRow label={tk('email')} htmlFor="account-email">
                <input
                    id="account-email"
                    value={email}
                    readOnly
                    className={cn(valueCls, 'border-border-subtle bg-surface/50 text-secondary shadow-none')}
                />
            </FieldRow>
            <FieldRow
                label={tk('location')}
                htmlFor="account-location"
                trailing={
                    <SurfaceButton
                        onClick={() => openUrl('https://maps.google.com')}
                        icon={<ExternalLink size={13} aria-hidden />}
                        className="max-w-full justify-self-start text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                    >
                        {tk('copyFromGoogleMaps')}
                    </SurfaceButton>
                }
            >
                <input
                    id="account-location"
                    {...register('location')}
                    placeholder={tk('locationPlaceholder')}
                    aria-invalid={Boolean(errors.location)}
                    className={cn(valueCls, 'tabular-nums', errors.location && 'border-danger')}
                />
            </FieldRow>
            <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border-subtle pt-4">
                {saveStatus === 'saved' && <span className="text-[13px] font-medium text-success">{tk('saved')}</span>}
                <PillButton
                    type="button"
                    onClick={() => void handleSubmit(save)()}
                    disabled={updateProfile.isPending || !displayNameCheck.success}
                    className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40"
                >
                    {updateProfile.isPending ? tk('saving') : tk('saveChanges')}
                </PillButton>
            </div>
        </>
    );
}
