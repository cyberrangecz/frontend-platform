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
const SLOT_CLEARANCE = 8;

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

    it('announces the editor width as the separator maximum and the page width before any resize', () => {
        Object.defineProperty(host, 'clientWidth', { value: 800 });
        Object.defineProperty(host.querySelector('.preview-page'), 'offsetWidth', { value: 500 });
        fixture.componentRef.setInput('markdown', `${referenceMarkdownOf(METADATA)}\n\nchanged`);
        fixture.detectChanges();

        const separator = host.querySelector('[role="separator"]') as HTMLElement;
        expect(separator.getAttribute('aria-valuemax')).toBe('800');
        expect(separator.getAttribute('aria-valuenow')).toBe('500');
    });

    describe('line below a media block', () => {
        function measure(element: Element, offsetTop: number, offsetHeight: number): void {
            Object.defineProperty(element, 'offsetTop', { value: offsetTop });
            Object.defineProperty(element, 'offsetHeight', { value: offsetHeight });
        }

        function slotTop(): string | undefined {
            return (host.querySelector('.preview-drop-line--insert') as HTMLElement | null)?.style.top;
        }

        beforeEach(() => {
            measure(host.querySelector('.preview-slot-probe') as Element, 0, SLOT_CLEARANCE);
            measure(host.querySelector('.preview-block--media') as Element, 0, MEDIA_BLOCK_BOTTOM);
        });

        it('keeps the slot clearance under the block bottom', () => {
            hoverAtBlockBottom(host.querySelector('.preview-block--media') as HTMLElement);

            expect(slotTop()).toBe(`${MEDIA_BLOCK_BOTTOM + SLOT_CLEARANCE}px`);
        });

        it('reaches the slot from its line and not from beyond its reach', () => {
            const block = host.querySelector('.preview-block--media') as HTMLElement;
            const hoverAt = (clientY: number): void => {
                block.dispatchEvent(new MouseEvent('mousemove', { clientY, buttons: 0, bubbles: true }));
                fixture.detectChanges();
            };

            hoverAt(MEDIA_BLOCK_BOTTOM + SLOT_CLEARANCE + 12);
            expect(slotTop()).toBeDefined();

            hoverAt(MEDIA_BLOCK_BOTTOM + SLOT_CLEARANCE + 13);
            expect(slotTop()).toBeUndefined();
        });

        it('stops at the middle of the gap when the next block is closer than the clearance', () => {
            const nextGap = 10;
            fixture.componentRef.setInput('markdown', `${referenceMarkdownOf(METADATA)}\n\n${referenceMarkdownOf(METADATA)}`);
            fixture.detectChanges();
            const [first, second] = Array.from(host.querySelectorAll('.preview-block--media'));
            measure(first, 0, MEDIA_BLOCK_BOTTOM);
            measure(second, MEDIA_BLOCK_BOTTOM + nextGap, MEDIA_BLOCK_BOTTOM);
            vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
                return (this === second ? { top: MEDIA_BLOCK_BOTTOM + nextGap, bottom: 2 * MEDIA_BLOCK_BOTTOM } : { top: 0, bottom: MEDIA_BLOCK_BOTTOM }) as DOMRect;
            });

            first.dispatchEvent(new MouseEvent('mousemove', { clientY: MEDIA_BLOCK_BOTTOM + nextGap / 2, buttons: 0, bubbles: true }));
            fixture.detectChanges();

            expect(slotTop()).toBe(`${MEDIA_BLOCK_BOTTOM + nextGap / 2}px`);
        });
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
