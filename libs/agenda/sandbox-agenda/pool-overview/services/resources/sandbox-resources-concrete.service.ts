import { tap } from 'rxjs/operators';
import { ResourcesApi } from '@crczp/sandbox-api';
import { Observable, ReplaySubject } from 'rxjs';
import { inject, Injectable } from '@angular/core';
import { Resources } from '@crczp/sandbox-model';
import { SandboxResourcesService } from './sandbox-resources.service';
import { withErrorTitle } from '@crczp/api-common';

@Injectable()
export class SandboxResourcesConcreteService extends SandboxResourcesService {
    private resourcesApi = inject(ResourcesApi);

    private resourcesSubject$: ReplaySubject<Resources> = new ReplaySubject();
    resources$: Observable<Resources> = this.resourcesSubject$.asObservable();

    getResources(): Observable<Resources> {
        return this.resourcesApi.getResources().pipe(
            withErrorTitle('Fetching resources'),
            tap((resource) => {
                this.resourcesSubject$.next(resource);
            })
        );
    }
}
