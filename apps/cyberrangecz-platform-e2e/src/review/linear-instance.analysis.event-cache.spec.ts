import type { Page } from '@playwright/test';
import { BROWSER_KEYS, type BrowserKey } from '../support/accounts';
import { AnalysisDashboard } from '../support/pages/review/analysis-dashboard';
import type { ReviewRun } from '../support/pages/review/review-runs';
import { expect, test } from '../support/pages/review/review-test';

/** Storage failures of the cache worker: a fatal access-handle error of the OPFS pool, or the IndexedDB closing race. */
const FATAL_STORAGE_ERROR = /NoModificationAllowedError|connection is closing|IDBDatabase/i;
/** Longer than the window in which the event cache treats a just-synced event type as fresh and skips its fetch. */
const PAST_FRESHNESS_MILLISECONDS = 1_500;
const RELOAD_STORM_COUNT = 10;
const RELOAD_STORM_PAUSE_MILLISECONDS = 250;
const RECOVERY_TIMEOUT_MILLISECONDS = 60_000;

interface EventFetch {
    eventType: string | null;
    sinceTimestamp: number;
}

/** Records the event type and `sinceTimestamp` of every event fetch the page sends for the instance from now on. */
function recordEventFetches(page: Page, instanceId: number): EventFetch[] {
    const fetches: EventFetch[] = [];
    page.on('request', (request) => {
        const url = new URL(request.url());
        if (url.pathname.endsWith(`/training-instances/${instanceId}/events`)) {
            fetches.push({
                eventType: url.searchParams.get('eventType'),
                sinceTimestamp: Number(url.searchParams.get('sinceTimestamp')),
            });
        }
    });
    return fetches;
}

/** The first fetch of each event type, in the order the types were first fetched. */
function firstFetchOfEachType(fetches: EventFetch[]): EventFetch[] {
    const firstByType = new Map<string | null, EventFetch>();
    for (const fetch of fetches) {
        if (!firstByType.has(fetch.eventType)) {
            firstByType.set(fetch.eventType, fetch);
        }
    }
    return [...firstByType.values()];
}

/** Records the console messages and uncaught errors of the page that report a fatal storage failure. */
function recordStorageFailures(page: Page): string[] {
    const failures: string[] = [];
    page.on('console', (message) => {
        if (FATAL_STORAGE_ERROR.test(message.text())) {
            failures.push(message.text());
        }
    });
    page.on('pageerror', (error) => {
        if (FATAL_STORAGE_ERROR.test(error.message)) {
            failures.push(error.message);
        }
    });
    return failures;
}

test.describe('linear-instance.analysis event cache', () => {
    test.use({ account: 'trainingOrganizer' });

    let dashboard: AnalysisDashboard;

    test.beforeEach(({ page, shared }) => {
        dashboard = new AnalysisDashboard(page, shared.trainingInstance.id);
    });

    /** Waits until the scoreboard, which reads the event cache, shows the run of every browser's trainee. */
    async function expectScoreboardFromCache(reviewRuns: Record<BrowserKey, ReviewRun>) {
        for (const browser of BROWSER_KEYS) {
            await expect(dashboard.scoreboardRow(reviewRuns[browser].runId)).toBeVisible({
                timeout: RECOVERY_TIMEOUT_MILLISECONDS,
            });
        }
    }

    test('a first visit fetches every event type from the start and a reload fetches only newer events', async ({
        page,
        shared,
        reviewRuns,
    }) => {
        test.setTimeout(240_000);
        const fetches = recordEventFetches(page, shared.trainingInstance.id);

        await test.step('a first visit fetches every event type from the start and renders the runs from the cache', async () => {
            await dashboard.open();

            await expectScoreboardFromCache(reviewRuns);
            expect.soft(fetches.length, 'event fetches of the first visit').toBeGreaterThan(0);
            expect
                .soft(
                    firstFetchOfEachType(fetches).every(({ sinceTimestamp }) => sinceTimestamp === 0),
                    'every first fetch starts from the beginning',
                )
                .toBe(true);
        });

        await test.step('a reload keeps the cached events and fetches only events newer than them', async () => {
            await page.waitForTimeout(PAST_FRESHNESS_MILLISECONDS);
            fetches.length = 0;

            await page.reload();

            await expectScoreboardFromCache(reviewRuns);
            await expect
                .poll(() => fetches.some(({ sinceTimestamp }) => sinceTimestamp > 0), {
                    message: 'a fetch resumed from a cached event',
                })
                .toBe(true);
        });
    });

    test('rapid overlapping reloads leave the cache working, its events kept and no storage error', async ({
        page,
        shared,
        reviewRuns,
    }) => {
        const storageFailures = recordStorageFailures(page);
        await dashboard.open();
        await expectScoreboardFromCache(reviewRuns);

        for (let reload = 0; reload < RELOAD_STORM_COUNT; reload++) {
            await page.reload({ waitUntil: 'commit' });
            await page.waitForTimeout(RELOAD_STORM_PAUSE_MILLISECONDS);
        }

        await expect(dashboard.title).toBeVisible({ timeout: RECOVERY_TIMEOUT_MILLISECONDS });
        await expectScoreboardFromCache(reviewRuns);
        await expect(dashboard.errorPlaceholder(dashboard.panel('Scoreboard'))).toHaveCount(0);
        await page.waitForTimeout(PAST_FRESHNESS_MILLISECONDS);
        const fetches = recordEventFetches(page, shared.trainingInstance.id);
        await page.reload();
        await expectScoreboardFromCache(reviewRuns);
        await expect
            .poll(() => fetches.some(({ sinceTimestamp }) => sinceTimestamp > 0), { message: 'a fetch resumed from a cached event' })
            .toBe(true);
        expect(storageFailures, `fatal storage errors:\n${storageFailures.join('\n')}`).toHaveLength(0);
    });
});
