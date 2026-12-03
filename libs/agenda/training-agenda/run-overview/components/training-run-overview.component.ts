import { ChangeDetectionStrategy, Component, DestroyRef, inject, OnInit, signal, ViewChild } from '@angular/core';
import { ActivatedRoute, ParamMap } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import {
    AccessedTrainingRun,
    SandboxWaitReasonEnum,
    TraineeSandbox,
    TraineeSandboxStateEnum,
} from '@crczp/training-model';
import { SentinelTableComponent, TableLoadEvent } from '@sentinel/components/table';
import {
    SentinelConfirmationDialogComponent,
    SentinelConfirmationDialogConfig,
} from '@sentinel/components/dialogs';
import { Observable } from 'rxjs';
import { filter, finalize, map, switchMap } from 'rxjs/operators';
import { AccessedTrainingRunTable } from '../model/accessed-training-run-table';
import { AccessedTrainingRunService } from '../services/state/accessed-training-run.service';
import { SentinelControlItem, SentinelControlsComponent } from '@sentinel/components/controls';
import { AccessedTrainingRunControls } from '../model/accessed-training-run-controls';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AsyncPipe } from '@angular/common';
import { AccessTrainingRunComponent } from './access/access-training-run.component';
import { createPaginationEvent, PaginationMapper } from '@crczp/api-common';
import { AccessedTrainingRunSort } from '@crczp/training-api';
import { SortDir } from '@crczp/utils';
import { TableEmptyStateDirective, TablePanelComponent, TableModel } from '@crczp/components';
import { TrainingResolverHelperService } from '@crczp/routing-commons';
import { OwnSandboxesComponent } from './own-sandboxes/own-sandboxes.component';

interface SandboxWaitNotice {
    title: string;
    message: string;
}

const SANDBOX_LIMIT_TITLE = 'Sandbox limit reached';
const SANDBOX_LIMIT_MESSAGE = 'You can have only one sandbox at a time.';

const SANDBOX_WAIT_NOTICES: Record<SandboxWaitReasonEnum, SandboxWaitNotice> = {
    [SandboxWaitReasonEnum.PREPARING]: {
        title: 'Sandbox not ready',
        message:
            'Your sandbox is not ready yet. Once it is, enter the access token again or resume the training run below.',
    },
    [SandboxWaitReasonEnum.FAILED]: {
        title: 'Sandbox failed',
        message: 'Your sandbox failed. Remove it, then enter the access token again to get a new one.',
    },
    [SandboxWaitReasonEnum.REMOVING]: {
        title: 'Sandbox being removed',
        message: 'Your sandbox is being removed. Once it is gone, enter the access token again to get a new one.',
    },
    [SandboxWaitReasonEnum.BLOCKED]: {
        title: SANDBOX_LIMIT_TITLE,
        message: `${SANDBOX_LIMIT_MESSAGE} Remove your other sandbox, or wait until its removal finishes, then enter the access token again.`,
    },
    [SandboxWaitReasonEnum.MISSING]: {
        title: 'Sandbox missing',
        message: 'This training run has no sandbox any more. Enter the access token again to get a new one.',
    },
    [SandboxWaitReasonEnum.REPLACED]: {
        title: 'New sandbox being prepared',
        message:
            'The previous sandbox of this training run is gone, and a new one is being prepared. Once it is ready, enter the access token again or resume the training run below.',
    },
};

/**
 * Names the training whose sandbox keeps the trainee from getting another one, and says what to
 * do about it for the state the sandbox is in
 */
function blockingNotice(instanceTitle: string, sandboxState: string | null): SandboxWaitNotice {
    switch (sandboxState) {
        case TraineeSandboxStateEnum.BUILDING:
            return {
                title: SANDBOX_LIMIT_TITLE,
                message: `${SANDBOX_LIMIT_MESSAGE} Your sandbox for "${instanceTitle}" is still being built. Wait until it is ready, then finish that training run or remove the sandbox.`,
            };
        case TraineeSandboxStateEnum.REMOVING:
            return {
                title: SANDBOX_LIMIT_TITLE,
                message: `${SANDBOX_LIMIT_MESSAGE} Your sandbox for "${instanceTitle}" is being removed. Once it is gone, enter the access token again.`,
            };
        default:
            return {
                title: SANDBOX_LIMIT_TITLE,
                message: `${SANDBOX_LIMIT_MESSAGE} Finish your training run in "${instanceTitle}" to free its sandbox, or remove that sandbox below, then enter the access token again.`,
            };
    }
}

/**
 * Picks the notice the run overview was asked to show, if any
 */
function sandboxWaitNoticeOf(params: ParamMap): SandboxWaitNotice | undefined {
    const reason = params.get(TrainingResolverHelperService.SANDBOX_WAIT_PARAM) as SandboxWaitReasonEnum | null;
    const blockingInstance = params.get(TrainingResolverHelperService.BLOCKING_INSTANCE_PARAM);
    if (reason === SandboxWaitReasonEnum.BLOCKED && blockingInstance) {
        return blockingNotice(blockingInstance, params.get(TrainingResolverHelperService.BLOCKING_STATE_PARAM));
    }
    return reason !== null && Object.hasOwn(SANDBOX_WAIT_NOTICES, reason) ? SANDBOX_WAIT_NOTICES[reason] : undefined;
}

