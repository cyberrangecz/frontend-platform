import { HttpErrorResponse, HttpStatusCode } from '@angular/common/http';

const RETRYABLE_CLIENT_ERROR_STATUSES: readonly number[] = [
    HttpStatusCode.RequestTimeout,
    HttpStatusCode.TooManyRequests,
];

/**
 * Tells whether repeating the same request cannot succeed: the server rejected it as a client
 * error (4xx) that is not a timeout or a rate limit.
 *
 * @param error Any thrown value.
 * @returns True for a non-retryable 4xx HTTP error response, false for everything else.
 */
export function isNonRetryableHttpError(error: unknown): boolean {
    return (
        error instanceof HttpErrorResponse &&
        error.status >= 400 &&
        error.status < 500 &&
        !RETRYABLE_CLIENT_ERROR_STATUSES.includes(error.status)
    );
}
