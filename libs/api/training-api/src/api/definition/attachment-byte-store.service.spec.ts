import 'fake-indexeddb/auto';
import { TestBed } from '@angular/core/testing';
import { SentinelAuthService, User } from '@sentinel/auth';
import { Blob as NodeBlob } from 'node:buffer';
import { addDays } from 'date-fns';
import Dexie from 'dexie';
import { BehaviorSubject, firstValueFrom, lastValueFrom, Observable } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    ATTACHMENT_DATABASE_NAME,
    AttachmentByteStore,
    STORED_ATTACHMENT_LIFETIME_DAYS,
    StoredAttachment,
} from './attachment-byte-store.service';
import { AttachmentStoreCleanup } from './attachment-store-cleanup.service';

/** The signed-in user the store scopes its records by. */
class FakeAuthentication {
    readonly activeUser$ = new BehaviorSubject<User | undefined>(userWithId(5));

    getActiveUser(): User | undefined {
        return this.activeUser$.value;
    }

    signIn(id: number): void {
        this.activeUser$.next(userWithId(id));
    }
}

/** Every stored record, read past the store. */
async function storedRecords(): Promise<StoredAttachment[]> {
    if (!(await Dexie.exists(ATTACHMENT_DATABASE_NAME))) {
        return [];
    }
    const database = await new Dexie(ATTACHMENT_DATABASE_NAME).open();
    const records = await database.table<StoredAttachment>('attachments').toArray();
    database.close();
    return records;
}

/** Empties the store past it, leaving its connection open. */
async function clearStoredRecords(): Promise<void> {
    if (await Dexie.exists(ATTACHMENT_DATABASE_NAME)) {
        const database = await new Dexie(ATTACHMENT_DATABASE_NAME).open();
        await database.table('attachments').clear();
        database.close();
    }
}

function userWithId(id: number): User {
    return { id } as User;
}

const definitionId = 7;

