import { inject, Injectable } from '@angular/core';
import { catchError, EMPTY, ignoreElements, Observable, switchMap } from 'rxjs';
import { CacheService } from '../../cache/cache.interface';
import { InstanceRunIdsApi } from '../../sync/impl/instance-run-ids-api';

/**
 * Drops from the local event cache the runs of an instance that the server no longer holds.
 *
 * One reconciliation costs one local read and one request for the run list, plus one batched
 * delete only when stale runs exist. It never polls, and any failure (for example a trainee being
 * refused the run list) ends it silently with the cache left unchanged.
 */
@Injectable({ providedIn: 'root' })
export class StaleRunReconciler {
    private readonly cacheService = inject(CacheService);
    private readonly runIdsApi = inject(InstanceRunIdsApi);

    /**
     * Reads the cached run ids before requesting the server's list, so a run created in between
     * is never mistaken for a deleted one.
     *
     * @param instanceId Instance whose cache is reconciled.
     * @returns A stream that only completes; it never errors.
     */
    reconcile(instanceId: number): Observable<never> {
        return this.cacheService.getCachedRunIds(instanceId).pipe(
            switchMap((cachedRunIds) =>
                cachedRunIds.length === 0
                    ? EMPTY
                    : this.runIdsApi.fetchRunIds(instanceId).pipe(
                          switchMap((serverRunIds) => {
                              const present = new Set(serverRunIds);
                              const staleRunIds = cachedRunIds.filter((runId) => !present.has(runId));
                              return staleRunIds.length === 0
                                  ? EMPTY
                                  : this.cacheService.deleteRuns(instanceId, staleRunIds);
                          }),
                      ),
            ),
            ignoreElements(),
            catchError(() => EMPTY),
        );
    }
}
