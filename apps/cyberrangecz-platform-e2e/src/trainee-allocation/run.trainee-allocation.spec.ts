import type { Page, Response } from '@playwright/test';
import { awaitRamHeadroom } from '../support/cloud-usage';
import { environment } from '../support/environment';
import { attemptLedgerOf, entityName, expect, test } from '../support/fixtures';
import { allocateUnits, firstUnit, isReady, requireUnitState, waitForUnits } from '../support/pages/pool/allocation-units';
import { createPool, removePool } from '../support/pages/pool/pool-data';
import { PoolDetailPage } from '../support/pages/pool/pool-detail-page';
import { RunOverviewPage } from '../support/pages/run/run-overview-page';
import { TraineeRunPage } from '../support/pages/run/trainee-run-page';
import { importDefinitionBody } from '../support/pages/training-definition/training-definition-data';
import { createTrainingInstance } from '../support/pages/training-instance/instance-data';
import { SHARED_TRAINING_LEVELS, trainingImportWithoutAttachments } from '../support/scenario/shared-training-loader';
import { DAY_MILLISECONDS, fromNow } from '../support/time';
import { ConfirmationDialog, errorDialog, notificationMenu, openNotificationMenu } from '../support/ui';

const NOTICES = {
    preparing: { title: 'Sandbox Not Ready', message: 'Your sandbox is not ready yet.' },
    blocked: { title: 'Sandbox Limit Reached', message: 'You can have only one sandbox at a time.' },
    replaced: {
        title: 'New Sandbox Being Prepared',
        message: 'The previous sandbox of this training run is gone, and a new one is being prepared.',
    },
};
/** How far in the past a started instance starts, within what the training service accepts despite clock skew. */
const STARTED_OFFSET_MILLISECONDS = -15_000;
/** Lifetime of the instance that has to have ended by the last test. */
const ENDING_INSTANCE_MILLISECONDS = 60_000;
/** How long after the end of an instance its token is still accepted, so that a refusal names the end. */
const JUST_ENDED_OFFSET_MILLISECONDS = 3_000;
/** How long an instance has to be over before entering it is refused. */
const ENDED_GRACE_MILLISECONDS = 2.5 * 60_000;
const SANDBOX_REMOVAL_MILLISECONDS = 120_000;

type InstanceKind = 'selfAllocated' | 'other' | 'managed' | 'ending';

interface ScenarioInstance {
    title: string;
    accessToken: string;
    poolId: number;
    endTime: Date;
}

const instances = {} as Record<InstanceKind, ScenarioInstance>;

test.use({ account: 'trainee' });
test.describe.configure({ mode: 'serial', timeout: environment.sandboxBuildTimeoutMilliseconds + 5 * 60_000 });

/**
 * Prepares a released definition of a single info level, and one pool and instance for each kind:
 * two started instances that are not managed, the self-allocated one with room for an organiser's
 * sandbox beside the trainee's, a started managed one whose pool gets a sandbox from the
 * organiser, and one that ends a minute after it starts.
 */
test.beforeAll(async ({ apiAs, shared, browserKey }, testInfo) => {
    const ledger = attemptLedgerOf(testInfo);
    const designer = apiAs('trainingDesigner');
    const definition = await importDefinitionBody(designer, {
        ...trainingImportWithoutAttachments(entityName('allocation-training', browserKey, shared, testInfo)),
        levels: [SHARED_TRAINING_LEVELS.info],
    });
    await designer.training.put(`/training-definitions/${definition.id}/states/RELEASED`);

    const sandbox = apiAs('sandboxOrganizer').sandbox;
    const lifetimes: Record<InstanceKind, { managed: boolean; durationMilliseconds: number; poolSize: number }> = {
        selfAllocated: { managed: false, durationMilliseconds: DAY_MILLISECONDS, poolSize: 2 },
        other: { managed: false, durationMilliseconds: DAY_MILLISECONDS, poolSize: 1 },
        managed: { managed: true, durationMilliseconds: DAY_MILLISECONDS, poolSize: 1 },
        ending: { managed: false, durationMilliseconds: ENDING_INSTANCE_MILLISECONDS, poolSize: 1 },
    };
    for (const [kind, { managed, durationMilliseconds, poolSize }] of Object.entries(lifetimes) as [
        InstanceKind,
        (typeof lifetimes)[InstanceKind],
    ][]) {
        const title = entityName(`allocation-${kind}`, browserKey, shared, testInfo);
        const pool = await createPool(sandbox, shared, { maxSize: poolSize, comment: title });
        ledger.recordPool(pool.id);
        const startTime = fromNow(STARTED_OFFSET_MILLISECONDS);
        const endTime = new Date(startTime.getTime() + durationMilliseconds);
        const created = await createTrainingInstance(apiAs('trainingOrganizer').training, {
            title,
            startTime,
            endTime,
            accessTokenPrefix: `e2e-run-${kind}-${shared.runStamp}`,
            trainingDefinitionId: definition.id,
            poolId: pool.id,
            managed,
        });
        instances[kind] = { title, accessToken: created.access_token, poolId: pool.id, endTime };
    }
    await allocateUnits(sandbox, instances.managed.poolId, 1);
});

