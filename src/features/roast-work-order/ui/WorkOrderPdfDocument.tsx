import { Document, Font, Page, StyleSheet, Text, View } from '@react-pdf/renderer';
import type { PrintPalette } from '@shared/lib/print-palette';
import { roastPdfLayout } from '@shared/lib/roast-pdf-layout';
import { formatDuration, formatOrderRef, type WorkOrder } from '../lib/compose';
import type { WorkOrderPdfLabels } from '../lib/pdf-labels';

Font.register({
    family: roastPdfLayout.fontFamily,
    fonts: [
        { src: `${import.meta.env.BASE_URL}fonts/SUIT-Regular.ttf`, fontWeight: 400 },
        { src: `${import.meta.env.BASE_URL}fonts/SUIT-SemiBold.ttf`, fontWeight: 600 },
    ],
});
Font.register({ family: 'Noto PDF', src: `${import.meta.env.BASE_URL}fonts/NotoSansJP-Regular.woff` });
// Korean words must wrap as words, not split into hyphenated syllables.
Font.registerHyphenationCallback((word) => [word]);

const COLUMNS = [
    { key: 'sequence', width: 22 },
    { key: 'bean', width: 110 },
    { key: 'machine', width: 62 },
    { key: 'batches', width: 46 },
    { key: 'input', width: 46 },
    { key: 'target', width: 46 },
    { key: 'loss', width: 34 },
    { key: 'profile', width: 80 },
    { key: 'duration', width: 38 },
    { key: 'orders', width: 120 },
    { key: 'notes', width: 120 },
    { key: 'done', width: 32 },
] as const;

const makeStyles = (c: PrintPalette) =>
    StyleSheet.create({
        page: {
            padding: roastPdfLayout.margin,
            fontFamily: [roastPdfLayout.fontFamily, 'Noto PDF'],
            fontSize: 8,
            color: c.text,
            backgroundColor: c.page,
        },
        header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 12 },
        title: { fontSize: 16, fontWeight: 600 },
        meta: { fontSize: 9, color: c.secondary, textAlign: 'right', lineHeight: 1.4 },
        totals: { marginBottom: 10, fontSize: 9, color: c.secondary },
        row: { flexDirection: 'row', borderBottomWidth: 0.5, borderBottomColor: c.rule, paddingVertical: 5 },
        headRow: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: c.text, paddingBottom: 4 },
        head: { fontSize: 7, fontWeight: 600, color: c.secondary, paddingRight: 4 },
        cell: { paddingRight: 4 },
        num: { textAlign: 'right', paddingRight: 6 },
        sub: { color: c.muted, fontSize: 7 },
        hold: { fontWeight: 600 },
        box: { width: 10, height: 10, borderWidth: 0.75, borderColor: c.secondary, marginLeft: 8 },
        footer: { flexDirection: 'row', gap: 24, marginTop: 18 },
        checklist: { flex: 1 },
        checkItem: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
        checkBox: { width: 8, height: 8, borderWidth: 0.75, borderColor: c.secondary },
        sign: { width: 160, borderTopWidth: 0.75, borderTopColor: c.secondary, paddingTop: 4, marginTop: 28 },
    });

const NUMERIC = new Set(['batches', 'input', 'target', 'loss', 'duration']);

type Props = { workOrder: WorkOrder; labels: WorkOrderPdfLabels; printedAt: string; palette: PrintPalette };

export const WorkOrderPdfDocument = ({ workOrder, labels, printedAt, palette }: Props) => {
    const styles = makeStyles(palette);
    return (
        <Document title={`${labels.title} ${workOrder.number}`}>
            <Page size="A4" orientation="landscape" style={styles.page}>
                <View style={styles.header}>
                    <Text style={styles.title}>{labels.title}</Text>
                    <View>
                        <Text style={styles.meta}>
                            {labels.number} {workOrder.number}
                        </Text>
                        <Text style={styles.meta}>
                            {labels.date} {workOrder.date}
                        </Text>
                        <Text style={styles.meta}>
                            {labels.printedAt} {printedAt}
                        </Text>
                    </View>
                </View>
                <Text style={styles.totals}>{labels.totals}</Text>

                <View style={styles.headRow} fixed>
                    {COLUMNS.map((c) => (
                        <Text
                            key={c.key}
                            style={[styles.head, { width: c.width }, NUMERIC.has(c.key) ? styles.num : {}]}
                        >
                            {labels[c.key]}
                        </Text>
                    ))}
                </View>
                {workOrder.rows.length === 0 ? <Text style={{ marginTop: 10 }}>{labels.empty}</Text> : null}
                {workOrder.rows.map((r) => (
                    <View key={r.batchId} style={styles.row} wrap={false}>
                        <Text style={[styles.cell, { width: 22 }]}>{r.sequence}</Text>
                        <View style={[styles.cell, { width: 110 }]}>
                            <Text>{r.beanName}</Text>
                            {r.greenLot ? <Text style={styles.sub}>{r.greenLot}</Text> : null}
                        </View>
                        <View style={[styles.cell, { width: 62 }]}>
                            <Text>{r.machineName ?? '—'}</Text>
                            {r.assigneeName ? <Text style={styles.sub}>{r.assigneeName}</Text> : null}
                        </View>
                        <Text style={[styles.cell, styles.num, { width: 46 }]}>
                            {r.completedSessions}/{r.batchCount}
                        </Text>
                        <Text style={[styles.cell, styles.num, { width: 46 }]}>{r.batchSizeKg.toFixed(2)}</Text>
                        <Text style={[styles.cell, styles.num, { width: 46 }]}>{r.targetRoastedKg.toFixed(2)}</Text>
                        <Text style={[styles.cell, styles.num, { width: 34 }]}>{r.expectedLossPct.toFixed(1)}</Text>
                        <Text style={[styles.cell, { width: 80 }]}>{r.profileName ?? '—'}</Text>
                        <Text style={[styles.cell, styles.num, { width: 38 }]}>
                            {formatDuration(r.durationSeconds)}
                        </Text>
                        <Text style={[styles.cell, { width: 120 }]}>
                            {r.orders.length
                                ? r.orders.map((o) => formatOrderRef(o, labels.orderClosed)).join('\n')
                                : '—'}
                        </Text>
                        <View style={[styles.cell, { width: 120 }]}>
                            {r.holdReason ? (
                                <Text style={styles.hold}>{`${labels.onHold}: ${r.holdReason}`}</Text>
                            ) : null}
                            <Text>{r.notes || ''}</Text>
                        </View>
                        <View style={{ width: 32 }}>
                            <View style={styles.box} />
                        </View>
                    </View>
                ))}

                <View style={styles.footer} wrap={false}>
                    <View style={styles.checklist}>
                        <Text style={styles.head}>{labels.checklistTitle}</Text>
                        {labels.checklist.map((item) => (
                            <View key={item} style={styles.checkItem}>
                                <View style={styles.checkBox} />
                                <Text>{item}</Text>
                            </View>
                        ))}
                    </View>
                    <View>
                        <Text style={styles.sign}>{labels.roaster}</Text>
                        <Text style={styles.sign}>{labels.checkedBy}</Text>
                    </View>
                </View>
            </Page>
        </Document>
    );
};
