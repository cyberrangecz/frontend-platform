import { Directive } from '@angular/core';

/** Elements whose own click handling takes precedence over toggling the row. */
const INTERACTIVE_SELECTOR =
    'a, button, input, select, textarea, label, mat-checkbox, [role="button"], [role="menuitem"]';

/**
 * Toggles the expanded detail of a `sentinel-table` row when any part of that row is clicked,
 * by pressing the row's own expand button. Clicks on interactive elements inside the row and
 * clicks that end a text selection leave the row as it is.
 */
@Directive({
    selector: 'sentinel-table[crczpExpandOnRowClick]',
    host: {
        class: 'crczp-expand-on-row-click',
        '(click)': 'toggleClickedRow($event)',
    },
})
export class TableExpandOnRowClickDirective {
    protected toggleClickedRow(event: MouseEvent): void {
        const target = event.target as Element;
        if (target.closest(INTERACTIVE_SELECTOR) || window.getSelection()?.toString()) {
            return;
        }
        target
            .closest('tr.mat-mdc-row:not(.detail-row)')
            ?.querySelector<HTMLButtonElement>('[data-cy$="-expand-button"] button:enabled')
            ?.click();
    }
}
