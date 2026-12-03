import { TestBed } from '@angular/core/testing';
import { provideRouter, RedirectCommand, Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import {
    LinearRunApi,
    LinearTrainingDefinitionApi,
    LinearTrainingInstanceApi,
} from '@crczp/training-api';
import {
    AccessTrainingRunInfo,
    SandboxWaitReasonEnum,
    TraineeSandbox,
} from '@crczp/training-model';
import { ErrorHandlerService } from '@crczp/utils';
import { firstValueFrom, of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TrainingResolverHelperService } from './training-resolver-helper.service';

const RUN_TOKEN = 'token-1234';
const COMPLETED_RUN_ID = 138;

describe('TrainingResolverHelperService run access', () => {
    let service: TrainingResolverHelperService;
    let router: Router;
    let runApi: { access: ReturnType<typeof vi.fn>; resume: ReturnType<typeof vi.fn> };

    beforeEach(() => {
        runApi = { access: vi.fn(), resume: vi.fn() };
        TestBed.configureTestingModule({
            providers: [
                provideRouter([]),
                { provide: LinearRunApi, useValue: runApi },
                { provide: LinearTrainingDefinitionApi, useValue: {} },
                { provide: LinearTrainingInstanceApi, useValue: {} },
                { provide: ErrorHandlerService, useValue: {} },
            ],
        });
        service = TestBed.inject(TrainingResolverHelperService);
        router = TestBed.inject(Router);
    });

    function redirectTarget(result: unknown): string {
        expect(result).toBeInstanceOf(RedirectCommand);
        return router.serializeUrl((result as RedirectCommand).redirectTo as never);
    }

    function completedRun(): AccessTrainingRunInfo {
        return new AccessTrainingRunInfo().update({
            trainingRunId: COMPLETED_RUN_ID,
            runCompleted: true,
        });
    }

    it('redirects to the results of a completed run when the access token is entered', async () => {
        runApi.access.mockReturnValue(of(completedRun()));

        const result = await firstValueFrom(service.accessRun(RUN_TOKEN));

        expect(redirectTarget(result)).toBe(`/run/linear/${COMPLETED_RUN_ID}/results`);
    });

    it('redirects to the results of a completed run when the run is resumed', async () => {
        runApi.resume.mockReturnValue(of(completedRun()));

        const result = await firstValueFrom(service.resumeRun(COMPLETED_RUN_ID));

        expect(redirectTarget(result)).toBe(`/run/linear/${COMPLETED_RUN_ID}/results`);
    });

    it('lets the trainee enter a run that is not completed', async () => {
        const runInfo = new AccessTrainingRunInfo().update({ trainingRunId: 5 });
        runApi.access.mockReturnValue(of(runInfo));

        const result = await firstValueFrom(service.accessRun(RUN_TOKEN));

        expect(result).toBe(runInfo);
    });

    it('redirects to the run overview with the reason while the sandbox is missing', async () => {
        runApi.access.mockReturnValue(
            of(
                new AccessTrainingRunInfo().update({
                    waitingForSandbox: true,
                    sandboxWaitReason: SandboxWaitReasonEnum.REPLACED,
                }),
            ),
        );

        const result = await firstValueFrom(service.accessRun(RUN_TOKEN));

        expect(redirectTarget(result)).toBe('/run?sandbox=replaced');
    });

    it('names the blocking sandbox and its state in the redirect to the run overview', async () => {
        const blockingSandbox = new TraineeSandbox();
        blockingSandbox.trainingInstanceTitle = 'Web security';
        blockingSandbox.allocationStages = ['FINISHED', 'RUNNING', 'IN_QUEUE'];
        runApi.resume.mockReturnValue(
            of(
                new AccessTrainingRunInfo().update({
                    waitingForSandbox: true,
                    sandboxWaitReason: SandboxWaitReasonEnum.BLOCKED,
                    blockingSandbox,
                }),
            ),
        );

        const result = await firstValueFrom(service.resumeRun(5));

        expect(redirectTarget(result)).toBe('/run?sandbox=blocked&blockedBy=Web%20security&blockedState=building');
    });

    it('redirects to the run overview when the access fails', async () => {
        runApi.access.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 400 })));

        const result = await firstValueFrom(service.accessRun(RUN_TOKEN));
        expect(redirectTarget(result)).toBe('/run');
    });
});
