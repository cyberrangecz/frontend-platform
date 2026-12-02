import { DestroyRef, ElementRef, inject, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import { AttachmentDownloadQueue } from './attachment-download-queue';
import { AttachmentSource } from './attachment-source';

export type AttachmentDownloadState = 'idle' | 'loading' | 'loaded' | 'error';

/**
 * Downloads one attachment through the injected source and exposes the transfer as signals: the
 * state (idle until the download is started), the progress as a 0 to 1 fraction (null while the total is unknown) and the object URL
 * of the finished file. Created in an injection context; releases its object URL on destroy.
 */
export class AttachmentDownload {
    private readonly source = inject(AttachmentSource);
    private readonly queue = inject(AttachmentDownloadQueue);
    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    private subscription?: Subscription;
    private objectUrl?: string;

    private storedSizeBytes = 0;

    readonly state = signal<AttachmentDownloadState>('idle');
    readonly progress = signal<number | null>(null);
    readonly url = signal<string | null>(null);

    constructor(private readonly hash: () => string) {
        inject(DestroyRef).onDestroy(() => {
            this.queue.remove(this);
            this.release();
        });
    }

    /** The size of the file in bytes, as given to {@link autoStart}; 0 until then. */
    get sizeBytes(): number {
        return this.storedSizeBytes;
    }

    /** Whether the file is already at hand, so starting the download transfers nothing. */
    alreadyDownloaded(): boolean {
        return this.source.isDownloaded(this.hash());
    }

    /** Starts the download, replacing one still running. */
    start(): void {
        this.release();
        this.state.set('loading');
        this.progress.set(null);
        this.queue.started(this, this.storedSizeBytes);
        this.subscription = this.source.download(this.hash()).subscribe({
            next: (event) => {
                if (event.type === 'progress') {
                    this.progress.set(event.total ? event.loaded / event.total : null);
                    return;
                }
                if ('url' in event) {
                    this.url.set(event.url);
                } else {
                    this.objectUrl = URL.createObjectURL(event.blob);
                    this.url.set(this.objectUrl);
                }
                this.progress.set(1);
                this.state.set('loaded');
                this.queue.finished(this);
            },
            error: () => this.fail(),
            complete: () => {
                if (this.state() === 'loading') {
                    this.fail();
                }
            },
        });
    }

    /**
     * Downloads the file by itself: at once when the bytes are already at hand, otherwise in turn
     * through the shared queue. Ignored once the download has started.
     */
    autoStart(sizeBytes: number): void {
        if (this.state() !== 'idle') {
            return;
        }
        this.storedSizeBytes = sizeBytes;
        if (this.alreadyDownloaded()) {
            this.start();
            return;
        }
        this.queue.enqueue(this, this.host);
    }

    /** Starts the download again after a failure, at once and outside the queue's turn order. */
    retry(): void {
        this.start();
    }

    private fail(): void {
        this.state.set('error');
        this.queue.finished(this);
    }

    private release(): void {
        this.subscription?.unsubscribe();
        if (this.objectUrl) {
            URL.revokeObjectURL(this.objectUrl);
        }
        this.objectUrl = undefined;
        this.url.set(null);
    }
}
