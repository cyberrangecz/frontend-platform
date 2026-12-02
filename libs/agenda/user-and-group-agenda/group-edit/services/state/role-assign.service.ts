import { HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { ErrorHandlerService, OffsetPaginationEvent } from '@crczp/utils';
import { GroupApi, RoleApi, RoleSort } from '@crczp/user-and-group-api';
import { UserRole } from '@crczp/user-and-group-model';
import { BehaviorSubject, forkJoin, Observable, of } from 'rxjs';
import { catchError, switchMap, tap } from 'rxjs/operators';
import { RoleFilter } from '@crczp/user-and-group-agenda/internal';
import {
    createInfinitePaginatedResource,
    createInfinitePaginationEvent,
    OffsetPaginatedResource,
    QueryParam,
    withErrorTitle,
    withoutErrorDialog,
} from '@crczp/api-common';

/**
 * Stands in for the response of a role request that failed, so one failure neither cancels the rest
 * of the batch nor collapses its result.
 */
class FailedRequest {
    constructor(readonly error: unknown) {}
}

/**
 * Basic implementation of a layer between a component and an API service.
 * Can manually get roles assigned to a resource and roles available to assign and perform assignment modifications.
 */
@Injectable()
export class RoleAssignService {
    protected hasErrorSubject$: BehaviorSubject<boolean> = new BehaviorSubject(
        false,
    );
    /**
     * True if error was returned from API, false otherwise
     */
    hasError$: Observable<boolean> = this.hasErrorSubject$.asObservable();
    protected isLoadingAssignedSubject$ = new BehaviorSubject<boolean>(false);
    /**
     * True if service is waiting on response from API for request to get assigned users
     */
    isLoadingAssigned$: Observable<boolean> =
        this.isLoadingAssignedSubject$.asObservable();
    protected selectedRolesToAssignSubject$: BehaviorSubject<UserRole[]> =
        new BehaviorSubject([]);
    selectedRolesToAssign$: Observable<UserRole[]> =
        this.selectedRolesToAssignSubject$;
    protected selectedAssignedRolesSubject$: BehaviorSubject<UserRole[]> =
        new BehaviorSubject([]);
    selectedAssignedRoles$: Observable<UserRole[]> =
        this.selectedAssignedRolesSubject$.asObservable();
    private api = inject(GroupApi);
    private roleApi = inject(RoleApi);
    private errorHandler = inject(ErrorHandlerService);
    private assignedRolesSubject$: BehaviorSubject<
        OffsetPaginatedResource<UserRole>
    > = new BehaviorSubject(createInfinitePaginatedResource());
    /**
     * Subscribe to receive assigned roles
     */
    assignedRoles$: Observable<OffsetPaginatedResource<UserRole>> =
        this.assignedRolesSubject$.asObservable();
    private lastPagination: OffsetPaginationEvent<RoleSort>;
    private lastFilter: string;

    setSelectedRolesToAssign(roles: UserRole[]): void {
        this.selectedRolesToAssignSubject$.next(roles);
    }

    clearSelectedRolesToAssign(): void {
        this.selectedRolesToAssignSubject$.next([]);
    }

    setSelectedAssignedRoles(roles: UserRole[]): void {
        this.selectedAssignedRolesSubject$.next(roles);
    }

    clearSelectedAssignedRoles(): void {
        this.selectedAssignedRolesSubject$.next([]);
    }

    /**
     * Gets roles available to assign
     * @param filterValue filter to be applied on roles
     * @param resourceId id of a resource of which roles should be excluded from result
     * @returns roles available to assign
     */
    getAvailableToAssign(
        resourceId: number,
        filterValue: string = null,
    ): Observable<OffsetPaginatedResource<UserRole>> {
        const filter = filterValue ? [new RoleFilter(filterValue)] : [];
        return this.roleApi
            .getRolesNotInGroup(
                resourceId,
                createInfinitePaginationEvent('roleType'),
                filter,
            )
            .pipe(withErrorTitle('Fetching roles'));
    }

    /**
     * Gets roles assigned to a resource, updates related observables or handles error
     * @param resourceId id of a resource associated with requested roles
     * @param pagination requested pagination
     * @param filterValue filter to be applied on result
     */
    getAssigned(
        resourceId: number,
        pagination: OffsetPaginationEvent<RoleSort>,
        filterValue: string = null,
    ): Observable<OffsetPaginatedResource<UserRole>> {
        this.lastPagination = pagination;
        this.lastFilter = filterValue;
        const filter = filterValue
            ? [new QueryParam('roleType', filterValue)]
            : [];
        this.clearSelectedAssignedRoles();
        this.hasErrorSubject$.next(false);
        this.isLoadingAssignedSubject$.next(true);
        return this.api.getRolesOfGroup(resourceId, pagination, filter).pipe(
            withErrorTitle('Fetching roles of group-overview'),
            tap({
                next: (roles) => {
                    this.assignedRolesSubject$.next(roles);
                    this.isLoadingAssignedSubject$.next(false);
                },
                error: () => {
                    this.isLoadingAssignedSubject$.next(false);
                    this.hasErrorSubject$.next(true);
                },
            }),
        );
    }

    /**
     * Assigns (associates) roles with a resource, updates related observables or handles error
     * @param resourceId id of a resource to be associated with selected roles
     * @param roles roles to be assigned to a resource
     */
    assign(resourceId: number, roles: UserRole[]): Observable<any> {
        const roleIds = roles.map((role) => role.id);
        return this.callApiToAssign(resourceId, roleIds);
    }

    assignSelected(resourceId: number): Observable<any> {
        const roleIds = this.selectedRolesToAssignSubject$
            .getValue()
            .map((role) => role.id);
        return this.callApiToAssign(resourceId, roleIds);
    }

    /**
     * Unassigns (cancels association) roles from a resource
     * @param resourceId id of a resource which associations should be cancelled
     * @param roles roles to be unassigned from a resource
     */
    unassign(resourceId: number, roles: UserRole[]): Observable<any> {
        const roleIds = roles.map((role) => role.id);
        return this.callApiToUnassign(resourceId, roleIds);
    }

    unassignSelected(resourceId: number): Observable<any> {
        const roleIds = this.selectedAssignedRolesSubject$
            .getValue()
            .map((role) => role.id);
        return this.callApiToUnassign(resourceId, roleIds);
    }

    private callApiToAssign(resourceId: number, roleIds: number[]) {
        return this.runRoleRequests(
            resourceId,
            roleIds.map((id) => this.api.assignRole(resourceId, id)),
            'Assigning some roles failed',
            () => this.clearSelectedRolesToAssign(),
        );
    }

    private callApiToUnassign(resourceId: number, roleIds: number[]) {
        return this.runRoleRequests(
            resourceId,
            roleIds.map((id) => this.api.removeRole(resourceId, id)),
            'Unassigning some roles failed',
            () => this.clearSelectedAssignedRoles(),
        );
    }

    /**
     * Issues every role request, reports the batch with one error dialog when any request failed,
     * and reloads the assigned roles.
     * Each request absorbs its own failure, so no request is cancelled by a sibling and a partially
     * applied batch is still reflected in the reloaded table.
     *
     * @param resourceId Resource whose assigned roles are reloaded once the batch settles.
     * @param requests One request per role.
     * @param failureTitle Title of the one error dialog raised when at least one request fails.
     * @param clearSelection Empties the selection the batch was built from, invoked only when every
     * request succeeded.
     */
    private runRoleRequests(
        resourceId: number,
        requests: Observable<unknown>[],
        failureTitle: string,
        clearSelection: () => void,
    ): Observable<OffsetPaginatedResource<UserRole>> {
        return forkJoin(
            requests.map((request) =>
                request.pipe(
                    withoutErrorDialog(),
                    catchError((error) => of(new FailedRequest(error))),
                ),
            ),
        ).pipe(
            tap((results) => {
                const failure = results.find(
                    (result) => result instanceof FailedRequest,
                );
                if (failure) {
                    this.errorHandler.emitAPIError(
                        failure.error as HttpErrorResponse,
                        failureTitle,
                    );
                } else {
                    clearSelection();
                }
            }),
            switchMap(() =>
                this.getAssigned(
                    resourceId,
                    this.lastPagination,
                    this.lastFilter,
                ),
            ),
        );
    }
}
