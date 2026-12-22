import { Document, Page, StyleSheet, Text, View } from '@react-pdf/renderer';
import { pdfFontFamily } from '@shared/lib/pdf-fonts';
import type { PrintPalette } from '@shared/lib/print-palette';
import { roastPdfLayout } from '@shared/lib/roast-pdf-layout';

const COLUMNS = [
    { key: 'product', width: 150 },
    { key: 'spec', width: 120 },
    { key: 'ordered', width: 44 },
    { key: 'onHand', width: 44 },
    { key: 'left', width: 44 },
    { key: 'ready', width: 44 },
    { key: 'lots', width: 120 },
    { key: 'orders', width: 130 },
    { key: 'packed', width: 56 },
    { key: 'done', width: 32 },
] as const;
type ColumnKey = (typeof COLUMNS)[number]['key'];

/** Blank on paper: the packer fills it in. */
export type PackagingSheetRow = { id: string } & Record<Exclude<ColumnKey, 'packed' | 'done'>, string>;

export type PackagingSheetProps = {
    title: string;
    meta: string[];
    totals: string;
    columns: Record<ColumnKey, string>;
    rows: PackagingSheetRow[];
    checklistTitle: string;
    checklist: string[];
    signatures: string[];
};

const NUMERIC: ReadonlySet<ColumnKey> = new Set(['ordered', 'onHand', 'left', 'ready']);

export const PackagingSheetDocument = ({
    title,
    meta,
    totals,
    columns,
    rows,
    checklistTitle,
    checklist,
    signatures,
    palette: c,
}: PackagingSheetProps & { palette: PrintPalette }) => {
    const styles = StyleSheet.create({
        page: {
            padding: roastPdfLayout.margin,
            fontFamily: pdfFontFamily,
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
        blank: { height: 12, borderBottomWidth: 0.75, borderBottomColor: c.secondary, marginRight: 8 },
        box: { width: 10, height: 10, borderWidth: 0.75, borderColor: c.secondary, marginLeft: 8 },
        footer: { flexDirection: 'row', gap: 24, marginTop: 18 },
        checkItem: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
        checkBox: { width: 8, height: 8, borderWidth: 0.75, borderColor: c.secondary },
        sign: { width: 160, borderTopWidth: 0.75, borderTopColor: c.secondary, paddingTop: 4, marginTop: 28 },
    });
    return (
        <Document title={title}>
            <Page size="A4" orientation="landscape" style={styles.page}>
                <View style={styles.header}>
                    <Text style={styles.title}>{title}</Text>
                    <View>
                        {meta.map((line) => (
                            <Text key={line} style={styles.meta}>
                                {line}
                            </Text>
                        ))}
                    </View>
                </View>
                <Text style={styles.totals}>{totals}</Text>
                <View style={styles.headRow} fixed>
                    {COLUMNS.map(({ key, width }) => (
                        <Text key={key} style={[styles.head, { width }, NUMERIC.has(key) ? styles.num : {}]}>
                            {columns[key]}
                        </Text>
                    ))}
                </View>
                {rows.map((r) => (
                    <View key={r.id} style={styles.row} wrap={false}>
                        {COLUMNS.map(({ key, width }) =>
                            key === 'packed' || key === 'done' ? (
                                <View key={key} style={{ width }}>
                                    <View style={key === 'done' ? styles.box : styles.blank} />
                                </View>
                            ) : (
                                <Text key={key} style={[styles.cell, { width }, NUMERIC.has(key) ? styles.num : {}]}>
                                    {r[key]}
                                </Text>
                            ),
                        )}
                    </View>
                ))}
                <View style={styles.footer} wrap={false}>
                    <View style={{ flex: 1 }}>
                        <Text style={styles.head}>{checklistTitle}</Text>
                        {checklist.map((item) => (
                            <View key={item} style={styles.checkItem}>
                                <View style={styles.checkBox} />
                                <Text>{item}</Text>
                            </View>
                        ))}
                    </View>
                    <View>
                        {signatures.map((s) => (
                            <Text key={s} style={styles.sign}>
                                {s}
                            </Text>
                        ))}
                    </View>
                </View>
            </Page>
        </Document>
    );
};
