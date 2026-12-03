import { inject, Injectable, Injector } from '@angular/core';
import { DefinitionTrainingMaterials } from '@crczp/training-agenda/internal';
import { HttpErrorResponse } from '@angular/common/http';
import {
    BUDGET_EXCEEDED_STATUS,
    LinearTrainingDefinitionApi,
} from '@crczp/training-api';
import { TrainingDefinitionWithLevels } from '@crczp/training-model';
import { combineLatest, EMPTY, Observable, throwError } from 'rxjs';
import { catchError, map, tap } from 'rxjs/operators';
import { TrainingDefinitionChangeEvent } from '../../../model/events/training-definition-change-event';
import { TrainingDefinitionEditService } from './training-definition-edit.service';
import { LevelEditService } from '../level/level-edit.service';
import { createDefaultLevels } from '../level/new-level.factory';
import {
    ErrorHandlerService,
    LoadingTracker,
    NotificationService,
} from '@crczp/utils';
import { withErrorTitle } from '@crczp/api-common';

/**
 * Service handling editing of training definition and related operations.
 * Serves as a layer between component and API service
 * Subscribe to trainingDefinition$ to receive latest data updates.
 */
@Injectable()
export class TrainingDefinitionEditConcreteService extends TrainingDefinitionEditService {
    private api = inject(LinearTrainingDefinitionApi);
    private notificationService = inject(NotificationService);
    private errorHandler = inject(ErrorHandlerService);
    private levelEditService = inject(LevelEditService);
    private injector = inject(Injector);

    private loadingTracker = new LoadingTracker();
    public saving$ = this.loadingTracker.isLoading$;
    public saveDisabled$ = combineLatest([
        this.saving$,
        this.saveDisabledSubject$,
    ]).pipe(map(([loading, invalid]) => loading || invalid));

    /**
     * Sets training definition as currently edited
     * @param trainingDefinition to set as currently edited
     */
    set(trainingDefinition: TrainingDefinitionWithLevels): void {
        let td = trainingDefinition;
        this.setEditMode(td);
        if (td === null) {
            td = new TrainingDefinitionWithLevels();
        }
        this.trainingDefinitionSubject$.next(td);
        if (td.id) {
            this.materials().reload().subscribe();
        }
    }

    save(): Observable<number | null> {
        if (!this.materials().loadedForSave()) {
            return EMPTY;
        }
        return this.editModeSubject$.getValue() ? this.update() : this.create();
    }

    /**
     * Updates the validity state of the edited training definition
     * @param changeEvent training definition object and its validity
     */
    change(changeEvent: TrainingDefinitionChangeEvent): void {
        this.definitionValidSubject$.next(changeEvent.isValid);
        this.saveDisabledSubject$.next(!changeEvent.isValid);
    }

    private materials(): DefinitionTrainingMaterials {
        return this.injector.get(DefinitionTrainingMaterials);
    }

    private setEditMode(trainingDefinition: TrainingDefinitionWithLevels) {
        this.editModeSubject$.next(trainingDefinition !== null);
    }

    /**
     * Shows a save rejected for exceeding the materials budget, the one failure the request leaves
     * unreported, and passes every error on.
     */
    private reportBudgetRejection<T>(operation: string) {
        return catchError<T, Observable<never>>((error: unknown) => {
            if (
                error instanceof HttpErrorResponse &&
                error.status === BUDGET_EXCEEDED_STATUS
            ) {
                this.errorHandler.emitAPIError(error, operation);
            }
            return throwError(() => error);
        });
    }

    private update(): Observable<null> {
        const definition = this.trainingDefinitionSubject$.getValue();
        definition.levels = this.levelEditService.getLevels();
        definition.materials = this.materials().materialsToSave();
        return this.loadingTracker.trackRequest(() =>
            this.api.update(definition, this.materials().pendingUploads()).pipe(
                withErrorTitle('Saving training definition'),
                this.reportBudgetRejection('Saving training definition'),
                tap({
                    next: (saved) => {
                        this.notificationService.emit(
                            'success',
                            'Changes were saved',
                        );
                        this.onSaved(saved);
                    },
                }),
                map(() => null),
            ),
        );
    }

    private create(): Observable<number> {
        const definition = this.trainingDefinitionSubject$.getValue();
        definition.levels = definition.defaultContent
            ? createDefaultLevels()
            : [];
        definition.materials = this.materials().materialsToSave();
        return this.loadingTracker.trackRequest(() =>
            this.api.create(definition, this.materials().pendingUploads()).pipe(
                withErrorTitle('Creating training definition'),
                this.reportBudgetRejection('Creating training definition'),
                tap({
                    next: (created) => {
                        this.notificationService.emit(
                            'success',
                            'Training was created',
                        );
                        this.onSaved(created);
                    },
                }),
                map((created) => created.id),
            ),
        );
    }

    /**
     * Replaces the edited definition with the stored one, so ids of levels and their nested items and the
     * version come from the server.
     */
    private onSaved(saved: TrainingDefinitionWithLevels) {
        this.trainingDefinitionSubject$.next(saved);
        this.editModeSubject$.next(true);
        this.saveDisabledSubject$.next(true);
        this.materials().reload().subscribe();
    }
}
