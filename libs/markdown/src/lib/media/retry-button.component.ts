import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

/**
 * The circular button a media card shows after its download failed. Clicking it emits the retry
 * request. Its accessible name and tooltip name the file it retries.
 */
@Component({
    selector: 'crczp-retry-button',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatButtonModule, MatIconModule, MatTooltipModule],
    templateUrl: './retry-button.component.html',
    styleUrl: './retry-button.component.scss',
})
export class RetryButtonComponent {
    readonly fileName = input.required<string>();
    readonly retry = output<void>();

    protected readonly label = computed(() => `Retry ${this.fileName()}`);
}
