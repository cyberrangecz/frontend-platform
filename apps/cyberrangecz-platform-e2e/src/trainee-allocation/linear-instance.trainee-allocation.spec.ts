import type { Page } from '@playwright/test';
import { entityName, expect, test } from '../support/fixtures';
import { createPool, removePool } from '../support/pages/pool/pool-data';
import { createTrainingInstance } from '../support/pages/training-instance/instance-data';
import { InstanceOverviewPage } from '../support/pages/training-instance/instance-overview.page';
import { DAY_MILLISECONDS, fromNow } from '../support/time';
import { hoverTooltipTrigger, visibleTooltip, wholeText } from '../support/ui';

const NO_FREE_SANDBOX_TOOLTIP = 'Cannot copy access token because there is no free sandbox.';
/** How far in the past a started instance starts, within what the training service accepts despite clock skew. */
const STARTED_OFFSET_MILLISECONDS = -15_000;

/** Title of the started instance that is not managed and has a pool with no sandbox. */
let notManagedTitle = '';
let notManagedPoolId: number | undefined;

test.use({ account: 'trainingOrganizer' });

test.beforeAll(async ({ apiAs, shared, browserKey }, testInfo) => {
    const startTime = fromNow(STARTED_OFFSET_MILLISECONDS);
    const title = entityName('allocation-notManaged', browserKey, shared, testInfo);
    const pool = await createPool(apiAs('sandboxOrganizer').sandbox, shared, { maxSize: 1, comment: title });
    await createTrainingInstance(apiAs('trainingOrganizer').training, {
        title,
        startTime,
        endTime: new Date(startTime.getTime() + DAY_MILLISECONDS),
        accessTokenPrefix: `e2e-notManaged-${shared.runStamp}`,
        trainingDefinitionId: shared.trainingDefinition.id,
        poolId: pool.id,
        managed: false,
    });
    notManagedTitle = title;
    notManagedPoolId = pool.id;
});

test.afterAll(async ({ apiAs }) => {
    if (notManagedPoolId !== undefined) {
        await removePool(apiAs('sandboxOrganizer').sandbox, notManagedPoolId);
    }
});

/** Opens the instance overview filtered to the title and returns the row of exactly that title. */
async function openInstanceRow(page: Page, title: string) {
    const overview = new InstanceOverviewPage(page);
    await overview.open();
    await overview.showOnly(title);
    const row = await overview.table.rowByColumnValue('Title', wholeText(title));
    await expect(row).toBeVisible();
    return { overview, row };
}

test.describe('linear-instance trainee sandbox allocation, organiser side', () => {
    test('the runtime configuration switches trainee sandbox allocation on', async ({ page }) => {
        const response = await page.request.get('/assets/config.json');
        const configuration = (await response.json()) as { enableTraineeSandboxAllocation?: boolean };
        expect(configuration.enableTraineeSandboxAllocation).toBe(true);
    });

    test('the access token of a not managed instance is copyable and shows no no-free-sandbox tooltip', async ({ page, context }) => {
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
        const { row } = await openInstanceRow(page, notManagedTitle);
        await expect(row).toContainText('0 (0 free)');

        const tokenButton = row.locator('.access-token-container button');
        await expect(tokenButton).toBeEnabled();
        await tokenButton.click();

        await expect(page.getByText('Access token has been copied')).toBeVisible();
        const copied = await page.evaluate(() => navigator.clipboard.readText());
        expect(copied).toBe((await tokenButton.innerText()).trim());

        await hoverTooltipTrigger(page, row.locator('.access-token-container'));
        await expect(visibleTooltip(page).filter({ hasText: NO_FREE_SANDBOX_TOOLTIP })).toHaveCount(0);
    });
});
