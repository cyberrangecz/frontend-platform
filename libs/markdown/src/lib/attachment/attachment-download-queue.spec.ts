import { ApplicationRef, ElementRef, Injector, runInInjectionContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideTestPortalConfig } from '@crczp/test-utils';
import { Observable, Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AttachmentDownload } from './attachment-download';
import { AttachmentDownloadQueue, HEAVY_FILE_BYTES, LIGHT_ONLY_DOWNLOAD_SLOTS, SHARED_DOWNLOAD_SLOTS } from './attachment-download-queue';
import { AttachmentDownloadEvent, AttachmentSource } from './attachment-source';

const LIGHT = 10;
const HEAVY = HEAVY_FILE_BYTES + 1;
const TOTAL_SLOTS = SHARED_DOWNLOAD_SLOTS + LIGHT_ONLY_DOWNLOAD_SLOTS;

class FakeSource extends AttachmentSource {
    readonly started: string[] = [];
    readonly transfers = new Map<string, Subject<AttachmentDownloadEvent>>();
    held = new Set<string>();

    metadata() {
        return new Subject<undefined>();
    }
    download(hash: string): Observable<AttachmentDownloadEvent> {
        this.started.push(hash);
        const transfer = new Subject<AttachmentDownloadEvent>();
        this.transfers.set(hash, transfer);
        return transfer;
    }
    poster() {
        return new Subject<undefined>();
    }
    isPending(hash: string): boolean {
        return this.held.has(hash);
    }
    finish(hash: string): void {
        this.transfers.get(hash)?.next({ type: 'done', url: `blob:${hash}` });
    }
    fail(hash: string): void {
        this.transfers.get(hash)?.error(new Error('failed'));
    }
}

