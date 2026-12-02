import { HttpErrorResponse, HttpEvent, HttpHandlerFn, HttpRequest } from '@angular/common/http';
import { catchError, from, map, Observable, of, throwError } from 'rxjs';
import { inject } from '@angular/core';
import { ErrorHandlerService } from '@crczp/utils';
import { BACKGROUND_REQUEST, ERROR_TITLE, SILENT_REQUEST, SKIPPED_ERROR_CODES } from '@crczp/api-common';

/**
 * Titles an error dialog after the failure code.
 * @param status HTTP status of the failed response
 */
function codeBasedTitle(status: number): string {
    switch (status) {
        case 0:
            return 'Network error';
        case 400:
            return 'Submitted data was not accepted';
        case 401:
            return 'Unauthorized access. Log in to continue';
        case 403:
            return 'Insufficient permissions';
        case 404:
            return 'Resource not found';
        case 500:
            return 'Internal server error';
        default:
            return 'Error occurred while processing a request';
    }
}

/**
 * Gives an error whose body is a Blob (a failed download) the body the server sent, parsed as JSON
 * when it is JSON and kept as text otherwise, so the dialog can state the backend message.
 * @param err failed response
 */
function withReadableBody(err: HttpErrorResponse): Observable<HttpErrorResponse> {
    if (!(err.error instanceof Blob)) {
        return of(err);
    }
    return from(err.error.text()).pipe(
        map((text) => {
            let body: unknown = text;
            try {
                body = JSON.parse(text);
            } catch {
                // a body that is not JSON stays text
            }
            return new HttpErrorResponse({
                error: body,
                headers: err.headers,
                status: err.status,
                statusText: err.statusText,
                url: err.url ?? undefined,
            });
        }),
        catchError(() => of(err)),
    );
}

/**
 * Reports each failed HTTP request once as an error dialog, titled after the user action the
 * request carries or else after the failure code, and logs an expected failure to the console.
 * @param req http request
 * @param next next http handler
 */
export function errorLogInterceptor(
    req: HttpRequest<unknown>,
    next: HttpHandlerFn,
): Observable<HttpEvent<unknown>> {
    const errorHandler = inject(ErrorHandlerService);
    return next(req).pipe(
        catchError((err) => {
            if (
                err instanceof HttpErrorResponse &&
                (err.status === 0 || err.status >= 400)
            ) {
                if (req.context.get(SKIPPED_ERROR_CODES).includes(err.status)) {
                    console.warn('Allowed error occurred:', err);
                } else if (!req.context.get(SILENT_REQUEST)) {
                    const title =
                        req.context.get(ERROR_TITLE) ?? codeBasedTitle(err.status);
                    withReadableBody(err).subscribe((readable) =>
                        errorHandler.emitAPIError(readable, title, {
                            background: req.context.get(BACKGROUND_REQUEST),
                        }),
                    );
                }
            }
            return throwError(() => err);
        }),
    );
}
