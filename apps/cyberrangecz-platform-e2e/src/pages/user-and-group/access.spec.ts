import type { ApiClient } from '../../support/api/api-client';
import { expect, test } from '../../support/fixtures';
import { ADMINISTRATION_LINKS, ROLES_WITHOUT_ADMINISTRATION } from '../../support/pages/user-and-group/administration-access';
import { readSystemGroups } from '../../support/pages/user-and-group/group-data';
import { expectEachRedirectedAway, expectEachSentToLogin } from '../../support/route-guard';

test.use({ account: 'userAdministrator' });

/** Every guarded path of the user and group pages, opened with the id of a platform group and of a user. */
async function guardedPaths(api: ApiClient, userId: number): Promise<string[]> {
    const [systemGroup] = await readSystemGroups(api);
    expect(systemGroup, 'a platform group to open').toBeDefined();
    const groupId = systemGroup?.id;
    return ['/user', `/user/${userId}`, '/group', '/group/create', `/group/${groupId}`, `/group/${groupId}/edit`];
}

test.describe('user-and-group access', () => {
    for (const role of ROLES_WITHOUT_ADMINISTRATION) {
        test(`sends the ${role} account away from every user and group path`, async ({ openAs, apiAs, shared }) => {
            test.setTimeout(240_000);
            const paths = await guardedPaths(apiAs('userAdministrator').userAndGroup, shared.userIds.userAdministrator);
            const page = await openAs(role);
            await expectEachRedirectedAway(page, role, paths, { absentLinks: ADMINISTRATION_LINKS });
        });
    }

    test('sends a signed-out visitor to the login page from every user and group path', async ({
        openAs,
        apiAs,
        shared,
    }) => {
        test.setTimeout(240_000);
        const paths = await guardedPaths(apiAs('userAdministrator').userAndGroup, shared.userIds.userAdministrator);
        await expectEachSentToLogin(await openAs('anonymous'), paths);
    });
});
