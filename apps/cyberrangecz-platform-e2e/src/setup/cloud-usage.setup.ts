import { describeUsage, readUnaccountedUsage } from '../support/cloud-usage';
import { test as setup } from '../support/fixtures';
import { statePaths, writeState } from '../support/state-files';

setup('records the cloud usage no sandbox accounts for before the sandbox specs', async ({ apiAs }) => {
    const baseline = await readUnaccountedUsage(apiAs('sandboxOrganizer').sandbox);
    writeState(statePaths.cloudUsageBaseline, baseline);
    setup.info().annotations.push({ type: 'cloud usage at the start', description: describeUsage(baseline) });
});
