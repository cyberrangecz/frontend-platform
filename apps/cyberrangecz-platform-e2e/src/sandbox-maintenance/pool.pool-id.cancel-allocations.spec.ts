import type { Page } from '@playwright/test';
import type { ApiClient } from '../support/api/api-client';
import { environment } from '../support/environment';
import { attemptLedgerOf, entityName } from '../support/fixtures';
import {
    allocateUnits,
    deletePool,
    describeUnitStages,
    firstUnit,
    hasUnfinishedAllocation,
    isInFirstStage,
    isReady,
    listUnits,
    requireUnitState,
    waitForPoolToDrain,
    waitForUnits,
} from '../support/pages/pool/allocation-units';
import { expect, test } from '../support/pages/pool/maintenance-pool-test';
import { type AllocationUnitRecord, createPool } from '../support/pages/pool/pool-data';
import { PoolDetailPage } from '../support/pages/pool/pool-detail-page';
import { PoolOverviewPage } from '../support/pages/pool/pool-overview-page';
import { notificationMenu, openNotificationMenu } from '../support/ui';

const CHAIN_POOL_SIZE = 4;
const BUILD_START_TIMEOUT_MILLISECONDS = 5 * 60_000;
const REMOVED_CONTROLS = ['Cancel Queued', 'Force Cancel Allocation', 'Force Cleanup'];
const CANCEL_REQUEST_SETTLE_MILLISECONDS = 2_000;
const RAM_SETTLE_INTERVAL_MILLISECONDS = 30_000;
const RAM_SETTLE_MAX_READS = 20;

interface UnitCancellation {
    unit_id: number;
    action: string;
}

test.use({ account: 'sandboxOrganizer' });

const cancelControl = (page: Page) => page.getByRole('button', { name: 'Cancel all allocations' });
const confirmDialog = (page: Page) => page.getByRole('dialog');
const cancellationToast = (page: Page) =>
    page
        .getByText(/\d+ allocations? cancelled|\d+ stop pending|\d+ already finished|\d+ failed|No allocation to cancel/)
        .first();

const ascending = (ids: number[]) => [...ids].sort((first, second) => first - second);

/** Counts the Cancel all allocations requests the page sends from now on. */
function countCancelRequests(page: Page): () => number {
    let sent = 0;
    page.on('request', (request) => {
        if (request.method() === 'POST' && /\/pools\/\d+\/cancel-allocations/.test(request.url())) {
            sent++;
        }
    });
    return () => sent;
}

/** Reads the in-use RAM of the cloud project. */
async function readRamInUse(sandbox: ApiClient): Promise<number> {
    return (await sandbox.get<{ quotas: { ram: { in_use: number } } }>('/info')).quotas.ram.in_use;
}

/**
 * The quota follows a cleanup with a delay; reads it until two reads in a row agree, and gives
 * up with the last read after the given number of reads.
 */
async function ramInUseOnceSettled(page: Page, sandbox: ApiClient): Promise<number> {
    let previous = await readRamInUse(sandbox);
    for (let read = 1; read < RAM_SETTLE_MAX_READS; read++) {
        await page.waitForTimeout(RAM_SETTLE_INTERVAL_MILLISECONDS);
        const current = await readRamInUse(sandbox);
        if (current === previous) {
            return current;
        }
        previous = current;
    }
    return previous;
}

/** Opens the pool detail and the confirmation of Cancel all allocations. */
async function openCancelConfirmation(page: Page, poolId: number): Promise<void> {
    await new PoolDetailPage(page).open(poolId);
    await expect(cancelControl(page)).toBeEnabled();
    await cancelControl(page).click();
    await expect(confirmDialog(page)).toBeVisible();
}

/** Whether the unit's first stage has finished or failed. */
const hasLeftFirstStage = (unit: AllocationUnitRecord): boolean =>
    !['IN_QUEUE', 'RUNNING'].includes(unit.allocation_request.stages[0] ?? 'IN_QUEUE');

/**
 * The value an earlier step of a serial chain recorded.
 *
 * @throws {Error} When that step recorded nothing, naming it.
 */
function recordedBy<T>(step: string, value: T | undefined): T {
    if (value === undefined) {
        throw new Error(`Step "${step}" recorded nothing; the chain has to run from its first step`);
    }
    return value;
}

