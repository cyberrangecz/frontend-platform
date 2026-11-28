import { test } from '../support/fixtures';
import { POOL_LINKS, ROLES_WITHOUT_POOL_ACCESS } from '../support/pages/pool/pool-access';
import { locateChainSandbox } from '../support/pages/pool/review-sandbox';
import { expectEachRedirectedAway } from '../support/route-guard';
import { readChainRecord } from '../support/shared-fixture';

test.describe('pool sandbox instance pages are closed to accounts without pool access', () => {
    for (const role of ROLES_WITHOUT_POOL_ACCESS) {
        test(`sends the ${role} account away from the allocation request and the sandbox topology`, async ({
            openAs,
            apiAs,
            shared,
            browserKey,
        }) => {
            const own = await locateChainSandbox(apiAs('sandboxOrganizer').sandbox, shared, readChainRecord(browserKey));
            const page = await openAs(role);
            await expectEachRedirectedAway(
                page,
                role,
                [
                    `/pool/${own.poolId}/sandbox-instance/${own.allocationRequestId}`,
                    `/pool/${own.poolId}/sandbox-instance/${own.sandboxUuid}/topology`,
                ],
                { absentLinks: POOL_LINKS },
            );
        });
    }
});
