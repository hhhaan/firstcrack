import { describe, expect, it } from 'vitest';
import csvFileExport from './features/export-csv/useCsvFileExport.ts?raw';
import roastSummaryModal from './views/active-roast/ui/RoastSummaryModal.tsx?raw';
import cuppingEventDetail from './views/cupping/ui/CuppingEventDetail.tsx?raw';
import cuppingEventList from './views/cupping/ui/CuppingEventList.tsx?raw';
import cuppingSampleSummary from './views/cupping/ui/CuppingSampleSummary.tsx?raw';
import channelsTab from './views/orders/ui/ChannelsTab.tsx?raw';
import ordersTab from './views/orders/ui/OrdersTab.tsx?raw';
import scheduleDayView from './views/schedule/hooks/useScheduleDayView.ts?raw';
import pendingRoastRecovery from './widgets/pending-roast-recovery/ui/PendingRoastRecovery.tsx?raw';
import productsTable from './widgets/products-table/ui/ProductsTable.tsx?raw';

describe('Tauri confirmation dialogs', () => {
    it('does not use the plugin-dialog async window.confirm shim', () => {
        const forbidden = ['window', 'confirm'].join('.');
        const sources = [
            cuppingEventDetail,
            cuppingEventList,
            cuppingSampleSummary,
            channelsTab,
            ordersTab,
            scheduleDayView,
            productsTable,
            csvFileExport,
        ];

        expect(sources.filter((source) => source.includes(forbidden))).toEqual([]);
    });

    it('yes/no questions use confirmDialog; only native-only prompts keep plugin-dialog confirm/ask', () => {
        // File overwrite (OS save flow) and window close (webview may not paint) stay native.
        const allowed = [
            'features/export-csv/useCsvFileExport.ts',
            'features/export-xlsx/model/useExportXlsx.ts',
            'features/export-history-pdf/useExportHistoryPdf.ts',
            'views/active-roast/model/useRoastCloseGuard.ts',
        ];
        const sources = import.meta.glob<string>(['./**/*.{ts,tsx}', '!./**/*.test.{ts,tsx}'], {
            query: '?raw',
            import: 'default',
            eager: true,
        });
        const nativeAsk = /import\s*\{[^}]*\b(confirm|ask)\b[^}]*\}\s*from\s*'@tauri-apps\/plugin-dialog'/;
        const offenders = Object.entries(sources)
            .filter(([, source]) => nativeAsk.test(source))
            .map(([path]) => path.replace(/^\.\//, ''))
            .filter((path) => !allowed.includes(path));
        expect(offenders).toEqual([]);
        // A stale allowlist entry would hide nothing; keep it exact.
        expect(allowed.filter((path) => !nativeAsk.test(sources[`./${path}`] ?? ''))).toEqual([]);
    });

    it('cupping session delete uses an in-app modal, not plugin-dialog confirm', () => {
        expect(cuppingEventList).toContain('DangerDeleteConfirmModal');
        expect(cuppingEventDetail).toContain('DangerDeleteConfirmModal');
        expect(cuppingEventList).not.toMatch(/await confirm\(t\('cupping.deleteEventConfirm'/);
        expect(cuppingEventDetail).not.toMatch(/await confirm\(t\('cupping.deleteEventConfirm'/);
    });

    it('pending roast recovery discard uses an in-app modal, not plugin-dialog ask', () => {
        expect(pendingRoastRecovery).toContain('pending-roast-discard-modal');
        expect(pendingRoastRecovery).not.toMatch(/from '@tauri-apps\/plugin-dialog'/);
        expect(pendingRoastRecovery).not.toMatch(/\bask\(/);
    });

    it('roast summary discard uses an in-app modal, not plugin-dialog ask', () => {
        expect(roastSummaryModal).toContain('roast-summary-discard-modal');
        expect(roastSummaryModal).not.toMatch(/from '@tauri-apps\/plugin-dialog'/);
        expect(roastSummaryModal).not.toMatch(/\bask\(/);
    });
});
