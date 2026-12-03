import { inject, Injectable } from '@angular/core';
import { catchError, EMPTY, ignoreElements, map, Observable, switchMap } from 'rxjs';
import { CacheService } from '../../cache/cache.interface';
import { InstanceRunIdsApi } from '../../sync/impl/instance-run-ids-api';

/**
 * Drops from the local event cache the runs of an instance that the server no longer holds.
 *
 * One reconciliation costs one local read and one request for the run list, plus, only when stale
 * runs exist, a second request confirming them and one batched delete. It never polls, and any failure (for example a trainee being
 * refused the run list) ends it silently with the cache left unchanged.
 */
@Injectable({ providedIn: 'root' })
export class StaleRunReconciler {
    private readonly cacheService = inject(CacheService);
    private readonly runIdsApi = inject(InstanceRunIdsApi);

    /**
     * Reads the cached run ids before requesting the server's list, so a run created in between
     * is never mistaken for a deleted one. A run is deleted only when absent from two successive
     * run lists, so a page shift caused by a concurrent server-side deletion cannot hide a
     * surviving run.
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
                              const staleRunIds = this.findMissing(cachedRunIds, serverRunIds);
                              return staleRunIds.length === 0
                                  ? EMPTY
                                  : this.runIdsApi.fetchRunIds(instanceId).pipe(
                                        map((confirmingRunIds) => this.findMissing(staleRunIds, confirmingRunIds)),
                                        switchMap((confirmedRunIds) =>
                                            confirmedRunIds.length === 0
                                                ? EMPTY
                                                : this.cacheService.deleteRuns(instanceId, confirmedRunIds),
                                        ),
                                    );
                          }),
                      ),
            ),
            ignoreElements(),
            catchError(() => EMPTY),
        );
    }

    private findMissing(candidateRunIds: number[], listedRunIds: number[]): number[] {
        const listed = new Set(listedRunIds);
        return candidateRunIds.filter((runId) => !listed.has(runId));
    }
}
