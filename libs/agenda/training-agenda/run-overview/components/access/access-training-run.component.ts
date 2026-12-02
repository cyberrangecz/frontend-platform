import {
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    EventEmitter,
    Input,
    OnInit,
    Output,
    ViewChild,
} from '@angular/core';
import {MatButton} from '@angular/material/button';
import {TraineeAccessTrainingFormGroup} from './trainee-access-training-form-group';
import {AbstractControl, ReactiveFormsModule} from '@angular/forms';
import {MatCard, MatCardActions, MatCardContent, MatCardSubtitle, MatCardTitle} from "@angular/material/card";
import {MatError, MatFormField, MatInput, MatLabel, MatSuffix} from "@angular/material/input";

import { ClearInputSuffixComponent } from '@crczp/utils';

/**
 * Component for trainee access to training run by inserting token
 */
@Component({
    selector: 'crczp-access-training-run',
    templateUrl: './access-training-run.component.html',
    styleUrls: ['./access-training-run.component.css'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        ClearInputSuffixComponent,
    MatCard,
    MatCardTitle,
    MatCardSubtitle,
    MatCardContent,
    MatFormField,
    MatLabel,
    MatInput,
    MatFormField,
    MatError,
    ReactiveFormsModule,
    MatCardActions,
    MatButton,
    MatSuffix
]
})
export class AccessTrainingRunComponent implements OnInit {
    @ViewChild('prefix') accessTokenPrefixInput: ElementRef<HTMLInputElement>;
    @ViewChild('pin') accessTokenPinInput: ElementRef;
    @ViewChild('accessButton') accessButton: MatButton;
    @Input() isLoading = false;

    @Output() accessToken: EventEmitter<string> = new EventEmitter<string>();

    traineeAccessTrainingFormGroup: TraineeAccessTrainingFormGroup;

    get accessTokenPrefix(): AbstractControl {
        return this.traineeAccessTrainingFormGroup.formGroup.get('accessTokenPrefix');
    }

    get accessTokenPin(): AbstractControl {
        return this.traineeAccessTrainingFormGroup.formGroup.get('accessTokenPin');
    }

    ngOnInit(): void {
        this.traineeAccessTrainingFormGroup = new TraineeAccessTrainingFormGroup();
    }

    /**
     * Moves the keyboard focus to the first access token input
     */
    focus(): void {
        this.accessTokenPrefixInput.nativeElement.focus();
    }

    /**
     * Emits event to access with inserted access token
     */
    access(): void {
        const accessToken = this.accessTokenPrefix.value.trim() + '-' + this.accessTokenPin.value.trim();
        this.accessToken.emit(accessToken);
    }

    /**
     * Handles paste event to split pasted access token (prefix and generated pin code) between two input elements
     * (access token is in format prefix-pincode)
     * @param event js clipboard event
     */
    onPaste(event: ClipboardEvent): void {
        const pastedText = event.clipboardData.getData('text');
        if (pastedText.includes('-')) {
            event.preventDefault();
            this.accessTokenPrefix.setValue(pastedText.substring(0, pastedText.lastIndexOf('-')).trim());
            this.accessTokenPin.setValue(pastedText.substring(pastedText.lastIndexOf('-') + 1).trim());
            this.traineeAccessTrainingFormGroup.formGroup.updateValueAndValidity();
            this.accessTokenPin.markAsTouched();
            this.accessTokenPrefix.markAsTouched();
            setTimeout(() => this.accessButton.focus());
        }
    }

    /**
     * Waits on '-' key insertion and automatically changes to focus from prefix input to pin code input
     * (access token is in format prefix-pincode)
     * @param event js keyup event
     */
    onKeyup(event: KeyboardEvent): void {
        if (event.key === '-') {
            this.accessTokenPinInput.nativeElement.focus();
            this.accessTokenPrefix.setValue(this.accessTokenPrefix.value.slice(0, -1));
        }
    }
}
