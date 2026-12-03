import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TrainingAttachmentApi } from '@crczp/training-api';
import { AttachmentSummary, AttachmentUploadEvent } from '@crczp/training-model';
import { defer, finalize, firstValueFrom, NEVER, Observable, of, Subject, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { DefinitionLevelTexts, DefinitionTrainingMaterials } from '../internal/attachments/definition-training-materials';

vi.mock('@crczp/markdown', async () => ({
    // eslint-disable-next-line @nx/enforce-module-boundaries
    ...(await import('../../../markdown/src/lib/attachment/pending-materials')),
    // eslint-disable-next-line @nx/enforce-module-boundaries
    ...(await import('../../../markdown/src/lib/attachment/training-materials')),
    // eslint-disable-next-line @nx/enforce-module-boundaries
    ...(await import('../../../markdown/src/lib/model/attachment-references')),
}));

const DEFINITION_ID = 7;

function summaryOf(hash: string, fileName: string, sizeBytes: number): AttachmentSummary {
    return { hash, fileName, mediaType: 'text/plain', sizeBytes, hasPoster: false };
}

function levelTexts(): DefinitionLevelTexts {
    return { texts: signal([]), rewrite: vi.fn() };
}

interface Harness {
    materials: DefinitionTrainingMaterials;
    link: ReturnType<typeof vi.fn>;
    upload: ReturnType<typeof vi.fn>;
}

function harness(
    link: (hash: string, fileName: string) => Observable<AttachmentSummary | undefined>,
    upload: () => Observable<AttachmentUploadEvent> = () => NEVER,
    definitionId: () => number | undefined = () => DEFINITION_ID,
): Harness {
    const linkSpy = vi.fn((_id: number, hash: string, fileName: string) => link(hash, fileName));
    const uploadSpy = vi.fn(() => upload());
    const api = { link: linkSpy, upload: uploadSpy } as unknown as TrainingAttachmentApi;
    return { materials: new DefinitionTrainingMaterials(api, levelTexts(), definitionId), link: linkSpy, upload: uploadSpy };
}

async function pick(materials: DefinitionTrainingMaterials, name = 'notes.txt', content = 'hello'): Promise<string> {
    const { hash } = await firstValueFrom(materials.add(new File([content], name, { type: 'text/plain' })));
    return hash;
}

describe('DefinitionTrainingMaterials uploads on pick', () => {
    it('links a known hash without sending bytes', async () => {
        const { materials, upload } = harness((hash, fileName) => of(summaryOf(hash, fileName, 5)));
        const hash = await pick(materials);

        expect(upload).not.toHaveBeenCalled();
        expect(materials.pending.list()).toEqual([]);
        expect(materials.materials().map((material) => material.hash)).toEqual([hash]);
        expect(materials.transfersSettled()).toBe(true);
    });

    it('sends the hash first and uploads the bytes when the server holds no file', async () => {
        const events = new Subject<AttachmentUploadEvent>();
        const { materials, link, upload } = harness(() => of(undefined), () => events);
        const hash = await pick(materials);

        expect(link).toHaveBeenCalledWith(DEFINITION_ID, hash, 'notes.txt');
        expect(upload).toHaveBeenCalledTimes(1);
        expect(materials.transfers().get(hash)).toEqual({ status: 'uploading', progress: null });
        expect(materials.transfersSettled()).toBe(false);

        events.next({ type: 'progress', loaded: 1, total: 4 });
        expect(materials.transfers().get(hash)).toEqual({ status: 'uploading', progress: 0.25 });

        events.next({ type: 'done', summary: summaryOf(hash, 'notes.txt', 5) });
        expect(materials.transfersSettled()).toBe(true);
        expect(materials.pending.list()).toEqual([]);
        expect(materials.pendingUploads()).toEqual([]);
        expect(materials.materialsToSave().map((material) => material.hash)).toEqual([hash]);
    });

    it('uploads the bytes of one file at most once', async () => {
        const { materials, link, upload } = harness(() => of(undefined));
        await pick(materials);
        await pick(materials);

        expect(link).toHaveBeenCalledTimes(1);
        expect(upload).toHaveBeenCalledTimes(1);
    });

    it('keeps a failed upload pending, reports it and starts it again on retry', async () => {
        let attempt = 0;
        const { materials, upload } = harness(
            () => of(undefined),
            () => (attempt++ === 0 ? throwError(() => new HttpErrorResponse({ status: 413 })) : NEVER),
        );
        const hash = await pick(materials);

        expect(materials.transfers().get(hash)).toEqual({ status: 'failed', message: 'Over the materials budget.' });
        expect(materials.transfersSettled()).toBe(false);
        expect(materials.hasUnsavedChanges()).toBe(true);

        materials.retry(hash);
        expect(upload).toHaveBeenCalledTimes(2);
        expect(materials.transfers().get(hash)?.status).toBe('uploading');
    });

    it('reports a released definition when the link answers 409', async () => {
        const { materials } = harness(() => throwError(() => new HttpErrorResponse({ status: 409 })));
        const hash = await pick(materials);

        expect(materials.transfers().get(hash)).toEqual({
            status: 'failed',
            message: 'The definition is released or used by an instance.',
        });
    });

    it('settles the gate when a failed file is removed', async () => {
        const { materials } = harness(() => throwError(() => new HttpErrorResponse({ status: 500 })));
        const hash = await pick(materials);

        materials.remove(hash);

        expect(materials.transfersSettled()).toBe(true);
        expect(materials.materials()).toEqual([]);
    });

    it('stays unsaved after an upload finishes so the save still runs', async () => {
        const { materials } = harness((hash, fileName) => of(summaryOf(hash, fileName, 5)));
        await pick(materials);

        expect(materials.hasUnsavedChanges()).toBe(true);
    });

    it('sends nothing before the definition has an id and keeps the file for the multipart save', async () => {
        const { materials, link } = harness(() => of(undefined), () => NEVER, () => undefined);
        const hash = await pick(materials);

        expect(link).not.toHaveBeenCalled();
        expect(materials.transfersSettled()).toBe(true);
        expect(materials.pendingUploads().map((upload) => upload.hash)).toEqual([hash]);
    });
});

describe('DefinitionTrainingMaterials upload queue', () => {
    const FILE_COUNT = 5;

    interface QueueHarness {
        materials: DefinitionTrainingMaterials;
        started: string[];
        uploads: Map<string, Subject<AttachmentUploadEvent>>;
        inFlight: () => number;
    }

    function queueHarness(): QueueHarness {
        const started: string[] = [];
        const uploads = new Map<string, Subject<AttachmentUploadEvent>>();
        let active = 0;
        const api = {
            link: vi.fn(() => of(undefined)),
            upload: vi.fn((_id: number, { file }: { file: File }) =>
                defer(() => {
                    started.push(file.name);
                    active++;
                    const events = new Subject<AttachmentUploadEvent>();
                    uploads.set(file.name, events);
                    return events.pipe(finalize(() => active--));
                }),
            ),
        } as unknown as TrainingAttachmentApi;
        return { materials: new DefinitionTrainingMaterials(api, levelTexts(), () => DEFINITION_ID), started, uploads, inFlight: () => active };
    }

    async function pickAll(materials: DefinitionTrainingMaterials): Promise<string[]> {
        const hashes: string[] = [];
        for (let index = 0; index < FILE_COUNT; index++) {
            hashes.push(await pick(materials, `file-${index}.txt`, `content ${index}`));
        }
        return hashes;
    }

    function finish(harnessState: QueueHarness, hash: string, name: string): void {
        harnessState.uploads.get(name)?.next({ type: 'done', summary: summaryOf(hash, name, 9) });
    }

    it('starts uploads in pick order, three at a time', async () => {
        const state = queueHarness();
        await pickAll(state.materials);

        expect(state.started).toEqual(['file-0.txt', 'file-1.txt', 'file-2.txt']);
        expect(state.inFlight()).toBe(3);
    });

    it('starts the next file when one finishes and never exceeds three in flight', async () => {
        const state = queueHarness();
        const hashes = await pickAll(state.materials);

        finish(state, hashes[1], 'file-1.txt');
        expect(state.started).toEqual(['file-0.txt', 'file-1.txt', 'file-2.txt', 'file-3.txt']);
        expect(state.inFlight()).toBe(3);

        finish(state, hashes[0], 'file-0.txt');
        expect(state.started.at(-1)).toBe('file-4.txt');
        expect(state.inFlight()).toBe(3);
    });

    it('lets a failed upload free its slot without blocking the rest', async () => {
        const state = queueHarness();
        const hashes = await pickAll(state.materials);

        state.uploads.get('file-0.txt')?.error(new HttpErrorResponse({ status: 500 }));

        expect(state.materials.transfers().get(hashes[0])).toEqual({ status: 'failed', message: 'The upload failed.' });
        expect(state.started).toContain('file-3.txt');
        expect(state.inFlight()).toBe(3);
    });

    it('queues a retried file again and starts it when a slot is free', async () => {
        const state = queueHarness();
        const hashes = await pickAll(state.materials);
        state.uploads.get('file-0.txt')?.error(new HttpErrorResponse({ status: 500 }));

        state.materials.retry(hashes[0]);
        expect(state.started.filter((name) => name === 'file-0.txt')).toHaveLength(1);
        expect(state.materials.transfers().get(hashes[0])?.status).toBe('uploading');

        finish(state, hashes[1], 'file-1.txt');
        expect(state.started.at(-1)).toBe('file-4.txt');
        finish(state, hashes[2], 'file-2.txt');
        expect(state.started.filter((name) => name === 'file-0.txt')).toHaveLength(2);
        expect(state.inFlight()).toBe(3);
    });

    it('skips a queued file removed before its turn', async () => {
        const state = queueHarness();
        const hashes = await pickAll(state.materials);

        state.materials.remove(hashes[3]);
        finish(state, hashes[0], 'file-0.txt');

        expect(state.started).not.toContain('file-3.txt');
        expect(state.started).toContain('file-4.txt');
    });
});

describe('DefinitionTrainingMaterials load gate', () => {
    function materialsListing(list: () => Observable<{ materials: AttachmentSummary[]; budgetBytes: number }>): DefinitionTrainingMaterials {
        const api = { list: vi.fn(list) } as unknown as TrainingAttachmentApi;
        return new DefinitionTrainingMaterials(api, levelTexts(), () => DEFINITION_ID);
    }

    it('blocks a save until the first load succeeds', () => {
        const materials = materialsListing(() => of({ materials: [], budgetBytes: 100 }));
        expect(materials.loadedForSave()).toBe(false);

        materials.reload().subscribe();

        expect(materials.loadStatus()).toBe('loaded');
        expect(materials.loadedForSave()).toBe(true);
    });

    it('keeps a save blocked after a failed load and allows it after a retry succeeds', () => {
        let attempt = 0;
        const materials = materialsListing(() =>
            attempt++ === 0 ? throwError(() => new HttpErrorResponse({ status: 500 })) : of({ materials: [], budgetBytes: 100 }),
        );

        materials.reload().subscribe();
        expect(materials.loadStatus()).toBe('failed');
        expect(materials.loadedForSave()).toBe(false);

        materials.reload().subscribe();
        expect(materials.loadedForSave()).toBe(true);
    });

    it('refuses a file larger than the whole budget before reading it', async () => {
        const materials = materialsListing(() => of({ materials: [], budgetBytes: 3 }));
        materials.reload().subscribe();
        const file = new File(['hello'], 'notes.txt', { type: 'text/plain' });
        const read = vi.spyOn(file, 'arrayBuffer');

        await expect(firstValueFrom(materials.add(file))).rejects.toThrow();
        expect(read).not.toHaveBeenCalled();
    });
});
