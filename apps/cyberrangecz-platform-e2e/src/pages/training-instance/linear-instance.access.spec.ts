import { test } from '../../support/pages/training-instance/training-instance-test';
import { expectEachRedirectedAway } from '../../support/route-guard';

const GUARDED_ROLES = ['trainingDesigner', 'trainee'] as const;

test.describe('linear-instance.access', () => {
    for (const role of GUARDED_ROLES) {
        test(`sends the ${role} account away from every training instance page`, async ({
            openAs,
            createInstance,
        }) => {
            test.setTimeout(240_000);
            const instance = await createInstance({ purpose: `access-${role}` });
            const instancePath = `/linear-instance/${instance.id}`;
            const page = await openAs(role);
            await expectEachRedirectedAway(page, role, [
                '/linear-instance',
                '/linear-instance/create',
                `${instancePath}/edit`,
                `${instancePath}/detail`,
                `${instancePath}/access-token`,
                `${instancePath}/cheating-detection`,
                `${instancePath}/cheating-detection/create`,
            ]);
        });
    }
});
