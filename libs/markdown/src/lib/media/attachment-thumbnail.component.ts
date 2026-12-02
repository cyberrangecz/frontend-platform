import { ChangeDetectionStrategy, Component, computed, effect, input, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { ATTACHMENT_KIND_ICONS, attachmentKindOf } from '../attachment/attachment-kind';
import { AttachmentDownload } from '../attachment/attachment-download';
import { AttachmentPoster, posterHashOf } from '../attachment/attachment-poster';
import { AttachmentMetadata } from '../attachment/attachment-source';

/**
 * A small picture of a stored file: the poster of an image or a video; the image itself, scaled
 * down, when an image has no poster; or else the icon of its kind.
 */
@Component({
    selector: 'crczp-attachment-thumbnail',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatIconModule],
    templateUrl: './attachment-thumbnail.component.html',
    styleUrl: './attachment-thumbnail.component.scss',
})
export class AttachmentThumbnailComponent {
    readonly metadata = input.required<AttachmentMetadata>();

    private readonly kind = computed(() => attachmentKindOf(this.metadata()));
    private readonly poster = new AttachmentPoster(() => {
        const kind = this.kind();
        return kind === 'video' || kind === 'image' ? posterHashOf(this.metadata()) : undefined;
    });
    private readonly download = new AttachmentDownload(() => this.metadata().hash);
    private readonly showsImageFile = computed(() => this.kind() === 'image' && this.metadata().hasPoster === false);

    protected readonly icon = computed(() => ATTACHMENT_KIND_ICONS[this.kind()]);
    protected readonly pictureUrl = computed(() => this.poster.url() ?? (this.showsImageFile() ? this.download.url() : null));

    constructor() {
        effect(() => {
            if (this.showsImageFile()) {
                const size = this.metadata().size;
                untracked(() => this.download.autoStart(size));
            }
        });
    }
}
