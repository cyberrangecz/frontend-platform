import { environment } from '../../environment';
import { test as base } from '../../fixtures';
import { deletePool } from './allocation-units';
import { createPool } from './pool-data';

interface MaintenancePoolOptions {
    /** Sandboxes the pool holds at most. */
    poolSize: number;
}

interface MaintenancePoolFixtures {
    /** A pool of its own on the shared sandbox definition, created by the test's account and removed after the test. */
    poolId: number;
}

/**
 * The suite's `test` extended with `poolId`: every test owns a pool of `poolSize` sandboxes, so no
 * pool is shared between tests. The pool is recorded in the attempt ledger, and after the test it
 * is removed with every sandbox it holds, waiting until the cleanups end; the test's timeout
 * covers a build and that removal.
 */
export const test = base.extend<MaintenancePoolOptions & MaintenancePoolFixtures>({
    poolSize: [1, { option: true }],

    poolId: async ({ account, apiAs, shared, poolSize, uniqueName, attemptLedger }, use, testInfo) => {
        if (account === 'anonymous') {
            throw new Error('A maintenance pool is created by the signed-in account of the test');
        }
        testInfo.setTimeout(2 * environment.sandboxBuildTimeoutMilliseconds);
        const sandbox = apiAs(account).sandbox;
        const pool = await createPool(sandbox, shared, { maxSize: poolSize, comment: uniqueName('maintenance-pool') });
        attemptLedger.recordPool(pool.id);
        await use(pool.id);
        await deletePool(sandbox, pool.id);
    },
});

export { expect } from '../../fixtures';
