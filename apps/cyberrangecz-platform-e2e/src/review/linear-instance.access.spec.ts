import { detectionEventsUrl, detectionEventUrl, eventsOf } from '../support/pages/review/cheating-detection';
import { expect, test } from '../support/pages/review/cheating-detection-test';
import { expectEachRedirectedAway } from '../support/route-guard';

test.describe('linear-instance.access', () => {
    test('sends a trainee away from every review page of the shared instance', async ({
        openAs,
        apiAs,
        shared,
        ownDetection,
    }) => {
        test.setTimeout(240_000);
        const instanceId = shared.trainingInstance.id;
        const events = await eventsOf(apiAs('trainingOrganizer'), instanceId, ownDetection.id);
        const [firstEvent] = events;
        expect(firstEvent, 'detection event of the shared detection').toBeDefined();
        const page = await openAs('trainee');
        await expectEachRedirectedAway(page, 'trainee', [
            `/linear-instance/${instanceId}/detail`,
            `/linear-instance/${instanceId}/runs`,
            `/linear-instance/${instanceId}/analysis`,
            `/linear-instance/${instanceId}/cheating-detection`,
            detectionEventsUrl(instanceId, ownDetection.id),
            detectionEventUrl(instanceId, ownDetection.id, firstEvent?.id ?? -1),
        ]);
    });
});
