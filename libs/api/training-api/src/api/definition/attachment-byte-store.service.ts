import { inject, Injectable } from '@angular/core';
import { SentinelAuthService, User } from '@sentinel/auth';
import { addDays } from 'date-fns';
import Dexie, { type Table } from 'dexie';
import { catchError, defer, EMPTY, from, map, Observable, of, switchMap } from 'rxjs';

export type AttachmentKind = 'file' | 'poster';

/** How long stored bytes are kept after they are stored. */
export const STORED_ATTACHMENT_LIFETIME_DAYS = 3;

/** The name of the IndexedDB database holding the attachment bytes. */
export const ATTACHMENT_DATABASE_NAME = 'crczp-attachments';

/** One stored file or poster of a definition, kept for one user. */
export interface StoredAttachment {
    userId: string;
    definitionId: number;
    kind: AttachmentKind;
    hash: string;
    bytes: ArrayBuffer;
    /** The MIME type of the stored file; empty when it has none. */
    type: string;
    /** Epoch milliseconds after which the record is no longer read and is deleted by the clean-up. */
    expiresAt: number;
    /** The training run the bytes were shown in, absent outside a run. */
    runId?: number;
}

type StoredAttachmentKey = [userId: string, definitionId: number, kind: AttachmentKind, hash: string];

class AttachmentDatabase extends Dexie {
    declare readonly attachments: Table<StoredAttachment, StoredAttachmentKey>;

    constructor() {
        super(ATTACHMENT_DATABASE_NAME);
        this.version(1).stores({
            attachments: '[userId+definitionId+kind+hash], expiresAt, userId, [userId+definitionId], [userId+runId]',
        });
    }
}

/**
 * Attachment bytes kept in IndexedDB, which every tab of the origin shares, per signed-in user and
 * definition. Expired records are never read. Without a signed-in user, and with a storage that
 * fails or is unavailable (a full quota included), reads come back empty and writes and deletions
 * are left undone.
 */
@Injectable({ providedIn: 'root' })
export class AttachmentByteStore {
    private readonly authentication = inject(SentinelAuthService);
    private readonly database = new AttachmentDatabase();
    private readonly finishedRunIds = new Set<number>();

    /** The stored bytes; undefined when none are stored, they expired, or the record holds no bytes. */
    read(definitionId: number, kind: AttachmentKind, hash: string): Observable<Blob | undefined> {
        return this.withUser(
            (userId) => this.database.attachments.get([userId, definitionId, kind, hash]),
            undefined,
        ).pipe(
            map((record) =>
                record?.bytes instanceof ArrayBuffer && record.expiresAt > Date.now()
                    ? new Blob([record.bytes], { type: record.type })
                    : undefined,
            ),
        );
    }

    /**
     * Stores the blob's bytes and MIME type for the signed-in user, expiring them after the stored lifetime; bytes shown
     * in a training run are marked with it. A write whose user signed out, or whose run was deleted, before the bytes
     * were read is dropped. Completes without a value once written, dropped or failed.
     */
    write(definitionId: number, kind: AttachmentKind, hash: string, blob: Blob, runId?: number): Observable<never> {
        return this.withUser(
            async (userId) => {
                const bytes = await blob.arrayBuffer();
                if (this.activeUserId() !== userId || (runId !== undefined && this.finishedRunIds.has(runId))) {
                    return;
                }
                await this.database.attachments.put({
                    userId,
                    definitionId,
                    kind,
                    hash,
                    bytes,
                    type: blob.type,
                    expiresAt: addDays(Date.now(), STORED_ATTACHMENT_LIFETIME_DAYS).getTime(),
                    ...(runId !== undefined && { runId }),
                });
            },
            undefined,
        ).pipe(switchMap(() => EMPTY));
    }

    /** The kinds and hashes of the readable, unexpired bytes stored for the definition. */
    keys(definitionId: number): Observable<Pick<StoredAttachment, 'kind' | 'hash'>[]> {
        return this.withUser((userId) => {
            const now = Date.now();
            return this.database.attachments
                .where('[userId+definitionId]')
                .equals([userId, definitionId])
                .filter((record) => record.bytes instanceof ArrayBuffer && record.expiresAt > now)
                .toArray((records) => records.map(({ kind, hash }) => ({ kind, hash })));
        }, []);
    }

    /** Deletes the expired bytes of every user; completes without a value once done or failed. */
    deleteExpired(): Observable<never> {
        return this.deleteWith(() => this.database.attachments.where('expiresAt').belowOrEqual(Date.now()).delete());
    }

    /**
     * Deletes the bytes the signed-in user was shown in the run and drops later writes for it; completes without a
     * value once done or failed.
     */
    deleteRun(runId: number): Observable<never> {
        return this.deleteWith(() => {
            this.finishedRunIds.add(runId);
            const userId = this.activeUserId();
            return userId === undefined
                ? undefined
                : this.database.attachments.where('[userId+runId]').equals([userId, runId]).delete();
        });
    }

    /** Deletes the bytes of the user; completes without a value once done or failed. */
    deleteUser(user: User): Observable<never> {
        return this.deleteWith(() =>
            user.id === undefined ? undefined : this.database.attachments.where('userId').equals(String(user.id)).delete(),
        );
    }

    /** Deletes the bytes of every user except the signed-in one; completes without a value once done or failed. */
    deleteOtherUsers(): Observable<never> {
        return this.deleteWith(() => {
            const userId = this.activeUserId();
            return userId === undefined ? undefined : this.database.attachments.where('userId').notEqual(userId).delete();
        });
    }

    private withUser<TResult>(query: (userId: string) => PromiseLike<TResult>, fallback: TResult): Observable<TResult> {
        return defer(() => {
            const userId = this.activeUserId();
            return userId === undefined ? of(fallback) : from(query(userId));
        }).pipe(catchError(() => of(fallback)));
    }

    private deleteWith(deletion: () => PromiseLike<unknown> | undefined): Observable<never> {
        return defer(() => from(deletion() ?? Promise.resolve())).pipe(
            switchMap(() => EMPTY),
            catchError(() => EMPTY),
        );
    }

    private activeUserId(): string | undefined {
        const userId = this.authentication.getActiveUser()?.id;
        return userId === undefined ? undefined : String(userId);
    }
}
