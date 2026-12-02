import { VMImagesRowAdapter } from '../../models/vm-images-row-adapter';
import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    ElementRef,
    inject,
    Input,
    signal,
} from '@angular/core';

/** One labelled property of a virtual machine image. */
interface ImageAttribute {
    label: string;
    value: string;
}

/**
 * Expanded row detail of the virtual images table. Lays the image's attributes out in
 * aligned columns filled left to right, using as many columns as fit the available width.
 */
@Component({
    selector: 'crczp-vm-image-detail',
    templateUrl: './vm-image-detail.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrls: ['./vm-image-detail.component.css'],
    host: {
        '[style.padding-left.px]': 'expandColumnWidth()',
        '[style.--attribute-columns]': 'columnCount()',
    },
})
export class VMImageDetailComponent {
    protected readonly attributes = signal<ImageAttribute[]>([]);
    protected readonly columnCount = signal(1);
    /** Width of the table's expand column, so the attributes start where the row's first data column does. */
    protected readonly expandColumnWidth = signal(0);

    constructor() {
        const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
        const resizeObserver = new ResizeObserver(([entry]) => {
            this.expandColumnWidth.set(
                host.closest('table')?.querySelector<HTMLElement>('th.expand')?.offsetWidth ?? 0,
            );
            const grid = host.querySelector<HTMLElement>('.image-attributes');
            if (grid) {
                this.columnCount.set(
                    VMImageDetailComponent.columnsFitting(
                        VMImageDetailComponent.naturalWidthsOf(grid),
                        entry.contentRect.width,
                        parseFloat(getComputedStyle(grid).columnGap) || 0,
                    ),
                );
            }
        });
        resizeObserver.observe(host);
        inject(DestroyRef).onDestroy(() => resizeObserver.disconnect());
    }

    @Input() set sentinelExpandData(image: VMImagesRowAdapter) {
        this.attributes.set([
            { label: 'OS distro', value: image.osDistro },
            { label: 'OS type', value: image.osType },
            { label: 'Disk format', value: image.diskFormat },
            { label: 'Container format', value: image.containerFormat },
            { label: 'Min disk', value: `${image.minDisk} GB` },
            { label: 'Min RAM', value: `${image.minRam} MB` },
            { label: 'Visibility', value: image.visibility },
            { label: 'Created at', value: image.createdAtFormatted },
            { label: 'Tags', value: image.tags.join(', ') },
            { label: 'Version', value: image.ownerSpecified.version },
        ]);
    }

    /**
     * Measures each item of the grid at its unconstrained width, so the result does not depend on
     * how many columns the grid currently renders.
     *
     * @param grid Grid whose children are measured.
     * @returns The natural width of each child, in fill order.
     */
    private static naturalWidthsOf(grid: HTMLElement): number[] {
        const items = Array.from(grid.children, (item) => item as HTMLElement);
        items.forEach((item) => (item.style.width = 'max-content'));
        const widths = items.map((item) => item.offsetWidth);
        items.forEach((item) => item.style.removeProperty('width'));
        return widths;
    }

    /**
     * Finds the most columns that items filled left to right fit into, each column as wide
     * as its widest item.
     *
     * @param itemWidths Natural width of each item, in fill order.
     * @param availableWidth Width the columns and the gaps between them must fit into.
     * @param gap Space between neighbouring columns.
     * @returns The column count, at least 1.
     */
    private static columnsFitting(itemWidths: number[], availableWidth: number, gap: number): number {
        for (let columns = itemWidths.length; columns > 1; columns--) {
            let totalWidth = gap * (columns - 1);
            for (let column = 0; column < columns; column++) {
                totalWidth += Math.max(...itemWidths.filter((_, index) => index % columns === column));
            }
            if (totalWidth <= availableWidth) {
                return columns;
            }
        }
        return 1;
    }
}
