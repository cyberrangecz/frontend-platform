import { Injectable, signal } from '@angular/core';

const STORAGE_KEY = 'crczp-markdown-preview-width-px';

/** Narrowest preview width in pixels. */
export const MIN_PREVIEW_WIDTH = 320;

/**
 * The width of the editing preview in pixels, shared by every editor and remembered in the browser.
 * It stays unset until a reader resizes the preview; an editor narrower than the width shows the
 * preview at the editor's full width.
 */
@Injectable({ providedIn: 'root' })
export class PreviewWidth {
    private readonly stored = signal<number | null>(readStoredWidth());

    /** The remembered width in pixels, or null while the preview keeps its default width. */
    readonly width = this.stored.asReadonly();

    /** Sets the width of every editor's preview without remembering it yet. */
    set(width: number): void {
        this.stored.set(clampWidth(width));
    }

    /** Remembers the current width in the browser. */
    remember(): void {
        const width = this.stored();
        if (width !== null) {
            try {
                localStorage.setItem(STORAGE_KEY, String(width));
            } catch {
                // Storage can be unavailable; the width then lasts until the page closes.
            }
        }
    }
}

/** The preview width a pointer position asks for, symmetric around the centre of the available width. */
export function widthForPointer(pointerX: number, centreX: number): number {
    return 2 * Math.abs(pointerX - centreX);
}

export function clampWidth(width: number): number {
    return Math.round(Math.max(MIN_PREVIEW_WIDTH, width));
}

function readStoredWidth(): number | null {
    try {
        const value = Number(localStorage.getItem(STORAGE_KEY));
        return value > 0 ? clampWidth(value) : null;
    } catch {
        return null;
    }
}
