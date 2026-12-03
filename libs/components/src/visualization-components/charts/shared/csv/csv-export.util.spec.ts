import { describe, expect, it } from 'vitest';
import { CsvColumn } from './csv-exportable';
import { serializeCsv } from './csv-export.util';

interface Row {
    readonly text: string;
    readonly amount: number;
}

const columns: ReadonlyArray<CsvColumn<Row>> = [
    { header: 'Text', value: (row) => row.text },
    { header: 'Amount', value: (row) => row.amount },
];

describe('serializeCsv', () => {
    it.each(['=1+1', '+1', '-1+2', '@SUM(A1)', '\tcmd', '\rcmd', '=cmd|calc\nsecond line'])(
        'prefixes the formula payload %j with an apostrophe',
        (payload) => {
            const csv = serializeCsv(columns, [{ text: payload, amount: 1 }]);
            expect(csv).toContain("'" + payload.replaceAll('"', '""'));
            expect(csv).not.toMatch(/(^|,|\n)"?[=+@\t\r-]/);
        },
    );

    it('escapes formula payloads in headers', () => {
        const csv = serializeCsv([{ header: '=HYPERLINK("x")', value: (row: Row) => row.text }], []);
        expect(csv.startsWith('"\'=HYPERLINK(""x"")"')).toBe(true);
    });

    it('keeps ordinary text, a lone minus and negative numbers unchanged', () => {
        const csv = serializeCsv(columns, [
            { text: 'plain', amount: -5 },
            { text: '-', amount: 0 },
        ]);
        expect(csv.split('\r\n')).toEqual(['Text,Amount', 'plain,-5', '-,0']);
    });

    it('quotes cells holding commas and quotes', () => {
        const csv = serializeCsv(columns, [{ text: 'a,"b"', amount: 1 }]);
        expect(csv).toContain('"a,""b""",1');
    });
});