/** Removes every pool of the scenario with its sandboxes, including one the trainee's token started building, and waits until none is left. */
test.afterAll(async ({ apiAs }, testInfo) => {
    testInfo.setTimeout(environment.sandboxBuildTimeoutMilliseconds + 2 * 60_000);
    const sandbox = apiAs('sandboxOrganizer').sandbox;
    await Promise.all(Object.values(instances).map((instance) => removePool(sandbox, instance.poolId)));
});

/** Resolves with the next answer of the training service to an access token. */
function nextAccessResponse(page: Page): Promise<Response> {
    return page.waitForResponse(
        (response) => response.url().includes('/training-runs?accessToken=') && response.request().method() === 'POST',
    );
}

/** Opens the run overview and submits an access token once. */
async function submitToken(page: Page, token: string): Promise<RunOverviewPage> {
    const overview = new RunOverviewPage(page);
    await overview.open();
    await overview.fillTokenText(token);
    await overview.accessButton.click();
    return overview;
}

/**
 * Expects the sandbox wait notice dialog with the title and the start of the message, then closes
 * it with the Close button and expects the access token form to take the keyboard focus.
 */
async function dismissWaitNotice(page: Page, notice: { title: string; message: string }, closing = 'Close'): Promise<void> {
    const dialog = new ConfirmationDialog(page);
    await expect(dialog.title).toHaveText(notice.title);
    await expect(dialog.message).toHaveText(new RegExp(`^${notice.message}`));
    await dialog.root.getByRole('button', { name: closing, exact: true }).click();
    await expect(dialog.root).toBeHidden();
    await expect(new RunOverviewPage(page).prefixInput).toBeFocused();
}

async function openOverview(page: Page): Promise<RunOverviewPage> {
    const overview = new RunOverviewPage(page);
    await overview.open();
    return overview;
}

