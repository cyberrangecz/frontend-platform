import type { TestResult, TestStep } from '@playwright/test/reporter';

/** Separates the titles of nested steps in a step path. */
export const STEP_PATH_SEPARATOR = ' > ';

/** The category Playwright gives the steps a spec opens with `test.step`. */
const SPEC_STEP_CATEGORY = 'test.step';

const ANSI_ESCAPE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

/** A step that ended with an error, named by the `test.step` titles around it. */
export interface FailedStep {
    /** Titles of the enclosing `test.step` blocks, outermost first; empty when the error arose outside any step. */
    path: readonly string[];
    /** First line of the error. */
    message: string;
}

/** A `test.step` block that ended, with the time it took. */
export interface TimedStep {
    path: string;
    seconds: number;
}

export function stripAnsi(text: string): string {
    return text.replace(ANSI_ESCAPE, '');
}

/**
 * Every innermost step of an attempt that ended with an error, in run order. A soft assertion
 * that fails inside a step counts as one failure of that step, so one attempt can list several.
 */
export function failedStepsOf(result: TestResult): FailedStep[] {
    const failed: FailedStep[] = [];
    const visit = (steps: readonly TestStep[], ancestors: readonly string[]): void => {
        for (const step of steps) {
            const path = step.category === SPEC_STEP_CATEGORY ? [...ancestors, step.title] : ancestors;
            const failedBefore = failed.length;
            visit(step.steps, path);
            if (step.error && failed.length === failedBefore) {
                failed.push({ path, message: firstErrorLine(step.error.message ?? step.error.stack ?? '') });
            }
        }
    };
    visit(result.steps, []);
    return failed;
}

/** Every `test.step` block of an attempt that ended without an error, nested ones under their full path. */
export function passedStepDurationsOf(result: TestResult): TimedStep[] {
    const timed: TimedStep[] = [];
    const visit = (steps: readonly TestStep[], ancestors: readonly string[]): void => {
        for (const step of steps) {
            const isSpecStep = step.category === SPEC_STEP_CATEGORY;
            const path = isSpecStep ? [...ancestors, step.title] : ancestors;
            if (isSpecStep && !step.error) {
                timed.push({ path: path.join(STEP_PATH_SEPARATOR), seconds: step.duration / 1000 });
            }
            visit(step.steps, path);
        }
    };
    visit(result.steps, []);
    return timed;
}

/** One line naming the failed step, the attempt it failed in (counted from 1) and its error. */
export function formatFailedStep(step: FailedStep, attempt: number): string {
    const path = step.path.length > 0 ? step.path.join(STEP_PATH_SEPARATOR) : '(outside any step)';
    return `STEP FAILED (attempt ${attempt}): ${path}: ${step.message}`;
}

function firstErrorLine(message: string): string {
    const line = stripAnsi(message)
        .split('\n')
        .map((candidate) => candidate.trim())
        .find((candidate) => candidate !== '');
    return (line ?? 'no error message').replace(/^Error: /, '');
}
