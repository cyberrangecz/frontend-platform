import 'fake-indexeddb/auto';
import { createEnvironmentInjector, EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SentinelAuthService, User } from '@sentinel/auth';
import Dexie from 'dexie';
import { Blob as NodeBlob } from 'node:buffer';
import { BehaviorSubject, EMPTY, Observable, of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ATTACHMENT_DATABASE_NAME, AttachmentByteStore, StoredAttachment } from './attachment-byte-store.service';
import { AttachmentUrlCache } from './attachment-url-cache.service';

/** The signed-in user the byte store scopes its records by. */
class FakeAuthentication {
    readonly activeUser$ = new BehaviorSubject<User | undefined>({ id: 5 } as User);

    getActiveUser(): User | undefined {
        return this.activeUser$.value;
    }
}

/** A store holding nothing and answering at once. */
const emptyStore = {
    read: () => of(undefined),
    write: () => EMPTY,
    keys: () => of([]),
} as unknown as AttachmentByteStore;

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

describe('AttachmentUrlCache', () => {
    const definitionId = 7;
    let authentication: FakeAuthentication;
    let created: number;
    let revoked: string[];

    const load = (): (() => Observable<Blob>) => () => of(new Blob(['x']));

    beforeEach(async () => {
        vi.stubGlobal('Blob', NodeBlob);
        vi.stubGlobal('ArrayBuffer', (await new NodeBlob([]).arrayBuffer()).constructor);
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        authentication = new FakeAuthentication();
        created = 0;
        revoked = [];
        vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:${++created}`);
        vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => void revoked.push(url));
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        TestBed.resetTestingModule();
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    describe('in one tab', () => {
        let cache: AttachmentUrlCache;

        const resolveFile = (id = definitionId): string => {
            let url = '';
            cache.resolve(id, 'file', 'hash', load()).subscribe((value) => (url = value ?? ''));
            return url;
        };

        beforeEach(() => {
            TestBed.configureTestingModule({
                providers: [{ provide: AttachmentByteStore, useValue: emptyStore }],
            });
            cache = TestBed.inject(AttachmentUrlCache);
        });

        it('revokes the URLs when the last holder ends', () => {
            const end = cache.hold(definitionId);
            const url = resolveFile();

            end();
            expect(revoked).toEqual([]);
            vi.runAllTimers();

            expect(revoked).toEqual([url]);
            expect(cache.has(definitionId, 'file', 'hash')).toBe(false);
        });

        it('keeps the URLs while another holder lives', () => {
            const endFirst = cache.hold(definitionId);
            const endSecond = cache.hold(definitionId);
            const url = resolveFile();

            endFirst();
            vi.runAllTimers();
            expect(revoked).toEqual([]);
            expect(resolveFile()).toBe(url);

            endSecond();
            vi.runAllTimers();
            expect(revoked).toEqual([url]);
        });

        it('keeps the URLs when the next page of the definition is held before the old one ends', () => {
            const endOldPage = cache.hold(definitionId);
            const url = resolveFile();

            endOldPage();
            cache.hold(definitionId);
            vi.runAllTimers();

            expect(revoked).toEqual([]);
            expect(resolveFile()).toBe(url);
        });

        it('keeps the URLs when the next page is held after the old one ended in the same task', () => {
            const endOldPage = cache.hold(definitionId);
            const url = resolveFile();

            endOldPage();
            cache.hold(definitionId);

            expect(resolveFile()).toBe(url);
            expect(created).toBe(1);
        });

        it('downloads again after release', () => {
            cache.hold(definitionId)();
            vi.runAllTimers();
            cache.hold(definitionId);

            expect(resolveFile()).toBe('blob:1');
            expect(created).toBe(1);
        });

        it('ends a hold only once', () => {
            const end = cache.hold(definitionId);
            cache.hold(definitionId);
            resolveFile();

            end();
            end();
            vi.runAllTimers();

            expect(revoked).toEqual([]);
        });

        it('leaves another definition untouched', () => {
            const endFirst = cache.hold(definitionId);
            cache.hold(definitionId + 1);
            resolveFile(definitionId + 1);

            endFirst();
            vi.runAllTimers();

            expect(cache.has(definitionId + 1, 'file', 'hash')).toBe(true);
        });

        it('revokes a blob that arrives after its definition was released', () => {
            const url = resolveFile();

            expect(revoked).toEqual([url]);
            expect(cache.has(definitionId, 'file', 'hash')).toBe(false);
        });

        it('remembers a file without a poster while its definition is held', () => {
            const end = cache.hold(definitionId);
            expect(cache.lacksPoster(definitionId, 'hash')).toBe(false);

            cache.notePosterAbsent(definitionId, 'hash');

            expect(cache.lacksPoster(definitionId, 'hash')).toBe(true);
            expect(cache.lacksPoster(definitionId, 'other')).toBe(false);
            end();
            vi.runAllTimers();
            expect(cache.lacksPoster(definitionId, 'hash')).toBe(false);
        });

    });

    describe('over the store every tab shares', () => {
        const tabs = new Map<string, EnvironmentInjector>();

        const openTab = (id: string): AttachmentUrlCache => {
            const injector = createEnvironmentInjector(
                [AttachmentUrlCache, AttachmentByteStore],
                TestBed.inject(EnvironmentInjector),
            );
            tabs.set(id, injector);
            return injector.get(AttachmentUrlCache);
        };
        /** Ends the tab's page without releasing anything, as closing or crashing it does. */
        const closeTab = (id: string): void => {
            tabs.get(id)?.destroy();
            tabs.delete(id);
        };
        const resolveFile = (cache: AttachmentUrlCache, loader = vi.fn(load())): ReturnType<typeof vi.fn> => {
            cache.resolve(definitionId, 'file', 'hash', loader).subscribe();
            return loader;
        };
        const stored = async (): Promise<number> => (await storedRecords()).length;

        beforeEach(() => {
            TestBed.configureTestingModule({ providers: [{ provide: SentinelAuthService, useValue: authentication }] });
        });

        afterEach(async () => {
            tabs.forEach((injector) => injector.destroy());
            tabs.clear();
            if (await Dexie.exists(ATTACHMENT_DATABASE_NAME)) {
                const database = await new Dexie(ATTACHMENT_DATABASE_NAME).open();
                await database.table('attachments').clear();
                database.close();
            }
        });

        it('reuses the stored bytes after a reload without downloading', async () => {
            const first = openTab('first');
            first.hold(definitionId);
            const firstLoader = resolveFile(first);
            await vi.waitFor(() => expect(firstLoader).toHaveBeenCalledOnce());
            await vi.waitFor(async () => expect(await stored()).toBe(1));

            closeTab('first');
            const reloaded = openTab('reloaded');
            reloaded.hold(definitionId);
            const loader = resolveFile(reloaded);

            await vi.waitFor(() => expect(created).toBe(2));
            expect(loader).not.toHaveBeenCalled();
        });

        it('lets a second tab read the bytes the first one stored', async () => {
            const first = openTab('first');
            first.hold(definitionId);
            resolveFile(first);
            await vi.waitFor(async () => expect(await stored()).toBe(1));

            const second = openTab('second');
            second.hold(definitionId);

            await vi.waitFor(() => expect(second.has(definitionId, 'file', 'hash')).toBe(true));
            const secondLoader = resolveFile(second);
            await vi.waitFor(() => expect(created).toBe(2));
            expect(secondLoader).not.toHaveBeenCalled();
        });

        it("does not read another user's stored bytes", async () => {
            const first = openTab('first');
            first.hold(definitionId);
            resolveFile(first);
            await vi.waitFor(async () => expect(await stored()).toBe(1));
            closeTab('first');

            authentication.activeUser$.next({ id: 6 } as User);
            const other = openTab('other');
            other.hold(definitionId);
            const loader = resolveFile(other);

            await vi.waitFor(() => expect(loader).toHaveBeenCalledOnce());
            await vi.waitFor(async () => expect((await storedRecords()).map((record) => record.userId).sort()).toEqual(['5', '6']));
        });

        it('marks the bytes stored by a view inside a training run with the run', async () => {
            const tab = openTab('tab');
            tab.hold(definitionId, 30);
            resolveFile(tab);

            await vi.waitFor(async () => expect((await storedRecords())[0]?.runId).toBe(30));
        });

        it('still hands out the URL of downloaded bytes the storage refuses to keep', async () => {
            vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
                throw new DOMException('Quota exceeded', 'QuotaExceededError');
            });
            const tab = openTab('tab');
            tab.hold(definitionId);
            let url: string | undefined;
            tab.resolve(definitionId, 'file', 'hash', load()).subscribe((value) => (url = value));

            await vi.waitFor(() => expect(url).toBe('blob:1'));
            expect(tab.has(definitionId, 'file', 'hash')).toBe(true);
            expect(await stored()).toBe(0);
        });
    });
});
