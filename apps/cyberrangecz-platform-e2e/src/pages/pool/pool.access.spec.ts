import { test } from '../../support/fixtures';
import { POOL_LINKS, ROLES_WITHOUT_POOL_ACCESS } from '../../support/pages/pool/pool-access';
import { expectEachRedirectedAway } from '../../support/route-guard';

const GUARDED_POOL_PATHS = ['/pool', '/pool/create', '/pool/1/edit', '/pool/1', '/sandbox-image'];
const PER_PATH_TIMEOUT_MILLISECONDS = 48_000;

test.describe('pool access', () => {
    for (const role of ROLES_WITHOUT_POOL_ACCESS) {
        test(`sends the ${role} account away from every pool and image path`, async ({ openAs }) => {
            test.setTimeout(PER_PATH_TIMEOUT_MILLISECONDS * GUARDED_POOL_PATHS.length);
            const page = await openAs(role);
            await expectEachRedirectedAway(page, role, GUARDED_POOL_PATHS, { absentLinks: POOL_LINKS });
        });
    }
});
