import { inject, Injectable } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import {
    SentinelConfirmationDialogComponent,
    SentinelConfirmationDialogConfig,
    SentinelDialogResultEnum
} from '@sentinel/components/dialogs';
import { OffsetPaginationEvent } from '@crczp/utils';
import { PoolApi, PoolSort } from '@crczp/sandbox-api';
import { Pool } from '@crczp/sandbox-model';
import { defer, EMPTY, from, Observable, Subject } from 'rxjs';
import { catchError, retry, switchMap, takeUntil, tap } from 'rxjs/operators';
import { LoadingTracker, NotificationService, PollingService, PortalConfig } from '@crczp/utils';
import { Routing } from '@crczp/routing-commons';
import { CrczpOffsetElementsPaginatedService, OffsetPaginatedResource, withErrorTitle } from '@crczp/api-common';
import { emitPoolCleanupResult } from '@crczp/sandbox-agenda/internal';

/**
 * Basic implementation of a layer between a component and an API service.
 * Can manually get pools and perform various operations to modify them.
 */
/** States what happens to a pool and its used sandboxes once the pool is unlocked. */
const UNLOCK_CONSEQUENCE =
    ' Another training instance can then use this pool. Its used sandboxes are handed out as they were left, with their files and shell history.';

@Injectable()
export class PoolOverviewService extends CrczpOffsetElementsPaginatedService<Pool> {
    private poolApi = inject(PoolApi);
    private dialog = inject(MatDialog);
    private router = inject(Router);
    private notificationService = inject(NotificationService);
    private pollingService = inject(PollingService);
    private portalConfig = inject(PortalConfig);

    private lastPagination: OffsetPaginationEvent<PoolSort>;
    private readonly loadingTracker = new LoadingTracker();
    private readonly newerRequestStarted$ = new Subject<void>();
    private readonly deletionTracker = new LoadingTracker();

    override isLoading$ = this.loadingTracker.isLoading$;

    /**
     * True while a pool delete request, or the list refresh following it, is in flight.
     */
    readonly isDeleting$ = this.deletionTracker.isLoading$;

    constructor() {
        super(inject(PortalConfig).defaultPageSize);
    }

    /**
     * Gets all pools with passed pagination and updates related observables or handles an error
     * @param pagination requested pagination
     */
    getAll(
        pagination: OffsetPaginationEvent<PoolSort>,
    ): Observable<OffsetPaginatedResource<Pool>> {
        this.lastPagination = pagination;
        return this.loadingTracker.trackRequest(() => {
            this.newerRequestStarted$.next();
            return this.fetchPools();
        });
    }

    /**
     * Periodically reloads the pools with the pagination of the latest getAll call, without
     * raising the loading state, so rows of pools removed in the background disappear.
     * Once reloading keeps failing, polling starts over after one period, so the table
     * recovers when the backend answers again.
     */
    poll(): Observable<OffsetPaginatedResource<Pool>> {
        const { pollingPeriodShortMs, retryCount } = this.portalConfig.polling;
        return this.pollingService
            .startPolling(
                defer(() => this.fetchPools(true)),
                pollingPeriodShortMs,
                retryCount,
                true,
            )
            .pipe(retry());
    }

    /**
     * Starts a sandbox instance allocation, informs about the result and updates list of pools or handles an error
     * @param pool a pool to be allocated with sandbox instances
     * @param count number of sandbox instances to be allocated
     */
    allocate(pool: Pool, count = -1): Observable<any> {
        let allocation$: Observable<any>;
        if (count <= 0) {
            allocation$ = this.poolApi.allocateSandboxes(pool.id);
        } else {
            allocation$ = this.poolApi.allocateSandboxes(pool.id, count);
        }
        return allocation$.pipe(
            withErrorTitle(`Allocation of pool ${pool.id}`),
            tap(
                () =>
                    this.notificationService.emit(
                        'success',
                        `Allocation of pool ${pool.id} started`,
                    ),
            ),
        );
    }

    /**
     * Runs a request so that it counts towards isDeleting$ until it completes, fails or is unsubscribed.
     * @param request produces the request, subscribed to on demand
     */
    trackDeletion<T>(request: () => Observable<T>): Observable<T> {
        return this.deletionTracker.trackRequest(request);
    }

    /**
     * Deletes a pool, informs about the result and updates list of pools or handles an error
     * @param pool a pool to be deleted
     */
    delete(pool: Pool): Observable<any> {
        const forceDelete = pool.usedSize !== 0;
        return this.displayDeleteDialog(pool, forceDelete).pipe(
            switchMap((result) =>
                result === SentinelDialogResultEnum.CONFIRMED
                    ? this.callApiToDelete(pool, forceDelete)
                    : EMPTY,
            ),
        );
    }

    /**
     * Clears a pool by deleting all associated sandbox instances, informs about the result and updates list of pools or handles an error
     * @param pool a pool to be cleared
     */
    clear(pool: Pool): Observable<any> {
        return this.displayConfirmationDialog(pool, 'Clear').pipe(
            switchMap((result) =>
                result === SentinelDialogResultEnum.CONFIRMED
                    ? this.callApiToClear(pool.id)
                    : EMPTY,
            ),
        );
    }

