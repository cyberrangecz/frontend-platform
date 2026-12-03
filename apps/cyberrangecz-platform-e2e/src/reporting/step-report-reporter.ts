import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { FullConfig, Reporter, TestCase, TestResult } from '@playwright/test/reporter';
import { failedStepsOf, STEP_PATH_SEPARATOR } from './step-outcomes';

export interface StepReportOptions {
    /** JSON file receiving the failed steps of the run, relative to the config. */
    reportFile: string;
}

interface FailedAttemptRecord {
    test: string;
    attempt: number;
    status: TestResult['status'];
    steps: { path: string; message: string }[];
}

/**
 * Writes, once the run ends, a JSON array holding one record for every failed attempt that
 * ended with a failed step: the test's full title, the attempt number counted from 1, the
 * attempt's status and each failed step with its path and the first line of its error.
 */
export default class StepReportReporter implements Reporter {
    private reportFile = '';
    private readonly records: FailedAttemptRecord[] = [];

    constructor(private readonly options: StepReportOptions) {}

    onBegin(config: FullConfig): void {
        const configFolder = config.configFile ? dirname(config.configFile) : config.rootDir;
        this.reportFile = resolve(configFolder, this.options.reportFile);
    }

    onTestEnd(test: TestCase, result: TestResult): void {
        if (result.status === 'passed' || result.status === 'skipped') {
            return;
        }
        const steps = failedStepsOf(result).map((step) => ({
            path: step.path.join(STEP_PATH_SEPARATOR),
            message: step.message,
        }));
        if (steps.length > 0) {
            this.records.push({
                test: test.titlePath().slice(1).join(STEP_PATH_SEPARATOR),
                attempt: result.retry + 1,
                status: result.status,
                steps,
            });
        }
    }

    onEnd(): void {
        mkdirSync(dirname(this.reportFile), { recursive: true });
        writeFileSync(this.reportFile, `${JSON.stringify(this.records, null, 2)}\n`);
    }

    printsToStdio(): boolean {
        return false;
    }
}
