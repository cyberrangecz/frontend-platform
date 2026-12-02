/**
 * Formats a chart number rounded to at most 2 decimals, without trailing zeros.
 * Integers stay integers and floating point noise is removed.
 *
 * @param value The number to format; a numeric string is converted first.
 * @returns The rounded number as text, or the unchanged text for a non-finite value.
 */
export function formatChartNumber(value: number | string): string {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? String(Number(numeric.toFixed(2))) : String(value);
}

/**
 * Formats a chart number like {@link formatChartNumber}, prefixing positive values with a plus sign.
 *
 * @param value The signed number to format.
 * @returns The rounded number as text, with a leading `+` when it rounds above zero.
 */
export function formatSignedChartNumber(value: number): string {
    const text = formatChartNumber(value);
    return Number(text) > 0 ? `+${text}` : text;
}