    create(): Observable<any> {
        return from(
            this.router.navigate([Routing.RouteBuilder.pool.create.build()]),
        );
    }

    edit(pool: Pool): Observable<any> {
        return from(
            this.router.navigate([
                Routing.RouteBuilder.pool.poolId(pool.id).edit.build(),
            ]),
        );
    }

    lock(pool: Pool): Observable<any> {
        return this.poolApi.lockPool(pool.id, null).pipe(
            withErrorTitle(`Locking pool ${pool.id}`),
            tap(
                () =>
                    this.notificationService.emit(
                        'success',
                        `Pool ${pool.id} was locked`,
                    ),
            ),
        );
    }

    getSshAccess(poolId: number): Observable<boolean> {
        return this.poolApi.getManagementSshAccess(poolId).pipe(
            withErrorTitle(`Management SSH Access for pool: ${poolId}`),
            catchError(() => {
                return EMPTY;
            }),
        );
    }

    unlock(pool: Pool): Observable<any> {
        return this.displayConfirmationDialog(
            pool,
            'Unlock',
            UNLOCK_CONSEQUENCE,
        ).pipe(
            switchMap((result) =>
                result === SentinelDialogResultEnum.CONFIRMED
                    ? this.callApiToUnlock(pool)
                    : EMPTY,
            ),
        );
    }

    updateComment(pool: Pool): Observable<any> {
        return this.poolApi.updatePool(pool).pipe(
            withErrorTitle('Editing pool comment'),
            tap(
                () =>
                    this.notificationService.emit(
                        'success',
                        `Pool comment for ${pool.id} was updated`,
                    ),
            ),
        );
    }

    private displayConfirmationDialog(
        pool: Pool,
        action: string,
        consequence = '',
    ): Observable<SentinelDialogResultEnum> {
        const dialogRef = this.dialog.open(
            SentinelConfirmationDialogComponent,
            {
                data: new SentinelConfirmationDialogConfig(
                    `${action} Pool`,
                    `Do you want to ${action.toLowerCase()} pool "${pool.id}"?${consequence}`,
                    'Cancel',
                    action,
                ),
            },
        );
        return dialogRef.afterClosed();
    }

    private displayDeleteDialog(
        pool: Pool,
        force: boolean,
    ): Observable<SentinelDialogResultEnum> {
        const action = force ? 'Delete with allocations' : 'Delete';
        let message = `Do you want to delete pool "${pool.id}"`;
        message += force ? ' with all its allocations?' : '?';
        const dialogRef = this.dialog.open(
            SentinelConfirmationDialogComponent,
            {
                data: new SentinelConfirmationDialogConfig(
                    `Delete Pool`,
                    message,
                    'Cancel',
                    action,
                ),
            },
        );
        return dialogRef.afterClosed();
    }

    private fetchPools(background = false): Observable<OffsetPaginatedResource<Pool>> {
        this.hasErrorSubject$.next(false);
        return this.poolApi.getPools(this.lastPagination, background).pipe(
            withErrorTitle('Fetching pools'),
            takeUntil(this.newerRequestStarted$),
            tap(
                (paginatedPools) => {
                    this.resourceSubject$.next(paginatedPools);
                },
                () => {
                    this.hasErrorSubject$.next(true);
                },
            ),
        );
    }

    private callApiToDelete(pool: Pool, forceDelete: boolean): Observable<number[]> {
        return this.trackDeletion(() =>
            this.poolApi.deletePool(pool.id, forceDelete).pipe(
                withErrorTitle(`Deleting pool ${pool.id}`),
                tap({
                    next: (skippedUnitIds) =>
                        emitPoolCleanupResult(
                            this.notificationService,
                            skippedUnitIds.length === 0
                                ? `Pool ${pool.id} was deleted`
                                : `Pool ${pool.id} was not deleted`,
                            skippedUnitIds,
                        ),
                }),
            ),
        );
    }

    private callApiToClear(poolId: number): any {
        return this.poolApi.createMultipleCleanupRequests(poolId, true).pipe(
            withErrorTitle(`Clearing pool ${poolId}`),
            tap(
                (skippedUnitIds) =>
                    emitPoolCleanupResult(
                        this.notificationService,
                        `Pool ${poolId} has been cleared`,
                        skippedUnitIds,
                    ),
            ),
            switchMap(() => this.getAll(this.lastPagination)),
        );
    }

    private callApiToUnlock(pool: Pool): Observable<any> {
        return this.poolApi.unlockPool(pool.id, pool.lockId).pipe(
            withErrorTitle(`Unlocking pool ${pool.id}`),
            tap(
                () =>
                    this.notificationService.emit(
                        'success',
                        `Pool ${pool.id} was unlocked`,
                    ),
            ),
        );
    }
}
