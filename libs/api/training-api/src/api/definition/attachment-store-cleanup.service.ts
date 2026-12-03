import { inject, Injectable } from '@angular/core';
import { SentinelAuthService, User } from '@sentinel/auth';
import { filter, Observable, pairwise } from 'rxjs';
import { AttachmentByteStore } from './attachment-byte-store.service';

/**
 * Keeps the stored attachment bytes to the signed-in user and their lifetime. From its creation on,
 * the bytes of every other user are deleted whenever a user is signed in, and the bytes of a user
 * who signs out are deleted with the sign-out.
 */
@Injectable({ providedIn: 'root' })
export class AttachmentStoreCleanup {
    private readonly store = inject(AttachmentByteStore);

    constructor() {
        const activeUser$ = inject(SentinelAuthService).activeUser$;
        activeUser$
            .pipe(filter((user) => user !== undefined))
            .subscribe(() => this.store.deleteOtherUsers().subscribe());
        activeUser$
            .pipe(
                pairwise(),
                filter((pair): pair is [User, undefined] => pair[0] !== undefined && pair[1] === undefined),
            )
            .subscribe(([signedOut]) => this.store.deleteUser(signedOut).subscribe());
    }

    /** Deletes the expired bytes of every user; completes without a value once done or failed. */
    deleteExpired(): Observable<never> {
        return this.store.deleteExpired();
    }
}