describe('attachment download queue', () => {
    let source: FakeSource;
    let container: HTMLElement;

    beforeEach(() => {
        source = new FakeSource();
        container = document.createElement('div');
        document.body.append(container);
        TestBed.configureTestingModule({
            providers: [provideTestPortalConfig(), { provide: AttachmentSource, useValue: source }],
        });
    });

    afterEach(() => {
        container.remove();
    });

    function place(position?: HTMLElement): HTMLElement {
        const element = document.createElement('div');
        if (position) {
            container.insertBefore(element, position);
        } else {
            container.append(element);
        }
        return element;
    }

    function card(hash: string, sizeBytes = LIGHT, position?: HTMLElement, element = place(position)): AttachmentDownload {
        const injector = Injector.create({
            parent: TestBed.inject(Injector),
            providers: [{ provide: ElementRef, useValue: new ElementRef(element) }],
        });
        const download = runInInjectionContext(injector, () => new AttachmentDownload(() => hash));
        download.autoStart(sizeBytes);
        return download;
    }

    function settle(): void {
        TestBed.inject(ApplicationRef).tick();
    }

    it('starts the downloads top to bottom, up to the slot count at once', () => {
        const hashes = ['a', 'b', 'c', 'd', 'e'];
        hashes.forEach((hash) => card(hash));
        settle();
        expect(source.started).toEqual(hashes.slice(0, TOTAL_SLOTS));

        source.finish('a');
        settle();
        expect(source.started).toEqual(hashes.slice(0, TOTAL_SLOTS + 1));
    });

    it('runs at most 2 heavy downloads at once and starts the next heavy one when one finishes', () => {
        const hashes = ['a', 'b', 'c', 'd'];
        hashes.forEach((hash) => card(hash, HEAVY));
        settle();
        expect(source.started).toEqual(hashes.slice(0, SHARED_DOWNLOAD_SLOTS));

        source.finish('a');
        settle();
        expect(source.started).toEqual(hashes.slice(0, SHARED_DOWNLOAD_SLOTS + 1));
    });

    it('starts a light file in the light slot while 2 heavy files run', () => {
        card('a', HEAVY);
        card('b', HEAVY);
        card('c', HEAVY);
        const light = card('d');
        card('e');
        settle();
        expect(source.started).toEqual(['a', 'b', 'd']);
        expect(light.state()).toBe('loading');
    });

    it('holds a heavy file while 2 heavy files run, even when a light slot is free', () => {
        card('a', HEAVY);
        card('b', HEAVY);
        const waiting = card('c', HEAVY);
        settle();
        expect(source.started).toEqual(['a', 'b']);
        expect(waiting.state()).toBe('idle');
    });

    it('keeps a shared slot free for a heavy file by letting light files fill the light slot first', () => {
        card('a');
        card('b', HEAVY);
        card('c');
        card('d', HEAVY);
        settle();
        expect(source.started).toEqual(['a', 'b', 'c']);

        source.finish('a');
        settle();
        expect(source.started).toEqual(['a', 'b', 'c', 'd']);
    });

    it('runs at most the slot count at once, light and heavy files together', () => {
        const sizes = [HEAVY, LIGHT, HEAVY, LIGHT, LIGHT, HEAVY];
        sizes.forEach((size, index) => card(String(index), size));
        settle();
        expect(source.started).toEqual(['0', '1', '2']);

        source.finish('0');
        settle();
        expect(source.started).toEqual(['0', '1', '2', '3']);

        source.finish('1');
        settle();
        expect(source.started).toEqual(['0', '1', '2', '3', '4']);

        source.finish('2');
        settle();
        expect(source.started).toEqual(['0', '1', '2', '3', '4', '5']);
    });

    it('frees the slot of a failed download and serves the next one at once', () => {
        const first = card('a');
        card('b');
        card('c');
        card('d');
        settle();
        expect(source.started).toEqual(['a', 'b', 'c']);

        source.fail('a');
        settle();
        expect(first.state()).toBe('error');
        expect(source.started).toEqual(['a', 'b', 'c', 'd']);
    });

    it('frees the shared slot of a failed heavy download for a waiting heavy file', () => {
        ['a', 'b', 'c'].forEach((hash) => card(hash, HEAVY));
        settle();
        expect(source.started).toEqual(['a', 'b']);

        source.fail('b');
        settle();
        expect(source.started).toEqual(['a', 'b', 'c']);
    });

    function fillSlots(): string[] {
        const hashes = ['x', 'y', 'z'];
        hashes.forEach((hash) => card(hash));
        settle();
        return hashes;
    }

    describe('with a card whose size is not known yet', () => {
        it('holds every card below it, then starts them in order once it is queued', () => {
            const queue = TestBed.inject(AttachmentDownloadQueue);
            const reserved = place();
            queue.reserve(reserved);
            ['b', 'c', 'd', 'e'].forEach((hash) => card(hash));
            settle();
            expect(source.started).toEqual([]);

            queue.release(reserved);
            card('a', LIGHT, undefined, reserved);
            settle();
            expect(source.started).toEqual(['a', 'b', 'c']);
        });

        it('frees the cards below it when it is released without being queued', () => {
            const queue = TestBed.inject(AttachmentDownloadQueue);
            const reserved = place();
            queue.reserve(reserved);
            ['b', 'c'].forEach((hash) => card(hash));
            settle();

            queue.release(reserved);
            settle();
            expect(source.started).toEqual(['b', 'c']);
        });

        it('does not hold the cards above it', () => {
            const queue = TestBed.inject(AttachmentDownloadQueue);
            card('a');
            queue.reserve(place());
            card('b');
            settle();
            expect(source.started).toEqual(['a']);
        });

        it('lets a light card below a heavy one pass while slots allow', () => {
            const queue = TestBed.inject(AttachmentDownloadQueue);
            ['a', 'b', 'c'].forEach((hash) => card(hash, HEAVY));
            card('d');
            settle();
            expect(source.started).toEqual(['a', 'b', 'd']);
            queue.reserve(place());
            card('e');
            settle();
            expect(source.started).toEqual(['a', 'b', 'd']);
        });
    });

    it('serves a card inserted above the waiting ones before them', () => {
        const running = fillSlots();
        const waiting = card('b');
        settle();
        card('top', LIGHT, container.children[running.length] as HTMLElement);
        settle();
        source.finish('x');
        settle();
        expect(source.started).toEqual([...running, 'top']);
        expect(waiting.state()).toBe('idle');
    });

    it('skips a card that was removed while waiting', () => {
        const running = fillSlots();
        const waiting = card('b');
        card('c');
        settle();
        TestBed.inject(AttachmentDownloadQueue).remove(waiting);
        source.finish('x');
        settle();
        expect(source.started).toEqual([...running, 'c']);
        expect(waiting.state()).toBe('idle');
    });

    it('starts a file that is already held at once, outside the slots, and counts it as running', () => {
        const running = fillSlots();
        source.held.add('held');
        const held = card('held');
        const waiting = card('a');
        settle();
        expect(source.started).toEqual([...running, 'held']);
        expect(held.state()).toBe('loading');

        source.finish('x');
        settle();
        expect(waiting.state()).toBe('idle');

        source.finish('y');
        settle();
        expect(source.started).toEqual([...running, 'held', 'a']);
    });

    it('starts a download started by hand at once, outside the slots, and counts it as running', () => {
        const running = fillSlots();
        const queued = card('a');
        card('b');
        settle();
        queued.start();
        expect(source.started).toEqual([...running, 'a']);

        source.finish('x');
        settle();
        expect(source.started).toEqual([...running, 'a']);

        source.finish('y');
        settle();
        expect(source.started).toEqual([...running, 'a', 'b']);
    });

    it('ends the loading state of a transfer that completes without a file and serves the next card', () => {
        const running = fillSlots();
        const next = card('a');
        settle();
        source.transfers.get('x')?.complete();
        settle();
        expect(source.started).toEqual([...running, 'a']);
        expect(next.state()).toBe('loading');
    });

    it('queues a download once however often it asks', () => {
        const first = card('a');
        first.autoStart(LIGHT);
        settle();
        source.transfers.get('a')?.complete();
        settle();
        expect(source.started).toEqual(['a']);
    });

    it('starts a failed download again at once when it is retried, while every slot is busy', () => {
        const first = card('a');
        card('b');
        card('c');
        card('d');
        settle();
        source.fail('a');
        settle();
        expect(source.started).toEqual(['a', 'b', 'c', 'd']);

        first.retry();
        expect(source.started).toEqual(['a', 'b', 'c', 'd', 'a']);
        expect(first.state()).toBe('loading');
    });
});
