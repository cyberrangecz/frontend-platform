import { describe, expect, it } from 'vitest';
import { formatChartNumber, formatSignedChartNumber } from './number-formatters';

describe('formatChartNumber', () => {
    it('removes floating point noise', () => {
        expect(formatChartNumber(0.6000000000000001)).toBe('0.6');
        expect(formatChartNumber(0.1 + 0.2)).toBe('0.3');
    });

    it('rounds to at most 2 decimals', () => {
        expect(formatChartNumber(1.236)).toBe('1.24');
        expect(formatChartNumber(2.5)).toBe('2.5');
    });

    it('keeps integers and drops trailing zeros', () => {
        expect(formatChartNumber(40)).toBe('40');
        expect(formatChartNumber(3.0)).toBe('3');
        expect(formatChartNumber(1.999)).toBe('2');
    });

    it('never yields negative zero', () => {
        expect(formatChartNumber(-0.001)).toBe('0');
    });

    it('passes a non-finite value through', () => {
        expect(formatChartNumber(Number.NaN)).toBe('NaN');
    });
});

describe('formatSignedChartNumber', () => {
    it('prefixes positive values with a plus sign', () => {
        expect(formatSignedChartNumber(1.5000000000000002)).toBe('+1.5');
    });

    it('leaves zero and negative values unsigned', () => {
        expect(formatSignedChartNumber(0.001)).toBe('0');
        expect(formatSignedChartNumber(-2.25)).toBe('-2.25');
    });
});
