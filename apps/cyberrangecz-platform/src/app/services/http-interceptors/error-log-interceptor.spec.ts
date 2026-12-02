import { HttpContext, HttpErrorResponse, HttpHandlerFn, HttpRequest } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { ERROR_TITLE, SILENT_REQUEST } from '@crczp/api-common';
import { ErrorHandlerService } from '@crczp/utils';
import { Observable, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { errorLogInterceptor } from './error-log-interceptor';

function intercept(error: HttpErrorResponse, title: string | null = null, silent = false) {
    const emitAPIError = vi.fn();
    TestBed.configureTestingModule({ providers: [{ provide: ErrorHandlerService, useValue: { emitAPIError } }] });
    const context = new HttpContext().set(ERROR_TITLE, title).set(SILENT_REQUEST, silent);
    const request = new HttpRequest('GET', '/runs', { context });
    const next: HttpHandlerFn = () => throwError(() => error);
    const outcome = vi.fn();
    TestBed.runInInjectionContext(() => errorLogInterceptor(request, next) as Observable<unknown>).subscribe({
        error: outcome,
    });
    return { emitAPIError, outcome };
}

describe('Error log interceptor', () => {
    it('titles the dialog after the action the request carries', () => {
        const error = new HttpErrorResponse({ status: 403, error: { message: 'Denied' } });

        const { emitAPIError, outcome } = intercept(error, 'Deleting training run');

        expect(emitAPIError).toHaveBeenCalledWith(error, 'Deleting training run', { background: false });
        expect(outcome).toHaveBeenCalledWith(error);
    });

    it('falls back to the failure code title without an action title', () => {
        const error = new HttpErrorResponse({ status: 403, error: { message: 'Denied' } });

        const { emitAPIError } = intercept(error);

        expect(emitAPIError).toHaveBeenCalledWith(error, 'Insufficient permissions', { background: false });
    });

    it('leaves a silent request unreported and rethrows its error', () => {
        const error = new HttpErrorResponse({ status: 500 });

        const { emitAPIError, outcome } = intercept(error, null, true);

        expect(emitAPIError).not.toHaveBeenCalled();
        expect(outcome).toHaveBeenCalledWith(error);
    });

    it('reports the backend message of a Blob body', async () => {
        const body = new Blob([JSON.stringify({ message: 'No access to this sandbox' })]);
        const error = new HttpErrorResponse({ status: 403, error: body, url: '/sandboxes/1/ssh' });

        const { emitAPIError, outcome } = intercept(error, 'User SSH Access for sandbox: 1');
        await vi.waitFor(() => expect(emitAPIError).toHaveBeenCalled());

        const [reported, title] = emitAPIError.mock.calls[0];
        expect(reported.error).toEqual({ message: 'No access to this sandbox' });
        expect(title).toBe('User SSH Access for sandbox: 1');
        expect(outcome).toHaveBeenCalledWith(error);
    });
});
