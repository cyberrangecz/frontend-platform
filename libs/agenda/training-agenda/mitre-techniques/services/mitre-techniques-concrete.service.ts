import { inject, Injectable } from '@angular/core';
import { MitreTechniquesApi } from '@crczp/training-api';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { MitreTechniquesOverviewService } from './mitre-techniques.service';
import { withErrorTitle } from '@crczp/api-common';

@Injectable()
export class MitreTechniquesOverviewConcreteService extends MitreTechniquesOverviewService {
    private mitreTechniquesApi = inject(MitreTechniquesApi);

    getMitreTechniques(played: boolean): Observable<string> {
        this.hasErrorSubject$.next(false);
        return this.mitreTechniquesApi.getMitreTechniques(played).pipe(
            withErrorTitle('Fetching mitre techniques'),
            tap(
                (resource) => {
                    this.resourceSubject$.next(resource);
                },
                () => {
                    this.hasErrorSubject$.next(true);
                }
            )
        );
    }
}
