import { TrainingUser } from '@crczp/training-model';

/** Longest full name, in characters, that is rendered unabridged on screen. */
export const MAX_FULL_NAME_DISPLAY_LENGTH = 64;

/**
 * Builds the name shown for a trainee on screen. A full name longer than
 * {@link MAX_FULL_NAME_DISPLAY_LENGTH} reduces the given name to its initial
 * and a period; a name without separate parts stays whole.
 *
 * @param user The resolved user, or undefined when none was resolved.
 * @returns The on-screen name, or undefined when there is no user.
 */
export function formatTraineeDisplayName(
    user: Pick<TrainingUser, 'name' | 'givenName' | 'familyName'> | undefined,
): string | undefined {
    if (!user || user.name.length <= MAX_FULL_NAME_DISPLAY_LENGTH) {
        return user?.name;
    }
    const givenInitial = Array.from(user.givenName ?? '')[0];
    return givenInitial && user.familyName ? `${givenInitial}. ${user.familyName}` : user.name;
}
