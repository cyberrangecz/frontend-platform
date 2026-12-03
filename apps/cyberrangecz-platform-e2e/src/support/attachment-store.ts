import type { Page } from '@playwright/test';

/** The IndexedDB database and table the application keeps downloaded attachment bytes in. */
const ATTACHMENT_STORE = { database: 'crczp-attachments', table: 'attachments' } as const;

/** How long the application keeps stored attachment bytes. */
export const STORED_ATTACHMENT_LIFETIME_MILLISECONDS = 3 * 24 * 60 * 60 * 1000;

/** One record of the attachment store, its bytes summarised. */
export interface StoredAttachmentRecord {
    readonly userId: string;
    readonly definitionId: number;
    readonly kind: 'file' | 'poster';
    readonly hash: string;
    readonly expiresAt: number;
    readonly runId?: number;
    /** Whether the record holds its bytes as an ArrayBuffer. */
    readonly holdsBytes: boolean;
    readonly size: number;
}

/** A change written straight into the attachment store, past the application. */
export type StoredAttachmentEdit =
    | { readonly action: 'expire-all' }
    | { readonly action: 'corrupt'; readonly hash: string }
    | { readonly action: 'delete'; readonly hash: string }
    | { readonly action: 'add-expired'; readonly userId: string; readonly definitionId: number; readonly hash: string };

/** Every record of the attachment store of the page's origin; none when the database does not exist. */
export function storedAttachments(page: Page): Promise<StoredAttachmentRecord[]> {
    return page.evaluate(async ({ database, table }) => {
        if (!(await indexedDB.databases()).some(({ name }) => name === database)) {
            return [];
        }
        const connection = await new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open(database);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        try {
            if (!connection.objectStoreNames.contains(table)) {
                return [];
            }
            const records = await new Promise<Record<string, unknown>[]>((resolve, reject) => {
                const request = connection.transaction(table).objectStore(table).getAll();
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
            return records.map(({ bytes, ...record }) => ({
                ...(record as Omit<StoredAttachmentRecord, 'holdsBytes' | 'size'>),
                holdsBytes: bytes instanceof ArrayBuffer,
                size: bytes instanceof ArrayBuffer ? bytes.byteLength : 0,
            }));
        } finally {
            connection.close();
        }
    }, ATTACHMENT_STORE);
}

/** The stored records of one file or poster. */
export async function storedRecordsOf(page: Page, hash: string, kind: 'file' | 'poster' = 'file'): Promise<StoredAttachmentRecord[]> {
    return (await storedAttachments(page)).filter((record) => record.hash === hash && record.kind === kind);
}

/** Writes the change into the existing attachment store of the page's origin. */
export function editStoredAttachments(page: Page, edit: StoredAttachmentEdit): Promise<void> {
    return page.evaluate(
        async ({ database, table, edit }) => {
            const connection = await new Promise<IDBDatabase>((resolve, reject) => {
                const request = indexedDB.open(database);
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
            try {
                const transaction = connection.transaction(table, 'readwrite');
                const store = transaction.objectStore(table);
                if (edit.action === 'add-expired') {
                    store.put({
                        userId: edit.userId,
                        definitionId: edit.definitionId,
                        kind: 'file',
                        hash: edit.hash,
                        bytes: new TextEncoder().encode('expired').buffer,
                        type: '',
                        expiresAt: Date.now() - 1,
                    });
                } else {
                    store.openCursor().onsuccess = (event) => {
                        const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result;
                        if (!cursor) {
                            return;
                        }
                        const record = cursor.value as { hash: string };
                        if (edit.action === 'expire-all') {
                            cursor.update({ ...record, expiresAt: Date.now() - 1 });
                        } else if (record.hash === edit.hash) {
                            if (edit.action === 'delete') {
                                cursor.delete();
                            } else {
                                cursor.update({ ...record, bytes: 'corrupted' });
                            }
                        }
                        cursor.continue();
                    };
                }
                await new Promise<void>((resolve, reject) => {
                    transaction.oncomplete = () => resolve();
                    transaction.onerror = () => reject(transaction.error);
                });
            } finally {
                connection.close();
            }
        },
        { ...ATTACHMENT_STORE, edit },
    );
}

/** Makes every later page of the page's context refuse to write attachment records, as a full storage quota does. */
export async function refuseAttachmentWrites(page: Page): Promise<void> {
    await page.addInitScript((table) => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...parameters: Parameters<IDBObjectStore['put']>) {
            if (this.name === table) {
                throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
            }
            return put.apply(this, parameters);
        };
    }, ATTACHMENT_STORE.table);
}

/** Makes every later page of the page's context fail to open the attachment database, as a browser without usable IndexedDB does. */
export async function refuseAttachmentDatabase(page: Page): Promise<void> {
    await page.addInitScript((database) => {
        const open = IDBFactory.prototype.open;
        IDBFactory.prototype.open = function (this: IDBFactory, ...parameters: Parameters<IDBFactory['open']>) {
            if (parameters[0] === database) {
                throw new DOMException('IndexedDB is unavailable.', 'UnknownError');
            }
            return open.apply(this, parameters);
        };
    }, ATTACHMENT_STORE.database);
}

/** Counts of the attachment bytes a page requested from the network. */
export interface AttachmentDownloads {
    files(hash: string): number;
    posters(hash: string): number;
}

/** Starts counting the file and poster downloads the page sends from now on. */
export function watchAttachmentDownloads(page: Page): AttachmentDownloads {
    const files = new Map<string, number>();
    const posters = new Map<string, number>();
    page.on('request', (request) => {
        const url = new URL(request.url());
        const match = /\/training-definitions\/\d+\/attachments\/([0-9a-f]{64})$/.exec(url.pathname);
        if (request.method() !== 'GET' || !match) {
            return;
        }
        const counted = url.searchParams.has('poster') ? posters : files;
        counted.set(match[1]!, (counted.get(match[1]!) ?? 0) + 1);
    });
    return {
        files: (hash) => files.get(hash) ?? 0,
        posters: (hash) => posters.get(hash) ?? 0,
    };
}
