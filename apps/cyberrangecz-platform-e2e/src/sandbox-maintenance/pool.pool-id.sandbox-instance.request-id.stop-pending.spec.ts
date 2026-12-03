import { environment } from '../support/environment';
import {
    allocateUnits,
    firstUnit,
    isBuildingPastFirstStage,
    isInFirstStage,
    isReady,
    waitForPoolToDrain,
    waitForUnits,
} from '../support/pages/pool/allocation-units';
import { expect, test } from '../support/pages/pool/maintenance-pool-test';
import { PoolDetailPage } from '../support/pages/pool/pool-detail-page';

const BUILD_START_TIMEOUT_MILLISECONDS = 5 * 60_000;
const STAGE_END_TIMEOUT_MILLISECONDS = 15 * 60_000;
const STAGE_NAMES = ['networking-ansible', 'user-ansible', 'terraform'];
/** Fragment centring the second stage, the one carousel position that shows all stages at once. */
const MIDDLE_STAGE_FRAGMENT = 'stage-2';

test.use({ account: 'sandboxOrganizer', poolSize: 1 });

test.describe('pool.pool-id.sandbox-instance.request-id Stop pending', () => {
    test('the Cancel build row action of a building sandbox confirms, cancels its request, shows the toast and ends in a finished cancel or the Stop pending marker', async ({
        page,
        apiAs,
        poolId,
    }) => {
        test.setTimeout(environment.sandboxBuildTimeoutMilliseconds + 2 * 60_000);
        const sandbox = apiAs('sandboxOrganizer').sandbox;
        await allocateUnits(sandbox, poolId, 1);
        const firstStageUnits = await waitForUnits(sandbox, poolId, (current) => current.some(isInFirstStage), BUILD_START_TIMEOUT_MILLISECONDS);
        const building = firstUnit(firstStageUnits, isInFirstStage);
        const requestId = building.allocation_request.id;
        const detail = new PoolDetailPage(page);
        await detail.open(poolId);

        const cancelAction = detail.table.rowAction(detail.rowOf(building.id), 'cancel');
        await expect(cancelAction, 'Cancel build while the first stage runs').toBeDisabled();

        await waitForUnits(sandbox, poolId, (current) => current.some(isBuildingPastFirstStage), STAGE_END_TIMEOUT_MILLISECONDS);
        await expect(cancelAction, 'Cancel build once the table polled the finished first stage').toBeEnabled({
            timeout: STAGE_END_TIMEOUT_MILLISECONDS,
        });
        await cancelAction.click();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toContainText(`Allocation request ${requestId} is stopped.`);
        const cancelAnswer = page.waitForResponse(
            (response) =>
                response.request().method() === 'PATCH' &&
                new URL(response.url()).pathname.endsWith(`/allocation-requests/${requestId}/cancel`),
        );
        await dialog.getByRole('button', { name: 'Cancel build' }).click();

        const answer = await cancelAnswer;
        expect(answer.status()).toBe(200);
        const stopPending = ((await answer.json()) as { stop_pending: boolean }).stop_pending;
        expect(typeof stopPending).toBe('boolean');
        await expect(
            page.getByText(new RegExp(`Allocation request ${requestId}(: stop not confirmed yet| cancelled)`)),
        ).toBeVisible();

        await page.goto(`/pool/${poolId}/sandbox-instance/${requestId}`);
        const stages = page.locator('crczp-request-stage-state');
        if (stopPending) {
            const stage = stages.filter({ hasText: 'Stop pending' }).first();
            await expect(stage.getByRole('heading')).toBeVisible();
            await expect(stage.locator('p.stop-pending')).toHaveText(/^\s*Stop pending\s+since\s+\w{3} \d{1,2}, \d{4}/);
        } else {
            await expect(stages).toHaveCount(STAGE_NAMES.length);
            await expect(stages.getByRole('heading', { name: 'Failed' }).first()).toBeVisible();
            await expect(stages.getByRole('heading', { name: /^(In Queue|Running)$/ })).toHaveCount(0);
            await expect(page.getByText(/Stop pending since/)).toHaveCount(0);
        }

        await waitForPoolToDrain(sandbox, poolId);
    });

    test('every stage of a request with a pending stop shows the Stop pending line under its state', async ({
        page,
        apiAs,
        shared,
    }) => {
        test.setTimeout(environment.sandboxBuildTimeoutMilliseconds + 2 * 60_000);
        const sharedPoolUnits = await waitForUnits(apiAs('sandboxOrganizer').sandbox, shared.pool.id, (units) =>
            units.some(isReady),
        );
        const requestId = firstUnit(sharedPoolUnits, isReady).allocation_request.id;
        const stageRoute = new RegExp(`/allocation-requests/${requestId}/stages/(${STAGE_NAMES.join('|')})(\\?.*)?$`);
        await page.route(stageRoute, async (route) => {
            const response = await route.fetch();
            const stage = (await response.json()) as Record<string, unknown>;
            await route.fulfill({
                response,
                json: { ...stage, stop_pending: true, stop_requested_at: '2026-10-26T10:15:00Z' },
            });
        });

        await page.goto(`/pool/${shared.pool.id}/sandbox-instance/${requestId}#${MIDDLE_STAGE_FRAGMENT}`);

        const indicators = page.locator('crczp-request-stage-state');
        await expect(indicators).toHaveCount(STAGE_NAMES.length);
        for (const indicator of await indicators.all()) {
            await expect(indicator.locator('h2')).toBeVisible();
            await expect(indicator.locator('p.stop-pending')).toHaveText(/^\s*Stop pending\s+since\s+Oct 26, 2026/);
        }
        await page.unroute(stageRoute);
    });
});
