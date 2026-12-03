import { HttpErrorResponse } from '@angular/common/http';
import { describe, expect, it } from 'vitest';
import { isNonRetryableHttpError } from './non-retryable-error';

describe('isNonRetryableHttpError', () => {
    it.each([400, 401, 403, 404, 409, 422])('is true for the client error %i', (status) => {
        expect(isNonRetryableHttpError(new HttpErrorResponse({ status }))).toBe(true);
    });

    it.each([408, 429])('is false for the retryable client error %i', (status) => {
        expect(isNonRetryableHttpError(new HttpErrorResponse({ status }))).toBe(false);
    });

    it.each([0, 500, 502, 503])('is false for the status %i, which may pass on its own', (status) => {
        expect(isNonRetryableHttpError(new HttpErrorResponse({ status }))).toBe(false);
    });

    it('is false for a value that is not an HTTP error response', () => {
        expect(isNonRetryableHttpError(new Error('boom'))).toBe(false);
        expect(isNonRetryableHttpError(undefined)).toBe(false);
        expect(isNonRetryableHttpError({ status: 403 })).toBe(false);
    });
});
