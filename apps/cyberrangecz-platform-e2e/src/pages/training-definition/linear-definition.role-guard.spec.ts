import { test } from '../../support/fixtures';
import { expectEachRedirectedAway } from '../../support/route-guard';

test.describe('linear-definition.role-guard', () => {
    for (const role of ['trainingOrganizer', 'trainee'] as const) {
        test(`sends the ${role} account away from every training definition page`, async ({
            openAs,
            shared,
        }) => {
            const definitionPath = `/linear-definition/${shared.trainingDefinition.id}`;
            await expectEachRedirectedAway(await openAs(role), role, [
                '/linear-definition',
                '/linear-definition/create',
                `${definitionPath}/detail`,
                `${definitionPath}/edit`,
                `${definitionPath}/preview`,
            ]);
        });
    }
});
