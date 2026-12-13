import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

export function useClipboard() {
    const { t } = useTranslation();
    const [copied, setCopied] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const mounted = useRef(true);

    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            clearTimeout(timer.current);
        };
    }, []);

    const reset = useCallback(() => {
        clearTimeout(timer.current);
        setCopied(false);
        setError(null);
    }, []);

    const copy = useCallback(
        async (text: string) => {
            try {
                await navigator.clipboard.writeText(text);
                if (!mounted.current) return;
                clearTimeout(timer.current);
                setError(null);
                setCopied(true);
                timer.current = setTimeout(() => setCopied(false), 1500);
            } catch {
                if (!mounted.current) return;
                clearTimeout(timer.current);
                setCopied(false);
                setError(t('common.copyError'));
            }
        },
        [t],
    );

    return { copy, copied, error, reset };
}
