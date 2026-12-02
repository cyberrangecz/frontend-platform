import { Component, input } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    AttachmentMetadata,
    AttachmentSource,
} from '../attachment/attachment-source';
import { ATTACHMENT_CARDS } from '../media/attachment-cards';
import { referenceMarkdownOf } from '../model/attachment-references';
import { LivePreviewComponent } from './live-preview.component';

vi.mock('@crczp/components', async () => {
    const { Directive, input } = await import('@angular/core');

    @Directive({ selector: '[crczpRichTooltip]' })
    class RichTooltipDirective {
        readonly crczpRichTooltip = input<unknown>();
    }

    return { RichTooltipDirective };
});

vi.hoisted(() => {
    vi.stubGlobal(
        'ResizeObserver',
        class {
            observe(): void {}
            unobserve(): void {}
            disconnect(): void {}
        },
    );
});

const METADATA: AttachmentMetadata = {
    hash: 'a'.repeat(64),
    fileName: 'photo.png',
    mediaType: 'image/png',
    size: 10,
    width: 100,
    height: 50,
};
const MEDIA_BLOCK_BOTTOM = 100;

@Component({ selector: 'crczp-stub-card', template: '' })
class StubCardComponent {
    readonly metadata = input<AttachmentMetadata>();
    readonly label = input('');
}

describe('LivePreviewComponent insert slot', () => {
    let fixture: ComponentFixture<LivePreviewComponent>;
    let host: HTMLElement;

    function hoverAtBlockBottom(target: Element): void {
        target.dispatchEvent(
            new MouseEvent('mousemove', {
                clientY: MEDIA_BLOCK_BOTTOM,
                buttons: 0,
                bubbles: true,
            }),
        );
        fixture.detectChanges();
    }

    beforeEach(() => {
        vi.spyOn(
            HTMLElement.prototype,
            'getBoundingClientRect',
        ).mockReturnValue({ top: 0, bottom: MEDIA_BLOCK_BOTTOM } as DOMRect);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: ATTACHMENT_CARDS,
                    useValue: { image: { component: StubCardComponent } },
                },
                {
                    provide: AttachmentSource,
                    useValue: {
                        metadata: () => of(METADATA),
                        isPending: () => false,
                    },
                },
            ],
        });
        fixture = TestBed.createComponent(LivePreviewComponent);
        fixture.componentRef.setInput(
            'markdown',
            referenceMarkdownOf(METADATA),
        );
        fixture.detectChanges();
        host = fixture.nativeElement as HTMLElement;
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('shows beside a media block when the pointer rests at its edge', () => {
        hoverAtBlockBottom(
            host.querySelector('.preview-block--media') as HTMLElement,
        );

        expect(host.querySelector('.preview-drop-line--insert')).not.toBeNull();
    });

    it('hides a shown slot once the pointer reaches the resize handle', () => {
        const block = host.querySelector('.preview-block--media') as HTMLElement;
        hoverAtBlockBottom(block);
        expect(host.querySelector('.preview-drop-line--insert')).not.toBeNull();
        const handle = document.createElement('crczp-media-resize-handle');
        block.appendChild(handle);

        hoverAtBlockBottom(handle);

        expect(host.querySelector('.preview-drop-line--insert')).toBeNull();
    });

    it('stays hidden while a card resize is in progress', () => {
        const block = host.querySelector('.preview-block--media') as HTMLElement;
        const control = document.createElement('crczp-media-size-control');
        control.classList.add('size-control--resizing');
        block.appendChild(control);

        hoverAtBlockBottom(block);

        expect(host.querySelector('.preview-drop-line--insert')).toBeNull();
    });

    it.each(['crczp-media-size-control', 'crczp-media-toolbar'])(
        'stays hidden while the pointer is over %s',
        (controlTag) => {
            const control = document.createElement(controlTag);
            (
                host.querySelector('.preview-block--media') as HTMLElement
            ).appendChild(control);

            hoverAtBlockBottom(control);

            expect(host.querySelector('.preview-drop-line--insert')).toBeNull();
        },
    );
});
