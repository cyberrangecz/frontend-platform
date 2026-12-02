import { ChangeDetectionStrategy, Component, computed, effect, input, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { AttachmentDownload } from '../attachment/attachment-download';
import { AttachmentPoster, posterHashOf } from '../attachment/attachment-poster';
import { AttachmentMetadata } from '../attachment/attachment-source';
import { aspectRatioOf, imageSizeLimits, shownWidthOf } from './media-size-limits';
import { ProgressRingComponent } from './progress-ring.component';
import { RetryButtonComponent } from './retry-button.component';
import { reportSizableCard, SizableCard } from './sizable-card-slot';

/**
 * An image attachment. It reserves its saved or stored width and its stored height before the
 * download and shows the stored thumbnail, when the file has one, until the full image replaces
 * it. The file downloads by itself; while a transfer runs, a progress ring circles a circle at the
 * centre of the frame, and after a failure that place holds a retry button. Once the file has
 * arrived, the image is drawn inline, so an animated image starts from its first frame then. The
 * host carries the state (idle, loading, loaded, error) as a class and a data attribute, and the
 * progress as a custom property.
 */
@Component({
    selector: 'crczp-image-media',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatIconModule, ProgressRingComponent, RetryButtonComponent],
    templateUrl: './image-media.component.html',
    styleUrl: './image-media.component.scss',
    host: {
        '[class]': '"image-media--" + download.state()',
        '[attr.data-state]': 'download.state()',
        '[style.--image-media-progress]': 'download.progress()',
    },
})
export class ImageMediaComponent implements SizableCard {
    readonly metadata = input.required<AttachmentMetadata>();
    readonly label = input('');
    /** Saved maximum display width in CSS px, brought into the size limits; the stored width applies when unset. */
    readonly maxWidth = input<number>();

    private readonly metadataSize = computed(() => this.metadata().size);
    protected readonly download = new AttachmentDownload(() => this.metadata().hash);
    protected readonly poster = new AttachmentPoster(() => posterHashOf(this.metadata()));
    protected readonly aspectRatio = computed(() => aspectRatioOf(this.metadata()));

    private readonly naturalWidth = signal<number | null>(null);
    /** The widths the card may be shown at. */
    readonly sizeLimits = computed(() => imageSizeLimits(this.metadata()));
    /** The width the frame is given: the saved or stored one, or the loaded picture's own when no dimensions are stored; null while unknown. */
    readonly shownWidth = computed(() => shownWidthOf(this.maxWidth(), this.metadata(), this.sizeLimits()) ?? this.naturalWidth());

    /** The downloaded file whose inline image has loaded over the thumbnail. */
    private readonly revealedUrl = signal<string | null>(null);
    protected readonly thumbnailShown = computed(() => {
        const url = this.download.url();
        return this.download.state() !== 'error' && !!this.poster.url() && !(url && this.revealedUrl() === url);
    });

    constructor() {
        reportSizableCard(this);
        effect(() => {
            const size = this.metadataSize();
            untracked(() => this.download.autoStart(size));
        });
    }

    protected pictureLoaded(picture: HTMLImageElement): void {
        this.naturalWidth.set(picture.naturalWidth || null);
        this.revealedUrl.set(this.download.url());
    }
}