describe('AttachmentByteStore', () => {
    let authentication: FakeAuthentication;
    let store: AttachmentByteStore;

    const done = (operation: Observable<unknown>): Promise<unknown> => lastValueFrom(operation, { defaultValue: undefined });
    const read = (hash = 'hash', id = definitionId): Promise<Blob | undefined> =>
        firstValueFrom(store.read(id, 'file', hash));

    beforeEach(async () => {
        vi.stubGlobal('Blob', NodeBlob);
        vi.stubGlobal('ArrayBuffer', (await new NodeBlob([]).arrayBuffer()).constructor);
        authentication = new FakeAuthentication();
        TestBed.configureTestingModule({ providers: [{ provide: SentinelAuthService, useValue: authentication }] });
        store = TestBed.inject(AttachmentByteStore);
    });

    afterEach(async () => {
        vi.unstubAllGlobals();
        TestBed.resetTestingModule();
        vi.useRealTimers();
        vi.restoreAllMocks();
        await clearStoredRecords();
    });

    it('keeps its records in the database, table and lifetime the e2e suite reads', async () => {
        await done(store.write(definitionId, 'file', 'hash', new Blob(['bytes'])));

        expect(ATTACHMENT_DATABASE_NAME).toBe('crczp-attachments');
        expect(STORED_ATTACHMENT_LIFETIME_DAYS).toBe(3);
        expect(await storedRecords()).toHaveLength(1);
    });

    it('reads back the bytes it stored for the signed-in user', async () => {
        await done(store.write(definitionId, 'file', 'hash', new Blob(['bytes'])));

        expect(await (await read())?.text()).toBe('bytes');
        expect(await firstValueFrom(store.keys(definitionId))).toEqual([{ kind: 'file', hash: 'hash' }]);
    });

    it('keeps the records apart by user, definition and kind', async () => {
        await done(store.write(definitionId, 'file', 'hash', new Blob(['file'])));
        await done(store.write(definitionId, 'poster', 'hash', new Blob(['poster'])));

        expect(await read('hash', definitionId + 1)).toBeUndefined();
        expect(await (await firstValueFrom(store.read(definitionId, 'poster', 'hash')))?.text()).toBe('poster');
        authentication.signIn(6);
        expect(await read()).toBeUndefined();
        expect(await firstValueFrom(store.keys(definitionId))).toEqual([]);
    });

    it('expires a record the stored lifetime after storing it', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const storedAt = new Date(2026, 0, 1);
        vi.setSystemTime(storedAt);
        await done(store.write(definitionId, 'file', 'hash', new Blob(['bytes'])));

        expect((await storedRecords())[0]?.expiresAt).toBe(addDays(storedAt, STORED_ATTACHMENT_LIFETIME_DAYS).getTime());
    });

    it('neither reads nor lists an expired record, and deletes it with the expired ones only', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(2026, 0, 1));
        await done(store.write(definitionId, 'file', 'old', new Blob(['old'])));
        vi.setSystemTime(new Date(2026, 0, 2));
        await done(store.write(definitionId, 'file', 'new', new Blob(['new'])));

        vi.setSystemTime(addDays(new Date(2026, 0, 1), STORED_ATTACHMENT_LIFETIME_DAYS));
        expect(await read('old')).toBeUndefined();
        expect(await firstValueFrom(store.keys(definitionId))).toEqual([{ kind: 'file', hash: 'new' }]);

        await done(store.deleteExpired());
        expect((await storedRecords()).map((record) => record.hash)).toEqual(['new']);
    });

    it("deletes the signed-in user's records of a finished run only", async () => {
        await done(store.write(definitionId, 'file', 'run', new Blob(['x']), 30));
        await done(store.write(definitionId, 'file', 'other-run', new Blob(['x']), 31));
        await done(store.write(definitionId, 'file', 'preview', new Blob(['x'])));
        authentication.signIn(6);
        await done(store.write(definitionId, 'file', 'run', new Blob(['x']), 30));
        authentication.signIn(5);

        await done(store.deleteRun(30));

        expect((await storedRecords()).map(({ userId, hash }) => `${userId}/${hash}`).sort()).toEqual([
            '5/other-run',
            '5/preview',
            '6/run',
        ]);
    });

    it('deletes the records of one user, or of every user but the signed-in one', async () => {
        await done(store.write(definitionId, 'file', 'hash', new Blob(['x'])));
        authentication.signIn(6);
        await done(store.write(definitionId, 'file', 'hash', new Blob(['x'])));
        authentication.signIn(8);
        await done(store.write(definitionId, 'file', 'hash', new Blob(['x'])));

        await done(store.deleteUser(userWithId(8)));
        expect((await storedRecords()).map((record) => record.userId).sort()).toEqual(['5', '6']);

        authentication.signIn(6);
        await done(store.deleteOtherUsers());
        expect((await storedRecords()).map((record) => record.userId)).toEqual(['6']);
    });

    it('stores nothing and completes when the storage refuses the write, as on a full quota', async () => {
        vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
        });

        await expect(done(store.write(definitionId, 'file', 'hash', new Blob(['x'])))).resolves.toBeUndefined();
        expect(await read()).toBeUndefined();
    });

    it('reads nothing from a record that holds no bytes', async () => {
        await done(store.write(definitionId, 'file', 'hash', new Blob(['x'])));
        const database = await new Dexie(ATTACHMENT_DATABASE_NAME).open();
        await database.table('attachments').toCollection().modify({ bytes: 'corrupted' });
        database.close();

        expect(await read()).toBeUndefined();
    });

    it('drops a write whose user signed out while its bytes were being read', async () => {
        const slowBlob = new Blob(['x']);
        const pending = done(store.write(definitionId, 'file', 'hash', slowBlob));
        authentication.activeUser$.next(undefined);
        await pending;
        authentication.signIn(5);

        expect(await storedRecords()).toEqual([]);
    });

    it('drops a write for a run deleted while its bytes were being read', async () => {
        const pending = done(store.write(definitionId, 'file', 'run', new Blob(['x']), 30));
        await done(store.deleteRun(30));
        await pending;

        expect(await storedRecords()).toEqual([]);
    });

    it('neither reads nor stores without a signed-in user', async () => {
        authentication.activeUser$.next(undefined);

        await done(store.write(definitionId, 'file', 'hash', new Blob(['x'])));

        expect(await read()).toBeUndefined();
        expect(await storedRecords()).toEqual([]);
    });
});

describe('AttachmentStoreCleanup', () => {
    let authentication: FakeAuthentication;
    let store: AttachmentByteStore;

    const storedUsers = async (): Promise<string[]> => (await storedRecords()).map((record) => record.userId).sort();
    const storeFor = async (userId: number): Promise<void> => {
        authentication.signIn(userId);
        await lastValueFrom(store.write(definitionId, 'file', 'hash', new Blob(['x'])), { defaultValue: undefined });
    };

    beforeEach(async () => {
        vi.stubGlobal('Blob', NodeBlob);
        vi.stubGlobal('ArrayBuffer', (await new NodeBlob([]).arrayBuffer()).constructor);
        authentication = new FakeAuthentication();
        TestBed.configureTestingModule({ providers: [{ provide: SentinelAuthService, useValue: authentication }] });
        store = TestBed.inject(AttachmentByteStore);
        await storeFor(6);
        await storeFor(5);
    });

    afterEach(async () => {
        vi.unstubAllGlobals();
        TestBed.resetTestingModule();
        await clearStoredRecords();
    });

    it("deletes every other user's records once a user is signed in", async () => {
        TestBed.inject(AttachmentStoreCleanup);

        await vi.waitFor(async () => expect(await storedUsers()).toEqual(['5']));
    });

    it("deletes the user's records when the user signs out", async () => {
        TestBed.inject(AttachmentStoreCleanup);
        await vi.waitFor(async () => expect(await storedUsers()).toEqual(['5']));

        authentication.activeUser$.next(undefined);

        await vi.waitFor(async () => expect(await storedUsers()).toEqual([]));
    });
});
