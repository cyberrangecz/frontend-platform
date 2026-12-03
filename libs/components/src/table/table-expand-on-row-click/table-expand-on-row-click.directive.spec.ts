import { Component, CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TableExpandOnRowClickDirective } from './table-expand-on-row-click.directive';

@Component({
    imports: [TableExpandOnRowClickDirective],
    schemas: [CUSTOM_ELEMENTS_SCHEMA],
    template: `
        <sentinel-table crczpExpandOnRowClick>
            <table>
                <tr class="mat-mdc-row" id="row">
                    <td id="plain">Name</td>
                    <td><a id="link" href="#">Link</a></td>
                    <td><input id="field" /></td>
                    <td data-cy="row-expand-button"><button id="expand">Expand</button></td>
                </tr>
                <tr class="mat-mdc-row detail-row">
                    <td id="detail">Detail</td>
                </tr>
                <tr class="mat-mdc-row" id="lockedRow">
                    <td id="lockedCell">Locked</td>
                    <td data-cy="locked-expand-button"><button id="lockedExpand" disabled>Expand</button></td>
                </tr>
            </table>
        </sentinel-table>
    `,
})
class HostComponent {}

describe('TableExpandOnRowClickDirective', () => {
    let host: HTMLElement;
    let expandClicks: ReturnType<typeof vi.fn>;
    let fixture: ComponentFixture<HostComponent>;

    const click = (selector: string): void => host.querySelector<HTMLElement>(selector)!.click();

    beforeEach(() => {
        fixture = TestBed.createComponent(HostComponent);
        fixture.detectChanges();
        host = fixture.nativeElement;
        expandClicks = vi.fn();
        host.querySelector('#expand')!.addEventListener('click', () => expandClicks());
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('presses the expand button of the row when a plain cell is clicked', () => {
        click('#plain');

        expect(expandClicks).toHaveBeenCalledTimes(1);
    });

    it.each(['#link', '#field'])('leaves the row alone when the interactive element %s is clicked', (selector) => {
        click(selector);

        expect(expandClicks).not.toHaveBeenCalled();
    });

    it('does not press the expand button again when the expand button itself is clicked', () => {
        click('#expand');

        expect(expandClicks).toHaveBeenCalledTimes(1);
    });

    it('leaves the row alone when the click ends a text selection', () => {
        vi.spyOn(window, 'getSelection').mockReturnValue({ toString: () => 'Name' } as Selection);

        click('#plain');

        expect(expandClicks).not.toHaveBeenCalled();
    });

    it('ignores a click inside the detail row', () => {
        click('#detail');

        expect(expandClicks).not.toHaveBeenCalled();
    });

    it('presses no disabled expand button', () => {
        const lockedClicks = vi.fn();
        host.querySelector('#lockedExpand')!.addEventListener('click', () => lockedClicks());

        click('#lockedCell');

        expect(lockedClicks).not.toHaveBeenCalled();
    });
});
