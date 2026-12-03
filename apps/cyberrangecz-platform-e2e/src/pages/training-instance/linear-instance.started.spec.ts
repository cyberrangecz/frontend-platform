import { waitForInstanceStart } from '../../support/pages/training-instance/instance-data';
import { InstanceFormPage } from '../../support/pages/training-instance/instance-form.page';
import { InstanceOverviewPage } from '../../support/pages/training-instance/instance-overview.page';
import { expect, test } from '../../support/pages/training-instance/training-instance-test';
import { control, expectUrlWhileLoading, pageTitle, waitForPageReady } from '../../support/ui';

test.use({ account: 'trainingOrganizer' });

test.describe('linear-instance.started', () => {
    test('checks the pages of an instance that has started', async ({ page, apiAs, createInstance }) => {
        test.setTimeout(240_000);
        const instance = await createInstance({ purpose: 'startedcheck', startsInMilliseconds: 10_000 });
        await waitForInstanceStart(instance);

        await test.step('enables analysis and score export once an instance has started', async () => {
            const overview = new InstanceOverviewPage(page);
            await overview.open();
            const row = await overview.showOnly(instance.title);
            await expect.soft(overview.table.rowAction(row, 'assessment'), 'analysis action').toBeEnabled();
            await expect.soft(overview.table.rowAction(row, 'format_list_numbered'), 'score export action').toBeEnabled();
        });

        await test.step('refuses to unassign or assign a pool once the instance has started', async () => {
            const training = apiAs('trainingOrganizer').training;
            const refusal = /pool of a training instance that has started cannot be changed/;
            const unassigned = await training.answer('PATCH', `/training-instances/${instance.id}/unassign-pool`);
            expect.soft(unassigned.status, 'unassign answer').toBe(409);
            expect.soft(JSON.stringify(unassigned.body), 'unassign refusal').toMatch(refusal);
            const assigned = await training.answer('PATCH', `/training-instances/${instance.id}/assign-pool`, {
                body: { pool_id: instance.poolId },
            });
            expect.soft(assigned.status, 'assign answer').toBe(409);
            expect.soft(JSON.stringify(assigned.body), 'assign refusal').toMatch(refusal);
        });

        await test.step('locks the start time, the prefix and the toggles once the instance has started', async () => {
            const form = new InstanceFormPage(page);
            await form.openEdit(instance.id);
            await expect.soft(form.startTimeInput, 'start time').toBeDisabled();
            await expect.soft(form.accessTokenPrefixInput, 'access token prefix').toBeDisabled();
            await expect.soft(form.showStepperBarToggle, 'stepper bar toggle').toBeDisabled();
            await expect.soft(form.backwardModeToggle, 'backward mode toggle').toBeDisabled();
            await expect.soft(form.managedToggle, 'managed toggle').toBeDisabled();
            await expect.soft(form.titleInput, 'title').toBeEnabled();
            await expect.soft(form.endTimeInput, 'end time').toBeEnabled();
        });

        await test.step('opens the cheating detection page', async () => {
            await page.goto(`/linear-instance/${instance.id}/detail`);
            await waitForPageReady(page);
            await expect.soft(control(page, 'Cheating Detection'), 'Cheating Detection control').toBeEnabled();
            await expect.soft(control(page, 'Show Results'), 'Show Results control').toBeEnabled();
            await expect.soft(control(page, 'Export Score'), 'Export Score control').toBeEnabled();
            await control(page, 'Cheating Detection').click();
            await expectUrlWhileLoading(page, new RegExp(`/linear-instance/${instance.id}/cheating-detection$`));
        });

        await test.step('is reached from the cheating detection control of the detail page of a started instance', async () => {
            await expect
                .soft(pageTitle(page), 'page title')
                .toHaveText(`Cheating Detections of ${instance.title}`);
        });
    });
});
