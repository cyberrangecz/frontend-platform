import { HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Request } from '@crczp/sandbox-model';
import { Observable, zip } from 'rxjs';
import { RequestStagesService } from './request-stages.service';
import { AllocationRequestsApi } from '@crczp/sandbox-api';
import { map } from 'rxjs/operators';
import { StageAdapterMapper } from '../../model/adapters/stage-adapter-mapper';
import { StageAdapter } from '../../model/adapters/stage-adapter';
import { PortalConfig } from '@crczp/utils';

/**
 * Basic implementation of a layer between a component and an API service.
 * Can manually get stages of creation or cleanup requests, poll them and perform various operations to modify them.
 */
@Injectable()
export class AllocationStagesConcreteService extends RequestStagesService {
    private api = inject(AllocationRequestsApi);

    constructor() {
        const settings = inject(PortalConfig);

        super(settings.polling.pollingPeriodShortMs * 3);
    }

    protected callApiToGetStages(
        request: Request,
        background = false,
    ): Observable<StageAdapter[]> {
        return zip(
            this.api.getTerraformStage(request.id, background),
            this.api.getNetworkingAnsibleStage(request.id, background),
            this.api.getUserAnsibleStage(request.id, background),
        ).pipe(
            map((stages) =>
                stages.map((stage) => StageAdapterMapper.fromStage(stage)),
            ),
        );
    }

    protected onGetAllError(): void {
        this.hasErrorSubject$.next(true);
    }
}
