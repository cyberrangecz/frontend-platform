import { unparse } from 'papaparse';
import { saveAs } from 'file-saver';
import { CsvColumn, CsvExportable } from './csv-exportable';

/**
 * Matches text a spreadsheet would evaluate as a formula: a leading `=`, `+`, `@`, tab or
 * carriage return, or a `-` followed by anything. A lone `-` stays literal. Newlines inside
 * the text do not hide the leading character.
 */
const FORMULA_PATTERN = /^(?:[=+@\t\r]|-[\s\S])/;

/**
 * Serializes rows to CSV text through papaparse. Text cells and headers matching
 * {@link FORMULA_PATTERN} are prefixed with an apostrophe so spreadsheets show them
 * literally; numeric and boolean cells are written unchanged.
 *
 * @param columns  Column definitions: header becomes the label, the accessor the cell value.
 * @param rows     The rows to serialize.
 * @returns The CSV text, headers first.
 */
export function serializeCsv<Row>(columns: ReadonlyArray<CsvColumn<Row>>, rows: ReadonlyArray<Row>): string {
    return unparse(
        {
            fields: columns.map((column) => column.header),
            data: rows.map((row) => columns.map((column) => column.value(row))),
        },
        { escapeFormulae: FORMULA_PATTERN },
    );
}

/**
 * Serializes a panel's displayed rows to CSV and triggers a download through file-saver.
 *
 * Awaits {@link CsvExportable.csvRows} so panels may resolve rows on demand
 * (e.g. fetching entity names at export time) without blocking the polling loop.
 *
 * @param exportable  The panel implementing the export contract.
 */
export async function exportCsv<Row>(exportable: CsvExportable<Row>): Promise<void> {
    const csv = serializeCsv(exportable.csvColumns(), await exportable.csvRows());
    const filename = exportable.csvFilename();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    saveAs(blob, filename.endsWith('.csv') ? filename : `${filename}.csv`);
}
