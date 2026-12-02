import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { createInfinitePaginatedResource } from '@crczp/api-common';
import { GroupApi, RoleApi } from '@crczp/user-and-group-api';
import { ErrorHandlerService } from '@crczp/utils';
import { firstValueFrom, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { RoleAssignService } from '../group-edit/services/state/role-assign.service';

vi.mock('@crczp/user-and-group-agenda/internal', () => ({ RoleFilter: class {} }));
vi.mock('@crczp/user-and-group-api', () => ({ GroupApi: class {}, RoleApi: class {} }));

function configure(assignRole: () => unknown) {
    const emitAPIError = vi.fn();
    TestBed.configureTestingModule({
        providers: [
            RoleAssignService,
            { provide: ErrorHandlerService, useValue: { emitAPIError } },
            { provide: RoleApi, useValue: {} },
            {
                provide: GroupApi,
                useValue: {
                    assignRole,
                    getRolesOfGroup: () => of(createInfinitePaginatedResource()),
                },
            },
        ],
    });
    return { service: TestBed.inject(RoleAssignService), emitAPIError };
}

describe('Role assignment errors', () => {
    it('raises one dialog for a batch in which several requests fail', async () => {
        const failure = new HttpErrorResponse({ status: 403 });
        const { service, emitAPIError } = configure(() => throwError(() => failure));

        await firstValueFrom(service.assign(1, [{ id: 1 }, { id: 2 }, { id: 3 }] as never));

        expect(emitAPIError).toHaveBeenCalledTimes(1);
        expect(emitAPIError).toHaveBeenCalledWith(failure, 'Assigning some roles failed');
    });

    it('raises no dialog when every request succeeds', async () => {
        const { service, emitAPIError } = configure(() => of(null));

        await firstValueFrom(service.assign(1, [{ id: 1 }, { id: 2 }] as never));

        expect(emitAPIError).not.toHaveBeenCalled();
    });
});