const STEPS = {
    emptyPool: '0. Cancel all allocations is disabled while the pool has no sandbox',
    firstAllocation: '1. allocates sandbox A and waits until its first stage runs',
    deleteAllWarning: '2. Delete All warns in the notifications panel about A, whose first stage is running, and leaves it',
    deleteUnlockedWarning:
        '3. Delete Unlocked warns in the notifications panel about A, whose first stage is running, and leaves it',
    queuedAllocation: '4. allocates sandboxes B, C and D once the first stage of A has ended',
    controls: '5. the page offers Cancel all allocations and no removed control while B, C and D are unfinished',
    confirmation: '6. the confirmation names the whole pool, the shown counts and the consequences',
    keepAllocations: '7. Keep allocations changes nothing',
    firstReady: '8. sandbox A becomes ready',
    cancelAll:
        '9. confirming Cancel all allocations cancels B, C and D, keeps A ready and a second cancel finds nothing',
    cleanupOfReady: '10. Cancel all allocations stays enabled while Delete All cleans up A',
    overviewDelete: '11. once the cleanup of A has emptied the pool, the pool overview Delete stays disabled until the pool list has refreshed',
    ramReturns: '12. the in-use RAM returns to what it was before the chain allocated',
} as const;

test.describe('pool.pool-id maintenance of one pool of 4 through allocation, cancel and cleanup', () => {
    test.describe.configure({ mode: 'serial', timeout: 2 * environment.sandboxBuildTimeoutMilliseconds });

    let poolId: number | undefined;
    let ramBaseline: number | undefined;
    let firstUnitId: number | undefined;
    let queuedUnitIds: number[] | undefined;
    let poolEmptied: true | undefined;

    /** All four units in the pool, with B, C or D still queued or building. */
    const someQueuedUnitUnfinished = {
        name: 'holding an unfinished allocation of B, C or D',
        holds: (units: readonly AllocationUnitRecord[]) =>
            units.length === CHAIN_POOL_SIZE &&
            units.some(
                (unit) =>
                    recordedBy(STEPS.queuedAllocation, queuedUnitIds).includes(unit.id) &&
                    unit.cleanup_request === null &&
                    hasUnfinishedAllocation(unit),
            ),
    };

    /** A alone in the pool with its first stage running, which a cleanup request leaves alone. */
    const firstUnitInFirstStage = {
        name: 'A alone with its first stage running',
        holds: (units: readonly AllocationUnitRecord[]) =>
            units.length === 1 &&
            units[0]?.id === recordedBy(STEPS.firstAllocation, firstUnitId) &&
            isInFirstStage(units[0]),
    };

    test.beforeAll(async ({ apiAs, shared, browserKey }, testInfo) => {
        const pool = await createPool(apiAs('sandboxOrganizer').sandbox, shared, {
            maxSize: CHAIN_POOL_SIZE,
            comment: entityName('maintenance-chain-pool', browserKey, shared, testInfo),
        });
        attemptLedgerOf(testInfo).recordPool(pool.id);
        poolId = pool.id;
    });

    test.afterAll(async ({ apiAs }, testInfo) => {
        if (poolId !== undefined) {
            testInfo.setTimeout(environment.sandboxBuildTimeoutMilliseconds + 2 * 60_000);
            await deletePool(apiAs('sandboxOrganizer').sandbox, poolId);
        }
    });

    const chainPool = () => recordedBy('pool creation before the first step', poolId);

    /** Runs a Delete menu entry on the pool holding only A and checks the warning naming A and that A keeps no cleanup. */
    async function runDeleteWarning(page: Page, sandbox: ApiClient, entry: 'Delete All' | 'Delete Unlocked') {
        const pool = chainPool();
        const unitId = recordedBy(STEPS.firstAllocation, firstUnitId);
        await requireUnitState(sandbox, pool, firstUnitInFirstStage);
        const detail = new PoolDetailPage(page);
        await detail.open(pool);

        await detail.confirmDeleteMenuEntry(entry);

        await expect(page.getByText('Cleanup request for pool')).toBeVisible();
        await openNotificationMenu(page);
        await expect(notificationMenu(page)).toContainText(`Sandbox ${unitId} could not be deleted yet`);
        expect((await listUnits(sandbox, pool))[0]?.cleanup_request).toBeNull();
    }

    test(STEPS.emptyPool, async ({ page }) => {
        await new PoolDetailPage(page).open(chainPool());

        await expect(cancelControl(page)).toBeDisabled();
    });

    test(STEPS.firstAllocation, async ({ apiAs }) => {
        const sandbox = apiAs('sandboxOrganizer').sandbox;
        const pool = chainPool();
        ramBaseline = await readRamInUse(sandbox);
        const [unitId] = await allocateUnits(sandbox, pool, 1);
        firstUnitId = unitId;

        const units = await waitForUnits(
            sandbox,
            pool,
            (current) => current.some((unit) => unit.id === unitId && isInFirstStage(unit)),
            BUILD_START_TIMEOUT_MILLISECONDS,
        );
        expect(units.map((unit) => unit.id)).toEqual([unitId]);
    });

    test(STEPS.deleteAllWarning, async ({ page, apiAs }) => {
        await runDeleteWarning(page, apiAs('sandboxOrganizer').sandbox, 'Delete All');
    });

    test(STEPS.deleteUnlockedWarning, async ({ page, apiAs }) => {
        await runDeleteWarning(page, apiAs('sandboxOrganizer').sandbox, 'Delete Unlocked');
    });

    test(STEPS.queuedAllocation, async ({ apiAs }) => {
        const sandbox = apiAs('sandboxOrganizer').sandbox;
        const pool = chainPool();
        const unitId = recordedBy(STEPS.firstAllocation, firstUnitId);
        const units = await waitForUnits(sandbox, pool, (current) =>
            current.some((unit) => unit.id === unitId && hasLeftFirstStage(unit)),
        );
        const first = firstUnit(units, (unit) => unit.id === unitId);
        expect(first.allocation_request.stages, `A failed: ${describeUnitStages([first])}`).not.toContain('FAILED');

        queuedUnitIds = await allocateUnits(sandbox, pool, CHAIN_POOL_SIZE - 1);

        await waitForUnits(sandbox, pool, (units) => units.length === CHAIN_POOL_SIZE);
    });

    test(STEPS.controls, async ({ page, apiAs }) => {
        const pool = chainPool();
        await requireUnitState(apiAs('sandboxOrganizer').sandbox, pool, someQueuedUnitUnfinished);
        await new PoolDetailPage(page).open(pool);

        await expect(cancelControl(page)).toBeEnabled();
        for (const control of REMOVED_CONTROLS) {
            await expect(page.getByRole('button', { name: control })).toHaveCount(0);
        }
    });

    test(STEPS.confirmation, async ({ page, apiAs }) => {
        const pool = chainPool();
        await requireUnitState(apiAs('sandboxOrganizer').sandbox, pool, someQueuedUnitUnfinished);

        await openCancelConfirmation(page, pool);

        const dialog = confirmDialog(page);
        await expect(dialog).toContainText(new RegExp(`Cancel all allocations of pool ${pool}\\?`, 'i'));
        await expect(dialog).toContainText(/This page shows \d queued and \d running\./);
        const [, queued, running] = (await dialog.innerText()).match(/This page shows (\d) queued and (\d) running\./) ?? [];
        const shown = Number(queued) + Number(running);
        expect(shown, 'unfinished allocations the confirmation counts').toBeGreaterThanOrEqual(1);
        expect(shown, 'unfinished allocations the confirmation counts').toBeLessThanOrEqual(CHAIN_POOL_SIZE);
        await expect(dialog).toContainText(`Every queued allocation of pool ${pool} is removed`);
        await expect(dialog).toContainText('Ready sandboxes stay.');
        await expect(dialog.getByRole('button')).toHaveText(['Keep allocations', 'Cancel allocations']);
    });

    test(STEPS.keepAllocations, async ({ page, apiAs }) => {
        const sandbox = apiAs('sandboxOrganizer').sandbox;
        const pool = chainPool();
        const before = ascending(
            (await requireUnitState(sandbox, pool, someQueuedUnitUnfinished)).map((unit) => unit.id),
        );
        await openCancelConfirmation(page, pool);
        const cancelRequestsSent = countCancelRequests(page);

        await confirmDialog(page).getByRole('button', { name: 'Keep allocations' }).click();

        await expect(confirmDialog(page)).toBeHidden();
        await page.waitForTimeout(CANCEL_REQUEST_SETTLE_MILLISECONDS);
        expect(cancelRequestsSent()).toBe(0);
        await expect(cancellationToast(page)).toBeHidden();
        const after = await listUnits(sandbox, pool);
        expect(ascending(after.map((unit) => unit.id))).toEqual(before);
        expect(after.some((unit) => unit.cleanup_request !== null)).toBe(false);
    });

    test(STEPS.firstReady, async ({ apiAs }) => {
        const sandbox = apiAs('sandboxOrganizer').sandbox;
        const unitId = recordedBy(STEPS.firstAllocation, firstUnitId);

        const units = await waitForUnits(sandbox, chainPool(), (current) => {
            const first = current.find((unit) => unit.id === unitId);
            return first === undefined || !hasUnfinishedAllocation(first);
        });

        const first = firstUnit(units, (unit) => unit.id === unitId);
        expect(isReady(first), `A is ready: ${describeUnitStages([first])}`).toBe(true);
    });

    test(STEPS.cancelAll, async ({ page, apiAs }) => {
        const sandbox = apiAs('sandboxOrganizer').sandbox;
        const pool = chainPool();
        const readyId = recordedBy(STEPS.firstAllocation, firstUnitId);
        await requireUnitState(sandbox, pool, someQueuedUnitUnfinished);
        await openCancelConfirmation(page, pool);
        await expect(confirmDialog(page)).toContainText('Ready sandboxes stay.');
        const cancelAnswer = page.waitForResponse(
            (response) => response.request().method() === 'POST' && /\/pools\/\d+\/cancel-allocations/.test(response.url()),
        );

        await confirmDialog(page).getByRole('button', { name: 'Cancel allocations' }).click();

        const answer = await cancelAnswer;
        expect(answer.status()).toBeLessThan(300);
        const cancellations = ((await answer.json()) as { units: UnitCancellation[] }).units;
        expect(cancellations.length).toBeGreaterThan(0);
        expect(cancellations.filter((cancellation) => cancellation.action === 'failed')).toHaveLength(0);
        await expect(cancellationToast(page)).toBeVisible();
        await waitForUnits(sandbox, pool, (units) => !units.some(hasUnfinishedAllocation));
        const [remaining] = await waitForUnits(sandbox, pool, (units) => units.length === 1);
        expect(remaining?.id).toBe(readyId);
        expect(remaining !== undefined && isReady(remaining)).toBe(true);

        await cancelControl(page).click();
        await confirmDialog(page).getByRole('button', { name: 'Cancel allocations' }).click();
        await expect(page.getByText('No allocation to cancel')).toBeVisible();
        const afterSecondCancel = await listUnits(sandbox, pool);
        expect(afterSecondCancel).toHaveLength(1);
        expect(afterSecondCancel.every(isReady)).toBe(true);
    });

    test(STEPS.cleanupOfReady, async ({ page, apiAs }) => {
        const pool = chainPool();
        const readyId = recordedBy(STEPS.firstAllocation, firstUnitId);
        await requireUnitState(apiAs('sandboxOrganizer').sandbox, pool, {
            name: 'A alone and ready',
            holds: (units) => units.length === 1 && units[0]?.id === readyId && units.every(isReady),
        });
        const detail = new PoolDetailPage(page);
        await detail.open(pool);

        await detail.confirmDeleteMenuEntry('Delete All');
        await expect(page.getByText('Cleanup request for pool')).toBeVisible();

        await expect(detail.deleteMenuButton).toBeDisabled();
        await expect(cancelControl(page)).toBeEnabled();
    });

    test(STEPS.overviewDelete, async ({ page, apiAs }) => {
        const pool = chainPool();
        await waitForPoolToDrain(apiAs('sandboxOrganizer').sandbox, pool);
        poolEmptied = true;
        const poolsUrl = `${environment.apiRoots.sandbox}/pools`;
        let deleteStarted = false;
        let releaseListRefresh: () => void = () => undefined;
        const listRefreshHeld = new Promise<void>((resolve) => {
            releaseListRefresh = resolve;
        });
        await page.route(
            (url) => `${url.origin}${url.pathname}` === `${poolsUrl}/${pool}`,
            async (route) => {
                deleteStarted ||= route.request().method() === 'DELETE';
                await route.continue();
            },
        );
        await page.route(
            (url) => `${url.origin}${url.pathname}` === poolsUrl,
            async (route) => {
                if (deleteStarted && route.request().method() === 'GET') {
                    await listRefreshHeld;
                }
                await route.continue();
            },
        );
        const overview = new PoolOverviewPage(page);
        await overview.open();
        const poolRow = await overview.showPool(pool);
        const deleteAction = overview.table.rowAction(poolRow, 'delete');
        await expect(deleteAction).toBeEnabled();

        await deleteAction.click();
        await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();

        await expect(page.getByText(`Pool ${pool} was deleted`)).toBeVisible();
        await expect(deleteAction).toBeDisabled();
        releaseListRefresh();
        await expect(poolRow).toHaveCount(0);
    });

    test(STEPS.ramReturns, async ({ page, apiAs }) => {
        const baseline = recordedBy(STEPS.firstAllocation, ramBaseline);
        recordedBy(STEPS.overviewDelete, poolEmptied);

        expect(await ramInUseOnceSettled(page, apiAs('sandboxOrganizer').sandbox)).toBe(baseline);
    });
});

test.describe('pool.pool-id Cancel all allocations as a training organiser', () => {
    test.use({ account: 'trainingOrganizer', poolSize: 1 });

    test('a training organiser holding the sandbox organiser role sees Cancel all allocations and can cancel', async ({
        page,
        apiAs,
        poolId,
    }) => {
        const sandbox = apiAs('trainingOrganizer').sandbox;
        await allocateUnits(sandbox, poolId, 1);

        await openCancelConfirmation(page, poolId);
        await confirmDialog(page).getByRole('button', { name: 'Keep allocations' }).click();
        await cancelControl(page).click();
        await confirmDialog(page).getByRole('button', { name: 'Cancel allocations' }).click();

        await expect(cancellationToast(page)).toBeVisible();
        await waitForUnits(sandbox, poolId, (units) => !units.some(hasUnfinishedAllocation));
    });
});
