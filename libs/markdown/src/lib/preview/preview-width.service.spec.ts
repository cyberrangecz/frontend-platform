import { describe, expect, it } from 'vitest';
import { clampWidth, widthForPointer } from './preview-width.service';

describe('preview width', () => {
    it('widens symmetrically with the distance of the pointer from the centre', () => {
        expect(widthForPointer(750, 500)).toBe(500);
        expect(widthForPointer(250, 500)).toBe(500);
    });

    it('keeps the width at or above its minimum, in whole pixels', () => {
        expect(clampWidth(5)).toBe(320);
        expect(clampWidth(612.4)).toBe(612);
    });
});
