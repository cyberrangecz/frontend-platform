import { inject, Injectable } from '@angular/core';
import { OffsetPaginationEvent } from '@crczp/utils';
import { UserApi, UserSort } from '@crczp/user-and-group-api';
import { User } from '@crczp/user-and-group-model';
import { BehaviorSubject, Observable, Subject } from 'rxjs';
import { tap } from 'rxjs/operators';
import { UserFilter } from '@crczp/user-and-group-agenda/internal';
import { OffsetPaginatedResource, withErrorTitle } from '@crczp/api-common';

/**
 * Basic implementation of a layer between a component and an API service.
 * Can manually get users assigned to resource and users/groups available to assign and perform assignment modifications.
 */
@Injectable()
export class MembersDetailService {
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
    private userApi = inject(UserApi);
    private assignedUsersSubject$: Subject<OffsetPaginatedResource<User>> =
        new Subject();
    /**
     * Subscribe to receive assigned users
     */
    assignedUsers$: Observable<OffsetPaginatedResource<User>> =
        this.assignedUsersSubject$.asObservable();

    /**
     * Gets users assigned to a resource with passed pagination and updates related observables or handles an error
     * @param resourceId id of a resource associated with requested users
     * @param pagination requested pagination
     * @param filterValue filter to be applied on users
     */
    getAssigned(
        resourceId: number,
        pagination: OffsetPaginationEvent<UserSort>,
        filterValue: string = null,
    ): Observable<OffsetPaginatedResource<User>> {
        const filter = filterValue ? [new UserFilter(filterValue)] : [];
        this.hasErrorSubject$.next(false);
        this.isLoadingAssignedSubject$.next(true);
        return this.userApi
            .getUsersInGroups([resourceId], pagination, filter)
            .pipe(
                withErrorTitle('Fetching users'),
                tap(
                    (paginatedUsers) => {
                        this.assignedUsersSubject$.next(paginatedUsers);
                        this.isLoadingAssignedSubject$.next(false);
                    },
                    () => {
                        this.isLoadingAssignedSubject$.next(false);
                        this.hasErrorSubject$.next(true);
                    },
                ),
            );
    }
}
