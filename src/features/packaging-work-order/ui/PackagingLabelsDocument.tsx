import { Document, Page, StyleSheet, Text, View } from '@react-pdf/renderer';
import { pdfFontFamily } from '@shared/lib/pdf-fonts';
import type { PrintPalette } from '@shared/lib/print-palette';

/** Only what the completion recorded: a roast date or lot the packer did not declare is left out. */
export type PackagingLabelsProps = {
    name: string;
    /** Weight, grind. */
    spec: string;
    /** `Label value` lines. */
    lines: string[];
    copies: number;
};

const MM = 72 / 25.4;
/** 60 x 40 mm, one label per page so a label printer cuts between them. */
const LABEL_SIZE: [number, number] = [60 * MM, 40 * MM];

export const PackagingLabelsDocument = ({
    name,
    spec,
    lines,
    copies,
    palette,
}: PackagingLabelsProps & { palette: PrintPalette }) => {
    const styles = StyleSheet.create({
        page: { padding: 8, fontFamily: pdfFontFamily, color: palette.text, backgroundColor: palette.page },
        name: { fontSize: 12, fontWeight: 600, lineHeight: 1.2, maxLines: 2 },
        spec: { fontSize: 9, marginTop: 3 },
        lines: { marginTop: 'auto' },
        line: { fontSize: 7, color: palette.secondary, lineHeight: 1.4 },
    });
    return (
        <Document title={name}>
            {Array.from({ length: copies }, (_, i) => (
                <Page key={i} size={LABEL_SIZE} style={styles.page} wrap={false}>
                    <Text style={styles.name}>{name}</Text>
                    <Text style={styles.spec}>{spec}</Text>
                    <View style={styles.lines}>
                        {lines.map((line) => (
                            <Text key={line} style={styles.line}>
                                {line}
                            </Text>
                        ))}
                    </View>
                </Page>
            ))}
        </Document>
    );
};
