import { Router } from '@angular/router';
import { PoolApi, PoolSort, SandboxDefinitionApi, SandboxDefinitionSort } from '@crczp/sandbox-api';
import { TrainingDefinitionInfo, TrainingInstance } from '@crczp/training-model';
import { BehaviorSubject, concat, forkJoin, from, Observable, Subject, timer } from 'rxjs';
import { filter, map, switchMap, tap, toArray } from 'rxjs/operators';
import { OffsetPaginationEvent } from '@crczp/utils';
import { Pool, SandboxDefinition } from '@crczp/sandbox-model';
import { LoadingTracker, NotificationService, PortalConfig } from '@crczp/utils';
import { LinearTrainingDefinitionApi, LinearTrainingInstanceApi, TrainingDefinitionSort } from '@crczp/training-api';
import { CommonTrainingInstanceSnapshotService } from './common-training-instance-snapshot.service';
import { createPaginatedResource, INFINITE_PAGE_SIZE, OffsetPaginatedResource, QueryParam, withErrorTitle } from '@crczp/api-common';

/**
 * Basic implementation of layer between component and API service.
 */
export abstract class CommonTrainingInstanceEditService extends CommonTrainingInstanceSnapshotService {
    public readonly hasStarted$: Observable<boolean>;

    /**
     * Currently edited training instance
     */
    trainingInstance$: Observable<TrainingInstance> =
        this.trainingInstanceSubject$
            .asObservable()
            .pipe(filter((ti) => ti !== undefined && ti !== null));

    protected editModeSubject$: BehaviorSubject<boolean> = new BehaviorSubject(
        false,
    );
    editMode$: Observable<boolean> = this.editModeSubject$.asObservable();

    private readonly EMPTY_RESOURCE =
        createPaginatedResource<any>(INFINITE_PAGE_SIZE);
    protected releasedTrainingDefinitionsSubject: BehaviorSubject<
        OffsetPaginatedResource<TrainingDefinitionInfo>
    > = new BehaviorSubject(this.EMPTY_RESOURCE);
    public releasedTrainingDefinitions$: Observable<
        OffsetPaginatedResource<TrainingDefinitionInfo>
    > = this.releasedTrainingDefinitionsSubject.asObservable();
    protected unreleasedTrainingDefinitionsSubject: BehaviorSubject<
        OffsetPaginatedResource<TrainingDefinitionInfo>
    > = new BehaviorSubject(this.EMPTY_RESOURCE);
    public unreleasedTrainingDefinitions$: Observable<
        OffsetPaginatedResource<TrainingDefinitionInfo>
    > = this.unreleasedTrainingDefinitionsSubject.asObservable();
    protected poolsSubject$: BehaviorSubject<OffsetPaginatedResource<Pool>> =
        new BehaviorSubject(this.EMPTY_RESOURCE);
    public pools$: Observable<OffsetPaginatedResource<Pool>> =
        this.poolsSubject$.asObservable();
    protected sandboxDefinitionsSubject$: BehaviorSubject<
        OffsetPaginatedResource<SandboxDefinition>
    > = new BehaviorSubject(this.EMPTY_RESOURCE);
    public sandboxDefinitions$: Observable<
        OffsetPaginatedResource<SandboxDefinition>
    > = this.sandboxDefinitionsSubject$.asObservable();

    private readonly savedSubject$ = new Subject<void>();

    /**
     * Emits as soon as the server has accepted the edited instance, before any follow-up reloads finish.
     */
    readonly saved$: Observable<void> = this.savedSubject$.asObservable();

    private loadingTracker = new LoadingTracker();

    protected constructor(
        private trainingInstanceApi: LinearTrainingInstanceApi,
        private trainingDefinitionApi: LinearTrainingDefinitionApi,
        private poolApi: PoolApi,
        private sandboxDefinitionApi: SandboxDefinitionApi,
        private router: Router,
        private notificationService: NotificationService,
        private config: PortalConfig,
        private buildInstanceEditUrl: (id: number) => string,
    ) {
        super();
        this.loadingTracker.isLoading$.subscribe((loading) =>
            super.setLoading(loading),
        );
        this.hasStarted$ = timer(1).pipe(
            switchMap(() => this.trainingInstance$),
            map((ti) => ti?.hasStarted()),
        );
    }

    /**
     * Persists the edited training instance, creating it when none is being edited yet.
     *
     * @returns Identifier of the newly created instance, null when an existing one was updated.
     */
    public save(): Observable<number | null> {
        if (this.editModeSubject$.getValue()) {
            return this.update().pipe(map(() => null));
        }
        return this.create();
    }

    /**
     * Navigates to the edit page of the training instance with the given identifier.
     *
     * @param id Identifier of the instance to open for editing.
     */
    public navigateToInstanceEdit(id: number): Observable<boolean> {
        return from(this.router.navigate([this.buildInstanceEditUrl(id)]));
    }

