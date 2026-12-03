import { describe, expect, it } from 'vitest';
import { formatTraineeDisplayName, MAX_FULL_NAME_DISPLAY_LENGTH } from './trainee-display-name';

function userOf(name: string, givenName?: string, familyName?: string) {
    return { name, givenName, familyName };
}

function nameOfLength(length: number): string {
    return 'x'.repeat(length);
}

describe('formatTraineeDisplayName', () => {
    it('answers undefined when no user was resolved', () => {
        expect(formatTraineeDisplayName(undefined)).toBeUndefined();
    });

    it('keeps a name of the longest unabridged length whole', () => {
        const name = nameOfLength(MAX_FULL_NAME_DISPLAY_LENGTH);

        expect(formatTraineeDisplayName(userOf(name, 'Given', 'Family'))).toBe(name);
    });

    it('abridges a name one character over the limit to the initial and the family name', () => {
        const name = nameOfLength(MAX_FULL_NAME_DISPLAY_LENGTH + 1);

        expect(formatTraineeDisplayName(userOf(name, 'Given', 'Family'))).toBe('G. Family');
    });

    it('keeps a long name whole when the given name is missing', () => {
        const name = nameOfLength(MAX_FULL_NAME_DISPLAY_LENGTH + 1);

        expect(formatTraineeDisplayName(userOf(name, undefined, 'Family'))).toBe(name);
        expect(formatTraineeDisplayName(userOf(name, '', 'Family'))).toBe(name);
    });

    it('keeps a long name whole when the family name is missing', () => {
        const name = nameOfLength(MAX_FULL_NAME_DISPLAY_LENGTH + 1);

        expect(formatTraineeDisplayName(userOf(name, 'Given'))).toBe(name);
        expect(formatTraineeDisplayName(userOf(name, 'Given', ''))).toBe(name);
    });

    it('takes the whole first character of a given name that starts with a surrogate pair', () => {
        const name = nameOfLength(MAX_FULL_NAME_DISPLAY_LENGTH + 1);

        expect(formatTraineeDisplayName(userOf(name, '\u{1F600}mil', 'Family'))).toBe('\u{1F600}. Family');
    });
});
