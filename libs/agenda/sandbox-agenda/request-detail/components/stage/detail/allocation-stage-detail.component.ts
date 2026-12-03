import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
} from '@angular/core';
import { merge } from 'rxjs';
import {
    distinctUntilChanged,
    ignoreElements,
    switchMap,
} from 'rxjs/operators';
import { StageAdapter } from '../../../model/adapters/stage-adapter';
import { LogView, SyntaxHighlighting } from '@crczp/components';
import { AllocationRequestDetailComponent } from '../../allocation-request-detail.component';
import { OUTPUTS_NOT_FETCHED } from '../../../services/state/detail/outputs.service';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { MatIcon } from '@angular/material/icon';

interface EmptyStateCopy {
    heading: string;
    description: string;
}

const NOT_STARTED_COPY: EmptyStateCopy = {
    heading: 'Stage not started',
    description: 'Output appears here once the stage starts.',
};

const NO_OUTPUT_COPY: EmptyStateCopy = {
    heading: 'No output',
    description: 'This stage finished without writing any output.',
};

const SKIPPED_COPY: EmptyStateCopy = {
    heading: 'Stage skipped',
    description: 'An earlier stage of this allocation failed, so this stage did not run.',
};

const FAILED_COPY: EmptyStateCopy = {
    heading: 'No output',
    description: 'This stage failed without writing any output.',
};

@Component({
    selector: 'crczp-allocation-stage-detail',
    templateUrl: './allocation-stage-detail.component.html',
    styleUrl: './allocation-stage-detail.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [LogView, MatIcon],
})
export class AllocationStageDetailComponent {
    readonly stage = input.required<StageAdapter>();
    readonly height = input<CSSStyleDeclaration['height']>('100%');

    private readonly outputServices = inject(
        AllocationRequestDetailComponent.STAGE_LOG_SERVICES_TOKEN,
    );

    protected readonly outputsState = toSignal(this.observeOutputs(), {
        initialValue: OUTPUTS_NOT_FETCHED,
    });

    protected readonly syntaxHighlighting = computed<SyntaxHighlighting>(() =>
        this.stage().isAnsibleStage() ? 'ansible' : 'terraform',
    );

    /** File name of the downloaded log: the stage title in kebab case, then the request id. */
    protected readonly logFileName = computed(() => {
        const { title, requestId } = this.stage();
        const stageName = title
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '');
        return `${stageName}-request-${requestId}.log`;
    });

    /** Whether the log view is shown: while loading, with content, or whenever the stage is running or retrying. */
    protected readonly showsLog = computed(() => {
        const outputs = this.outputsState();
        const stage = this.stage();
        return (
            outputs.status === 'loading' ||
            (outputs.status === 'fetched' && !!outputs.content) ||
            stage.isRunning() ||
            stage.hasRetry()
        );
    });

    /** Copy of the empty state for a stage without output, or null while the outcome is still unknown. */
    protected readonly emptyStateCopy = computed<EmptyStateCopy | null>(() => {
        const stage = this.stage();
        if (stage.isInQueue()) {
            return NOT_STARTED_COPY;
        }
        const isSettled = stage.hasFinished() || stage.hasFailed();
        if (!isSettled || this.outputsState().status !== 'fetched') {
            return null;
        }
        if (stage.failedByEarlierStage) {
            return SKIPPED_COPY;
        }
        return stage.hasFailed() ? FAILED_COPY : NO_OUTPUT_COPY;
    });

    private observeOutputs() {
        const stage$ = toObservable(this.stage);
        return stage$.pipe(
            distinctUntilChanged(
                (previous, current) =>
                    previous.type === current.type &&
                    previous.requestId === current.requestId,
            ),
            switchMap(({ type, requestId }) => {
                const service = this.outputServices[type];
                return merge(
                    service.log$,
                    service
                        .pollUntilComplete(stage$, requestId)
                        .pipe(ignoreElements()),
                );
            }),
        );
    }
}
