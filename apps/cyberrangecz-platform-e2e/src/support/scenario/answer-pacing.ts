import type { Page } from '@playwright/test';
import { statePaths, withFileLock, readState, writeState } from '../state-files';
import { existsSync } from 'node:fs';

/** Pause a trainee takes on a level before its right answer, lengthening the run. */
const THINK_MILLISECONDS = 3_000;

/** Least time between the right answers of any two trainees on one level, with margin over the cheating detection thresholds. */
const ANSWER_GAP_MILLISECONDS = 6_000;

interface AnswerLedger {
    lastSlot: number;
}

/**
 * Books the next free right-answer slot of a level across all trainee processes: at least the
 * think time from now and the answer gap after the latest booked slot.
 */
function bookAnswerSlot(levelNumber: number): number {
    const path = statePaths.answerSlots(levelNumber);
    return withFileLock(path, () => {
        const lastSlot = existsSync(path) ? readState<AnswerLedger>(path, 'an earlier trainee').lastSlot : 0;
        const slot = Math.max(Date.now() + THINK_MILLISECONDS, lastSlot + ANSWER_GAP_MILLISECONDS);
        writeState(path, { lastSlot: slot } satisfies AnswerLedger);
        return slot;
    });
}

/**
 * Waits until the trainee's booked slot for the right answer of a level, so no two trainees
 * answer one level within the answer gap of each other. The spread keeps each level readable
 * in the run graphs as an interval rather than a 1px point.
 *
 * @param page The trainee's page.
 * @param levelNumber Position of the level in the training, from 1; keys the slot ledger.
 */
export async function awaitAnswerSlot(page: Page, levelNumber: number): Promise<void> {
    await page.waitForTimeout(Math.max(0, bookAnswerSlot(levelNumber) - Date.now()));
}