    public getAllTrainingDefinitions(
        offsetPaginationEvent: OffsetPaginationEvent<TrainingDefinitionSort>,
        stateFilter: string,
    ): Observable<OffsetPaginatedResource<TrainingDefinitionInfo>> {
        return this.trainingDefinitionApi
            .getAllForOrganizer(offsetPaginationEvent, [
                new QueryParam('state', stateFilter),
            ])
            .pipe(
                withErrorTitle('Fetching available training definitions'),
                tap(
                    (definitions) => {
                        if (stateFilter === 'RELEASED') {
                            this.releasedTrainingDefinitionsSubject.next(
                                definitions,
                            );
                        } else {
                            this.unreleasedTrainingDefinitionsSubject.next(
                                definitions,
                            );
                        }
                    },
                ),
            );
    }

    public getAllPools(
        offsetPaginationEvent: OffsetPaginationEvent<PoolSort>,
    ): Observable<OffsetPaginatedResource<Pool>> {
        return this.poolApi.getPools(offsetPaginationEvent).pipe(
            withErrorTitle('Fetching available pools'),
            tap(
                (pools) => {
                    this.poolsSubject$.next(pools);
                },
            ),
        );
    }

    public getAllSandboxDefinitions(
        offsetPaginationEvent: OffsetPaginationEvent<SandboxDefinitionSort>,
    ): Observable<OffsetPaginatedResource<SandboxDefinition>> {
        return this.sandboxDefinitionApi.getAll(offsetPaginationEvent).pipe(
            withErrorTitle('Fetching available sandbox definitions'),
            tap(
                (sandboxDefinitions) => {
                    this.sandboxDefinitionsSubject$.next(sandboxDefinitions);
                },
            ),
        );
    }

    public set(trainingInstance: TrainingInstance) {
        super.set(trainingInstance);
        this.editModeSubject$.next(trainingInstance !== null);
    }

    public isLocalEnvironmentAllowed(): boolean {
        return !!this.config.enableLocalMode;
    }

    public isTraineeSandboxAllocationAllowed(): boolean {
        return !!this.config.enableTraineeSandboxAllocation;
    }

    private create(): Observable<number> {
        if (this.editedSnapshot) {
            if (!this.editedSnapshot.startTime)
                this.editedSnapshot.startTime = new Date();
        }
        return this.loadingTracker.trackRequest(() =>
            this.trainingInstanceApi.create(this.editedSnapshot).pipe(
                withErrorTitle('Creating training instance'),
                map((ti) => ti.id),
                tap(
                    (id) => {
                        this.editedSnapshot.id = id;
                        this.notificationService.emit(
                            'success',
                            'Training instance was created',
                        );
                        this.onSaved();
                    },
                ),
            ),
        );
    }

    private update(): Observable<void> {
        if (!this.editedSnapshot) {
            this.editedSnapshot = this.trainingInstanceSubject$.getValue();
        }
        const definitionPagination: OffsetPaginationEvent<TrainingDefinitionSort> =
            {
                size: INFINITE_PAGE_SIZE,
                page: 0,
                sort: 'title',
                sortDir: 'asc',
            };
        const sandboxDefinitionPagination: OffsetPaginationEvent<SandboxDefinitionSort> =
            {
                size: INFINITE_PAGE_SIZE,
                page: 0,
                sort: 'name',
                sortDir: 'asc',
            };
        const poolPagination: OffsetPaginationEvent<PoolSort> = {
            size: INFINITE_PAGE_SIZE,
            page: 0,
            sort: 'id',
            sortDir: 'asc',
        };

        const observables: Observable<OffsetPaginatedResource<any>>[] = [
            this.getAllTrainingDefinitions(definitionPagination, 'RELEASED'),
            this.getAllTrainingDefinitions(definitionPagination, 'UNRELEASED'),
            this.getAllPools(poolPagination),
        ];
        if (this.config.enableLocalMode) {
            observables.push(
                this.getAllSandboxDefinitions(sandboxDefinitionPagination),
            );
        }
        return this.loadingTracker.trackRequest(() =>
            concat(
                this.trainingInstanceApi.update(this.editedSnapshot).pipe(
                    withErrorTitle('Editing training instance'),
                    tap(() => {
                        this.notificationService.emit(
                            'success',
                            'Training instance was successfully saved',
                        );
                        this.onSaved();
                    }),
                ),
                forkJoin(observables)
            ).pipe(toArray(), map(() => void 0)),
        );
    }

    private onSaved() {
        this.editModeSubject$.next(true);
        this.trainingInstanceSubject$.next(this.editedSnapshot);
        this.editedSnapshot = null;
        this.savedSubject$.next();
    }
}
