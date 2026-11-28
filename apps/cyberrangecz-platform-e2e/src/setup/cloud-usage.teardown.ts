import { describeUsage, expectUsageReturnsTo, SETTLE_TIMEOUT_MILLISECONDS, type UnaccountedUsage } from '../support/cloud-usage';
import { test as teardown } from '../support/fixtures';
import { readState, statePaths } from '../support/state-files';

teardown('the cloud usage no sandbox accounts for returns to its level before the sandbox specs', async ({ apiAs }) => {
    teardown.setTimeout(SETTLE_TIMEOUT_MILLISECONDS + 2 * 60_000);
    const baseline = readState<UnaccountedUsage>(statePaths.cloudUsageBaseline, 'the cloud-usage-audit project');
    const current = await expectUsageReturnsTo(apiAs('sandboxOrganizer').sandbox, baseline);
    teardown.info().annotations.push({ type: 'cloud usage at the end', description: describeUsage(current) });
});
