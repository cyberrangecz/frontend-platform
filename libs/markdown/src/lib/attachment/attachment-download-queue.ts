import { effect, Injectable, signal, untracked } from '@angular/core';
import { AttachmentDownload } from './attachment-download';

/** Size above which a file counts as heavy, in bytes. */
export const HEAVY_FILE_BYTES = 5 * 1024 * 1024;

/** Download slots that take any file, light or heavy; also the most heavy downloads that run at once. */
export const SHARED_DOWNLOAD_SLOTS = 2;

/** Download slots that take light files only. */
export const LIGHT_ONLY_DOWNLOAD_SLOTS = 1;

interface QueuedDownload {
    readonly download: AttachmentDownload;
    readonly element: HTMLElement;
}

type Turn = QueuedDownload | { readonly element: HTMLElement };

interface RunningDownload {
    readonly heavy: boolean;
}

/**
 * Runs the automatic attachment downloads from the cards in document order, top to bottom, in
 * {@link SHARED_DOWNLOAD_SLOTS} shared slots, which take any file, and {@link LIGHT_ONLY_DOWNLOAD_SLOTS}
 * light-only slots. A file is heavy above {@link HEAVY_FILE_BYTES}, light otherwise. A download
 * starts only when a slot is free; a heavy file that finds every shared slot busy is passed over,
 * so the next light file in document order may take a free light-only slot, and the heavy file
 * takes the first shared slot that frees up. A download that fails or finishes frees its slot.
 * A download started by hand starts at once and counts as running, so it holds a slot the queue
 * cannot use, but it never waits for one. Waiting entries are ordered by their current position in
 * the document each time a turn comes, so adding, removing and reordering cards changes the order
 * of the waiting ones. A card whose file size is not known yet reserves its place; no entry below
 * a reservation starts, since the reserved file may be light and would then go first.
 */
@Injectable({ providedIn: 'root' })
export class AttachmentDownloadQueue {
    private readonly waiting = signal<readonly QueuedDownload[]>([]);
    private readonly unsized = signal<readonly HTMLElement[]>([]);
    private readonly running = new Map<AttachmentDownload, RunningDownload>();

    constructor() {
        effect(() => {
            this.waiting();
            this.unsized();
            untracked(() => this.advance());
        });
    }

    /** Holds the place of a card, given by its element, whose file size is not known yet; it blocks every entry below it. */
    reserve(card: HTMLElement): void {
        this.unsized.update((cards) => (cards.includes(card) ? cards : [...cards, card]));
    }

    /** Gives up the place held for a card, whether its download was queued or the card needs none. */
    release(card: HTMLElement): void {
        this.unsized.update((cards) => cards.filter((reserved) => reserved !== card));
    }

    /** Adds a download that starts by itself when its turn comes. */
    enqueue(download: AttachmentDownload, element: HTMLElement): void {
        this.waiting.update((entries) => (entries.some((entry) => entry.download === download) ? entries : [...entries, { download, element }]));
    }

    /** Records a download that has started, whether the queue or a click started it; it leaves the waiting ones. */
    started(download: AttachmentDownload, sizeBytes: number): void {
        this.running.set(download, { heavy: isHeavy(sizeBytes) });
        this.waiting.update((entries) => entries.filter((entry) => entry.download !== download));
    }

    /** Records that a download has finished or failed, which frees its place for the next one. */
    finished(download: AttachmentDownload): void {
        if (this.running.delete(download)) {
            this.advance();
        }
    }

    /** Takes a download out of the queue, whether it waits, runs or is done. */
    remove(download: AttachmentDownload): void {
        this.waiting.update((entries) => entries.filter((entry) => entry.download !== download));
        this.finished(download);
    }

    private advance(): void {
        const turns: Turn[] = [...this.waiting(), ...this.unsized().map((element) => ({ element }))].sort(({ element: first }, { element: second }) =>
            documentOrder(first, second),
        );
        const firstReservation = turns.findIndex((turn) => !('download' in turn));
        const next = (firstReservation < 0 ? turns : turns.slice(0, firstReservation)).find(
            (turn): turn is QueuedDownload => 'download' in turn && this.hasFreeSlot(turn.download),
        );
        if (next) {
            next.download.start();
            this.advance();
        }
    }

    private hasFreeSlot(download: AttachmentDownload): boolean {
        const running = [...this.running.values()];
        if (running.length >= SHARED_DOWNLOAD_SLOTS + LIGHT_ONLY_DOWNLOAD_SLOTS) {
            return false;
        }
        return !isHeavy(download.sizeBytes) || running.filter(({ heavy }) => heavy).length < SHARED_DOWNLOAD_SLOTS;
    }
}

function isHeavy(sizeBytes: number): boolean {
    return sizeBytes > HEAVY_FILE_BYTES;
}

function documentOrder(first: HTMLElement, second: HTMLElement): number {
    if (first === second) {
        return 0;
    }
    return first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
}
