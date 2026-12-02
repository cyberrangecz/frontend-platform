import { inject, Injectable } from '@angular/core';
import { EMPTY, expand, Observable, reduce } from 'rxjs';
import { CRCZPHttpService, OffsetPaginatedResource } from '@crczp/api-common';
import { REPORTED_FAILURE_STATUSES } from '@crczp/training-api';
import { PortalConfig } from '@crczp/utils';

const PAGE_SIZE = 1000;

/**
 * Lists the ids of the runs the server currently holds for a training instance.
 *
 * Endpoint: GET {linearTraining}/training-instances/{instanceId}/training-runs
 */
@Injectable({ providedIn: 'root' })
export class InstanceRunIdsApi {
    private readonly crczpHttp = inject(CRCZPHttpService);
    private readonly trainingInstancesEndpointUri = `${inject(PortalConfig).basePaths.linearTraining}/training-instances`;

    /**
     * Fetches every page of the instance's run list. Failures raise no global error notification.
     *
     * @param instanceId Instance whose runs are listed.
     * @returns Ids of all runs, emitted once after the last page.
     */
    fetchRunIds(instanceId: number): Observable<number[]> {
        const fetchPage = (page: number): Observable<OffsetPaginatedResource<number>> =>
            this.crczpHttp
                .get<{ id: number }>(
                    `${this.trainingInstancesEndpointUri}/${instanceId}/training-runs`,
                    'Fetch training instance run ids',
                )
                .withParams({ page, size: PAGE_SIZE })
                .setExpectedErrors(REPORTED_FAILURE_STATUSES)
                .withMapper((run) => run.id)
                .withPagination('java')
                .execute() as Observable<OffsetPaginatedResource<number>>;

        return fetchPage(0).pipe(
            expand((resource) => {
                const { page = 0, totalPages = 0 } = resource.pagination;
                return page + 1 < totalPages ? fetchPage(page + 1) : EMPTY;
            }),
            reduce((ids: number[], resource) => ids.concat(resource.elements), []),
        );
    }
}