/**
 * Main smart component of the trainee overview.
 */
@Component({
    selector: 'crczp-trainee-overview',
    templateUrl: './training-run-overview.component.html',
    styleUrls: ['./training-run-overview.component.css'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        AsyncPipe,
        AccessTrainingRunComponent,
        SentinelControlsComponent,
        SentinelTableComponent,
        TablePanelComponent,
        TableEmptyStateDirective,
        OwnSandboxesComponent,
    ],
    providers: [AccessedTrainingRunService],
})
export class TrainingRunOverviewComponent implements OnInit {
    readonly INITIAL_SORT_NAME: AccessedTrainingRunSort = 'startTime';
    readonly INITIAL_SORT_DIR: SortDir = 'desc';
    trainingRuns$: Observable<TableModel<AccessedTrainingRun, AccessedTrainingRunSort>>;
    hasError$: Observable<boolean>;
    tableIsLoading$: Observable<boolean>;
    ownSandboxes$: Observable<TraineeSandbox[]>;
    @ViewChild(AccessTrainingRunComponent) accessTrainingRun: AccessTrainingRunComponent;
    isLoading = signal(false);
    controls: SentinelControlItem[];
    destroyRef = inject(DestroyRef);
    private trainingRunOverviewService = inject(AccessedTrainingRunService);
    private route = inject(ActivatedRoute);
    private dialog = inject(MatDialog);

    private readonly initialRunPagination =
        createPaginationEvent<AccessedTrainingRunSort>({
            sort: this.INITIAL_SORT_NAME,
            sortDir: this.INITIAL_SORT_DIR,
        });
    private pagination = this.initialRunPagination;

    constructor() {
        const trainingRunOverviewService = this.trainingRunOverviewService;

        this.controls = AccessedTrainingRunControls.create(
            trainingRunOverviewService,
        );
    }

    ngOnInit(): void {
        this.initTable();
        this.initOwnSandboxes();
    }

    /**
     * According to PIN number calls service to access training
     * @param accessToken token to access the training run
     */
    access(accessToken: string): void {
        if (this.isLoading()) {
            return;
        }
        this.isLoading.set(true);
        this.trainingRunOverviewService
            .toAccessRun(accessToken)
            .pipe(
                finalize(() => this.isLoading.set(false)),
                takeUntilDestroyed(this.destroyRef),
            )
            .subscribe(() => {
                // Accessing may have created a run and a sandbox while keeping the trainee here
                this.loadPage();
                this.trainingRunOverviewService.refreshOwnSandboxes();
            });
    }

    removeOwnSandbox(sandbox: TraineeSandbox): void {
        this.trainingRunOverviewService
            .removeOwnSandbox(sandbox)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe();
    }

    /**
     * Loads training run data for the table component
     */
    loadAccessedTrainingRuns(
        loadEvent: TableLoadEvent<AccessedTrainingRunSort>,
    ): void {
        if (loadEvent.pagination) {
            this.pagination = PaginationMapper.toOffsetPaginationEvent(
                loadEvent.pagination,
            );
        }
        this.loadPage();
    }

    private loadPage(): void {
        this.trainingRunOverviewService
            .getAll(this.pagination)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe();
    }

    private initTable() {
        const initialLoadEvent: TableLoadEvent<AccessedTrainingRunSort> = {
            pagination: this.initialRunPagination,
        };

        this.trainingRuns$ = this.trainingRunOverviewService.resource$.pipe(
            map(
                (resource) =>
                    new AccessedTrainingRunTable(
                        resource,
                        this.trainingRunOverviewService,
                    ),
            ),
        );
        this.hasError$ = this.trainingRunOverviewService.hasError$;
        this.tableIsLoading$ = this.trainingRunOverviewService.isLoading$;
        this.loadAccessedTrainingRuns(initialLoadEvent);
    }

    private initOwnSandboxes() {
        this.ownSandboxes$ = this.trainingRunOverviewService.ownSandboxes$;
        this.route.queryParamMap
            .pipe(
                map(sandboxWaitNoticeOf),
                filter((notice): notice is SandboxWaitNotice => !!notice),
                switchMap((notice) => this.openSandboxWaitNotice(notice)),
                takeUntilDestroyed(this.destroyRef),
            )
            .subscribe(() => this.accessTrainingRun?.focus());
        this.trainingRunOverviewService
            .watchOwnSandboxes()
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe();
    }

    /**
     * Tells the trainee why they were sent back to wait for their sandbox
     * @param notice title and message of the reason
     */
    private openSandboxWaitNotice(notice: SandboxWaitNotice): Observable<unknown> {
        const config = new SentinelConfirmationDialogConfig(
            notice.title,
            notice.message,
            'Close',
            'Enter access token',
        );
        config.cancelButtonColor = 'primary';
        return this.dialog
            .open(SentinelConfirmationDialogComponent, { data: config })
            .afterClosed();
    }
}
