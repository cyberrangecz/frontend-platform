import { describe, expect, it } from 'vitest';
import { VMImageDetailComponent } from '../sandbox-images/components/vm-image-detail/vm-image-detail.component';

const columnsFitting = (itemWidths: number[], availableWidth: number, gap: number): number =>
    VMImageDetailComponent['columnsFitting'](itemWidths, availableWidth, gap);

describe('VMImageDetailComponent column count', () => {
    it('uses one column for a single item', () => {
        expect(columnsFitting([120], 1000, 16)).toBe(1);
    });

    it('uses one column when no larger count fits', () => {
        expect(columnsFitting([300, 300, 300], 100, 16)).toBe(1);
    });

    it('uses every item as its own column when they fit side by side', () => {
        expect(columnsFitting([100, 100, 100, 100], 1000, 10)).toBe(4);
    });

    it('accepts an exact fit and refuses one pixel less', () => {
        const widths = [100, 100, 100, 100];

        expect(columnsFitting(widths, 4 * 100 + 3 * 10, 10)).toBe(4);
        expect(columnsFitting(widths, 4 * 100 + 3 * 10 - 1, 10)).toBe(3);
    });

    it('sizes each column by its widest item', () => {
        expect(columnsFitting([300, 50, 50, 50], 449, 0)).toBe(3);
        expect(columnsFitting([300, 50, 50, 50], 450, 0)).toBe(4);
    });
});
