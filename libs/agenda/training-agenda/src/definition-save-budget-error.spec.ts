import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { DefinitionTrainingMaterials } from '@crczp/training-agenda/internal';
import { LinearTrainingDefinitionApi } from '@crczp/training-api';
import { TrainingDefinitionWithLevels } from '@crczp/training-model';
import { ErrorHandlerService, NotificationService } from '@crczp/utils';
import { firstValueFrom, identity, Observable, of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TrainingDefinitionEditConcreteService } from '../definition-edit/services/state/edit/training-definition-edit-concrete.service';
import { LevelEditService } from '../definition-edit/services/state/level/level-edit.service';

vi.mock('@crczp/utils', () => ({
    ErrorHandlerService: class {},
    NotificationService: class {},
    LoadingTracker: class {
        isLoading$ = of(false);
        trackRequest<T>(request: () => Observable<T>): Observable<T> {
            return request();
        }
    },
}));
vi.mock('@crczp/api-common', () => ({ withErrorTitle: () => identity }));
vi.mock('@crczp/training-api', () => ({
    BUDGET_EXCEEDED_STATUS: 413,
    LinearTrainingDefinitionApi: class {},
}));
vi.mock('@crczp/training-model', () => ({ TrainingDefinitionWithLevels: class {} }));
vi.mock('@crczp/training-agenda/internal', () => ({ DefinitionTrainingMaterials: class {} }));
vi.mock('../definition-edit/services/level/level-edit.service', () => ({ LevelEditService: class {} }));
vi.mock('../definition-edit/services/level/new-level.factory', () => ({ createDefaultLevels: () => [] }));

function rejection(status: number): HttpErrorResponse {
    return new HttpErrorResponse({ status, error: { message: 'rejected' } });
}

describe('TrainingDefinitionEditConcreteService save failures', () => {
    const emitAPIError = vi.fn();
    const create = vi.fn<() => Observable<never>>();

    function service(): TrainingDefinitionEditConcreteService {
        const instance = TestBed.inject(TrainingDefinitionEditConcreteService);
        instance.set(null as unknown as TrainingDefinitionWithLevels);
        return instance;
    }

    beforeEach(() => {
        emitAPIError.mockReset();
        TestBed.configureTestingModule({
            providers: [
                TrainingDefinitionEditConcreteService,
                { provide: LinearTrainingDefinitionApi, useValue: { create } },
                { provide: NotificationService, useValue: { emit: vi.fn() } },
                { provide: ErrorHandlerService, useValue: { emitAPIError } },
                { provide: LevelEditService, useValue: { getLevels: () => [] } },
                {
                    provide: DefinitionTrainingMaterials,
                    useValue: {
                        loadedForSave: () => true,
                        materialsToSave: () => [],
                        pendingUploads: () => [],
                    },
                },
            ],
        });
    });

    it('shows a save rejected for exceeding the materials budget once', async () => {
        const error = rejection(413);
        create.mockReturnValue(throwError(() => error));

        await expect(firstValueFrom(service().save())).rejects.toBe(error);

        expect(emitAPIError).toHaveBeenCalledTimes(1);
        expect(emitAPIError).toHaveBeenCalledWith(error, 'Creating training definition');
    });

    it('leaves every other failure to the request error reporting', async () => {
        const error = rejection(500);
        create.mockReturnValue(throwError(() => error));

        await expect(firstValueFrom(service().save())).rejects.toBe(error);

        expect(emitAPIError).not.toHaveBeenCalled();
    });
});
