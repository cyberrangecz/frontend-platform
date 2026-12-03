import { test } from '../../support/fixtures';
import {
    ROLES_WITHOUT_ACCESS,
    SANDBOX_DEFINITION_LINKS,
} from '../../support/pages/sandbox-definition/roles-without-access';
import { SandboxDefinitionCreatePage } from '../../support/pages/sandbox-definition/sandbox-definition-create.page';
import { SandboxDefinitionOverviewPage } from '../../support/pages/sandbox-definition/sandbox-definition-overview.page';
import { SandboxDefinitionTopologyPage } from '../../support/pages/sandbox-definition/sandbox-definition-topology.page';
import { expectEachRedirectedAway } from '../../support/route-guard';

test.describe('sandbox definition pages for accounts without the sandbox designer role', () => {
    for (const role of ROLES_WITHOUT_ACCESS) {
        test(`sends the ${role} account away from every sandbox definition page`, async ({
            openAs,
            shared,
        }) => {
            const page = await openAs(role);

            await expectEachRedirectedAway(
                page,
                role,
                [
                    SandboxDefinitionOverviewPage.PATH,
                    SandboxDefinitionCreatePage.PATH,
                    SandboxDefinitionTopologyPage.pathOf(
                        shared.sandboxDefinition.id,
                    ),
                ],
                { absentLinks: SANDBOX_DEFINITION_LINKS },
            );
        });
    }
});