test.describe('run trainee sandbox allocation, trainee side', () => {
    let activeSandboxCount: () => Promise<number>;

    test.beforeEach(({ apiAs }) => {
        activeSandboxCount = async () =>
            (await apiAs('trainee').training.get<unknown[]>('/training-runs/user-active-sandboxes')).length;
    });

    test('the user-active-sandboxes endpoint answers an empty list for a trainee without a sandbox', async ({ apiAs }) => {
        const answer = await apiAs('trainee').training.answer('GET', '/training-runs/user-active-sandboxes');

        expect(answer.status).toBe(200);
        expect(answer.body).toEqual([]);
    });

    test('the overview starts without sandboxes', async ({ page }) => {
        const overview = await openOverview(page);

        await expect(overview.ownSandboxes).toBeHidden();
        expect(await activeSandboxCount()).toBe(0);
    });

    test('an instance that has just ended refuses a new run with one error dialog naming the end and allocates nothing', async ({
        page,
    }) => {
        await page.waitForTimeout(Math.max(0, instances.ending.endTime.getTime() + JUST_ENDED_OFFSET_MILLISECONDS - Date.now()));

        const answered = nextAccessResponse(page);
        await submitToken(page, instances.ending.accessToken);
        const answer = await answered;

        expect(answer.status()).toBe(409);
        expect(await answer.text()).toContain('can no longer be started or resumed');
        await expect(errorDialog(page)).toHaveCount(1);
        await expect(errorDialog(page)).toContainText('Accessing training run');
        await expect(errorDialog(page)).toContainText('can no longer be started or resumed');
        expect(await activeSandboxCount()).toBe(0);
    });

    test('entering a token of a not managed instance redirects to the preparing wait and builds one sandbox', async ({
        page,
        apiAs,
    }) => {
        await awaitRamHeadroom(apiAs('sandboxOrganizer').sandbox);
        const answered = nextAccessResponse(page);
        const overview = await submitToken(page, instances.selfAllocated.accessToken);
        expect((await answered).status()).toBe(200);

        await expect(page).toHaveURL(/\/run\?sandbox=preparing$/);
        await dismissWaitNotice(page, NOTICES.preparing);
        await expect(overview.ownSandboxes).toBeVisible();
        await expect(overview.ownSandboxOf(instances.selfAllocated.title)).toContainText(
            /Waiting to be built|Being built, stage \d of \d/,
        );
        expect(await activeSandboxCount()).toBe(1);
    });

    test('the sandbox list advances through the build stages without interaction', async ({ page }) => {
        const overview = await openOverview(page);

        await expect(overview.ownSandboxOf(instances.selfAllocated.title)).toContainText(
            /Being built, stage [23] of 3|Ready/,
            { timeout: environment.sandboxBuildTimeoutMilliseconds },
        );
    });

    test('resuming while the sandbox builds allocates nothing', async ({ page }) => {
        const overview = await openOverview(page);

        await overview.resumeAction(await overview.exactRowOf(instances.selfAllocated.title)).click();

        await expect(page).toHaveURL(/\/run\?sandbox=preparing$|\/run\/linear\/.+\/resume$/);
        expect(await activeSandboxCount()).toBe(1);
    });

    test('entering the token again once the sandbox is ready starts the run at the first level', async ({ page }) => {
        const overview = await openOverview(page);
        await expect(overview.ownSandboxOf(instances.selfAllocated.title)).toContainText('Ready', {
            timeout: environment.sandboxBuildTimeoutMilliseconds,
        });

        const answered = nextAccessResponse(page);
        await submitToken(page, instances.selfAllocated.accessToken);
        const body = (await (await answered).json()) as { start_time: string | null; abstract_level_dto: { order: number } };

        expect(body.start_time).not.toBeNull();
        expect(body.abstract_level_dto.order).toBe(0);
        await expect(page).toHaveURL(/\/run\/linear\/.+\/access$/);
    });

    test('a second not managed instance is blocked while the sandbox is active', async ({ page }) => {
        const answered = nextAccessResponse(page);
        const overview = await submitToken(page, instances.other.accessToken);
        expect((await answered).status()).toBe(200);

        await expect(page).toHaveURL(/\/run\?sandbox=blocked&blockedBy=.+&blockedState=ready$/);
        await dismissWaitNotice(
            page,
            { ...NOTICES.blocked, message: `${NOTICES.blocked.message} Finish your training run in "${instances.selfAllocated.title}"` },
            'Enter access token',
        );
        await expect(await overview.exactRowOf(instances.other.title)).toHaveCount(0);
        expect(await activeSandboxCount()).toBe(1);
    });

    test("Delete Unlocked on the pool detail removes an organiser's sandbox and skips the trainee's ready sandbox without naming it", async ({
        openAs,
        apiAs,
    }) => {
        test.setTimeout(2 * environment.sandboxBuildTimeoutMilliseconds);
        const sandbox = apiAs('sandboxOrganizer').sandbox;
        const poolId = instances.selfAllocated.poolId;
        const traineeUnit = firstUnit(
            await requireUnitState(sandbox, poolId, {
                name: "only the trainee's ready sandbox",
                holds: (units) => units.length === 1 && units.every(isReady),
            }),
        );
        await allocateUnits(sandbox, poolId, 1);
        await waitForUnits(sandbox, poolId, (units) => units.length === 2 && units.every(isReady));
        const page = await openAs('sandboxOrganizer');
        const detail = new PoolDetailPage(page);
        await detail.open(poolId);

        await detail.confirmDeleteMenuEntry('Delete Unlocked');

        await expect(page.getByText('Cleanup request for pool')).toBeVisible();
        await openNotificationMenu(page);
        await expect(notificationMenu(page)).not.toContainText(`Sandbox ${traineeUnit.id}`);
        const [remaining] = await waitForUnits(sandbox, poolId, (units) => units.length === 1);
        expect(remaining?.id).toBe(traineeUnit.id);
        expect(remaining?.cleanup_request).toBeNull();
    });

    test('removing the sandbox asks for confirmation and leaves no sandbox behind', async ({ page }) => {
        const overview = await openOverview(page);
        const entry = overview.ownSandboxOf(instances.selfAllocated.title);
        const dialog = new ConfirmationDialog(page);

        await overview.removeSandboxButton(entry).click();
        await dialog.root.getByRole('button', { name: 'Cancel' }).click();
        await expect(dialog.root).toBeHidden();
        expect(await activeSandboxCount()).toBe(1);

        await overview.removeSandboxButton(entry).click();
        await expect(dialog.root).toContainText(`Do you want to remove your sandbox of "${instances.selfAllocated.title}"?`);
        await dialog.root.getByRole('button', { name: 'Remove', exact: true }).click();
        await expect(page.getByText('Sandbox removal requested')).toBeVisible();
        await expect(entry).toContainText(/Being removed/, { timeout: 30_000 });
        await expect(overview.removeSandboxButton(entry)).toHaveCount(0);
        await expect(overview.ownSandboxes).toBeHidden({ timeout: environment.sandboxBuildTimeoutMilliseconds });
        expect(await activeSandboxCount()).toBe(0);
    });

    test('resuming a run whose sandbox was removed allocates a replacement and says the old sandbox is gone', async ({
        page,
        apiAs,
    }) => {
        await awaitRamHeadroom(apiAs('sandboxOrganizer').sandbox);
        const overview = await openOverview(page);

        await overview.resumeAction(await overview.exactRowOf(instances.selfAllocated.title)).click();

        await expect(page).toHaveURL(/\/run\?sandbox=replaced$/);
        await dismissWaitNotice(page, NOTICES.replaced);
        expect(await activeSandboxCount()).toBe(1);
    });

    test('entering the token again allocates one new sandbox, even when submitted twice in a row, and going back keeps it single', async ({
        page,
        apiAs,
    }) => {
        await awaitRamHeadroom(apiAs('sandboxOrganizer').sandbox);
        const overview = await openOverview(page);
        await overview.fillTokenText(instances.selfAllocated.accessToken);
        await overview.accessButton.dblclick();

        await expect(page).toHaveURL(/\/run\?sandbox=preparing$/);
        await expect(overview.ownSandboxOf(instances.selfAllocated.title)).toContainText(/Waiting to be built|Being built/);
        expect(await activeSandboxCount()).toBe(1);

        await page.goBack();
        await expect(overview.ownSandboxOf(instances.selfAllocated.title)).toContainText(
            /Waiting to be built|Being built|Ready/,
        );
        expect(await activeSandboxCount()).toBe(1);
    });

    test('finishing the run removes its sandbox so another instance can be entered', async ({ page, apiAs }) => {
        const overview = await openOverview(page);
        await expect(overview.ownSandboxOf(instances.selfAllocated.title)).toContainText('Ready', {
            timeout: environment.sandboxBuildTimeoutMilliseconds,
        });
        await submitToken(page, instances.selfAllocated.accessToken);
        await expect(page).toHaveURL(/\/run\/linear\/.+\/access$/);

        const run = new TraineeRunPage(page);
        await expect(run.levelTitle).toHaveText(SHARED_TRAINING_LEVELS.info.title);
        await run.button('Finish').click();
        await expect(page).toHaveURL(/\/results$/);

        const afterRun = await openOverview(page);
        await expect(afterRun.ownSandboxes).toBeHidden({ timeout: SANDBOX_REMOVAL_MILLISECONDS });
        expect(await activeSandboxCount()).toBe(0);

        await awaitRamHeadroom(apiAs('sandboxOrganizer').sandbox);
        const answered = nextAccessResponse(page);
        await submitToken(page, instances.other.accessToken);
        expect((await answered).status()).toBe(200);
        await expect(page).toHaveURL(/\/run\?sandbox=preparing$/);
    });

    test('entering the token of a finished run opens its results and allocates nothing', async ({ page }) => {
        const before = await activeSandboxCount();

        const answered = nextAccessResponse(page);
        await submitToken(page, instances.selfAllocated.accessToken);
        const body = (await (await answered).json()) as { run_completed?: boolean; training_run_id?: number; abstract_level_dto?: unknown };

        expect(body.run_completed).toBe(true);
        expect(body.abstract_level_dto).toBeUndefined();
        await expect(page).toHaveURL(new RegExp(`/run/linear/${body.training_run_id}/results$`));
        await expect(errorDialog(page)).toHaveCount(0);
        expect(await activeSandboxCount()).toBe(before);
    });

    test('a managed instance is entered at a level immediately, without self-allocation', async ({ page, apiAs }) => {
        await waitForUnits(
            apiAs('sandboxOrganizer').sandbox,
            instances.managed.poolId,
            (units) => units.length === 1 && units.every(isReady),
        );

        const answered = nextAccessResponse(page);
        await submitToken(page, instances.managed.accessToken);
        const body = (await (await answered).json()) as {
            managed: boolean;
            sandbox_instance_ref_id: string | null;
            active_sandboxes: unknown[] | null;
        };

        expect(body.managed).toBe(true);
        expect(body.sandbox_instance_ref_id).not.toBeNull();
        expect(body.active_sandboxes).toBeNull();
        await expect(page).toHaveURL(/\/run\/linear\/.+\/access$/);
    });

    test('an instance that has ended answers 404 and allocates nothing', async ({ page }) => {
        await page.waitForTimeout(Math.max(0, instances.ending.endTime.getTime() + ENDED_GRACE_MILLISECONDS - Date.now()));
        const before = await activeSandboxCount();

        const answered = nextAccessResponse(page);
        await submitToken(page, instances.ending.accessToken);
        expect((await answered).status()).toBe(404);

        expect(await activeSandboxCount()).toBe(before);
    });
});
