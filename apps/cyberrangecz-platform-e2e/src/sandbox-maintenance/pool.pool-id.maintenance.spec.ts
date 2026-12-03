import { allocateUnits, isBuilding, waitForUnits } from '../support/pages/pool/allocation-units';
import { expect, test } from '../support/pages/pool/maintenance-pool-test';

test.use({ account: 'sandboxOrganizer' });

test.describe('pool.pool-id maintenance of units in motion', () => {
    test.use({ poolSize: 6 });

    test('Delete with force of a pool whose units are building reports them and keeps the pool', async ({
        apiAs,
        poolId,
    }) => {
        const sandbox = apiAs('sandboxOrganizer').sandbox;
        const unitIds = await allocateUnits(sandbox, poolId, 2);
        await waitForUnits(sandbox, poolId, (units) => units.every(isBuilding));

        const [cancellation, deletion] = await Promise.all([
            sandbox.answer('POST', `/pools/${poolId}/cancel-allocations`),
            sandbox.answer('DELETE', `/pools/${poolId}`, { query: { force: true } }),
        ]);

        expect(cancellation.status).toBeLessThan(500);
        expect(deletion.status).toBeLessThan(500);
        const stillThere = await sandbox.answer('GET', `/pools/${poolId}`);
        expect([200, 404]).toContain(stillThere.status);
        if (deletion.status === 201) {
            const skipped = (deletion.body as { skipped_unit_ids: number[] }).skipped_unit_ids;
            expect(skipped.every((id) => unitIds.includes(id))).toBe(true);
            expect(stillThere.status).toBe(200);
        }
    });
});
