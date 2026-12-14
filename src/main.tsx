// Sentry 초기화는 이 모듈 import의 side effect다 — App보다 먼저 평가되어야 한다.
import { createAppQueryClient } from '@shared/lib/createAppQueryClient';
import { logger } from '@shared/lib/logger';
import { startMachineEnvironmentDiagnostics } from '@shared/lib/machineEnvironmentDiagnostics';
import { captureActionable, reactRootOptions } from '@shared/lib/sentry';
import { isSupabaseConfigured, MISSING_SUPABASE_ENV } from '@shared/lib/supabase';
import { QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { initI18n } from './shared/i18n';
import { bindAuthQueryClient } from './shared/store/auth';
import { bindNavigationIdentity } from './shared/store/navigation';
import { ToastViewport } from './shared/ui/ToastViewport';

const queryClient = createAppQueryClient();
bindAuthQueryClient(queryClient);
bindNavigationIdentity();

const bootstrap = async () => {
    startMachineEnvironmentDiagnostics();
    // 차트 캔버스는 Inconsolata가 아직 안 받아졌으면 serif로 그리고 다시 그리지 않는다.
    // DOM에 Inconsolata 텍스트가 없는 화면(히스토리)이 먼저 열려도 받아지도록 부팅 때 미리 받는다.
    await Promise.all([initI18n(), document.fonts.load('500 14px Inconsolata').catch(() => undefined)]);

    const root = ReactDOM.createRoot(
        document.getElementById('root') as HTMLElement,
        // Sentry 비활성 시 undefined — React 기본 콘솔 리포팅을 그대로 둔다.
        // 활성 시에는 커스텀 핸들러가 콘솔 출력을 대체하므로 DEV 스모크에서 직접 찍어준다.
        reactRootOptions((error) => logger.error('[react] handled error', error)),
    );

    if (!isSupabaseConfigured) {
        captureActionable(new Error(MISSING_SUPABASE_ENV));
        root.render(
            <React.StrictMode>
                <div className="flex flex-col items-center justify-center h-screen gap-4 p-8 text-center bg-[var(--color-surface)]">
                    <p className="text-sm text-danger">{MISSING_SUPABASE_ENV}</p>
                </div>
            </React.StrictMode>,
        );
        return;
    }

    if (import.meta.env.VITE_E2E === '1' || import.meta.env.VITE_E2E === 'true') {
        const { installE2eBridge } = await import('./features/active-roast/lib/e2e-bridge');
        installE2eBridge();
    }

    root.render(
        <React.StrictMode>
            <QueryClientProvider client={queryClient}>
                <App />
                <ToastViewport />
            </QueryClientProvider>
        </React.StrictMode>,
    );
};

void bootstrap();
