import { inject, Injectable } from '@angular/core';
import { OffsetPaginationEvent } from '@crczp/utils';
import { LinearRunApi, LinearTrainingInstanceApi, TrainingRunSort } from '@crczp/training-api';
import { TrainingRun } from '@crczp/training-model';
import { EMPTY, Observable, of } from 'rxjs';
import { switchMap, tap } from 'rxjs/operators';
import { MatDialog } from '@angular/material/dialog';
import {
    SentinelConfirmationDialogComponent,
    SentinelConfirmationDialogConfig,
    SentinelDialogResultEnum
} from '@sentinel/components/dialogs';
import { LoadingTracker, NotificationService, PortalConfig } from '@crczp/utils';
import { OffsetPaginatedElementsPollingService } from '@sentinel/common';
import { OffsetPaginatedResource, withErrorTitle } from '@crczp/api-common';

/**
 * Basic implementation of layer between component and API service.
 * Can manually get training runs and poll in regular intervals.
 */
@Injectable()
export class TrainingRunService extends OffsetPaginatedElementsPollingService<
    TrainingRun,
    TrainingRunSort
> {
    private trainingInstanceApi = inject(LinearTrainingInstanceApi);
    private trainingRunApi = inject(LinearRunApi);
    private dialog = inject(MatDialog);
    private notificationService = inject(NotificationService);

    private lastTrainingInstanceId: number;
    private readonly loadingTracker = new LoadingTracker();

    override isLoading$ = this.loadingTracker.isLoading$;

    constructor() {
        const settings = inject(PortalConfig);

        super(settings.defaultPageSize, settings.polling.pollingPeriodShortMs);
    }

    /**
     * Gel all training runs for passed id and pagination and updates related observables or handles error
     * @param trainingInstanceId which training runs should be requested
     * @param pagination requested pagination
     */
    getAll(
        trainingInstanceId: number,
        pagination: OffsetPaginationEvent<TrainingRunSort>,
    ): Observable<OffsetPaginatedResource<TrainingRun>> {
        this.onManualResourceRefresh(pagination, trainingInstanceId);
        return this.loadingTracker.trackRequest(() =>
            this.trainingInstanceApi
                .getAssociatedTrainingRuns(trainingInstanceId, pagination)
                .pipe(
                    tap(
                        (runs) => this.resourceSubject$.next(runs),
                        () => this.onGetAllError(),
                    ),
                ),
        );
    }

    delete(trainingRun: TrainingRun): Observable<any> {
        return this.displayDeleteSandboxDialog(trainingRun).pipe(
            switchMap((result) =>
                result === SentinelDialogResultEnum.CONFIRMED
                    ? of(result)
                    : EMPTY,
            ),
            switchMap(() => this.callApiToDeleteRun(trainingRun)),
            switchMap(() =>
                this.getAll(this.lastTrainingInstanceId, this.lastPagination),
            ),
        );
    }

    protected refreshResource(): Observable<
        OffsetPaginatedResource<TrainingRun>
    > {
        this.hasErrorSubject$.next(false);
        return this.trainingInstanceApi
            .getAssociatedTrainingRuns(
                this.lastTrainingInstanceId,
                this.lastPagination,
                true,
            )
            .pipe(tap({ error: () => this.onGetAllError() }));
    }

    protected onManualResourceRefresh(
        pagination: OffsetPaginationEvent<TrainingRunSort>,
        ...params: any[]
    ): void {
        super.onManualResourceRefresh(pagination, ...params);
        this.lastTrainingInstanceId = params[0];
    }

    private displayDeleteSandboxDialog(
        trainingRun: TrainingRun,
    ): Observable<SentinelDialogResultEnum> {
        const dialogRef = this.dialog.open(
            SentinelConfirmationDialogComponent,
            {
                data: new SentinelConfirmationDialogConfig(
                    'Delete Sandbox Instance',
                    this.deleteConfirmationMessage(trainingRun),
                    'Cancel',
                    'Delete',
                ),
            },
        );
        return dialogRef.afterClosed();
    }

    private deleteConfirmationMessage(trainingRun: TrainingRun): string {
        const playerName = trainingRun?.player?.name;
        return `Do you want to delete sandbox instance and training run of player "${playerName}"?`;
    }

    private callApiToDeleteRun(trainingRun: TrainingRun): Observable<any> {
        return this.trainingRunApi.delete(trainingRun.id, true).pipe(
            withErrorTitle('Deleting training run'),
            tap(
                () =>
                    this.notificationService.emit(
                        'success',
                        'Deleting of training run started',
                    ),
            ),
        );
    }

    private onGetAllError() {
        this.hasErrorSubject$.next(true);
    }
}
