import { Router } from '@angular/router';
import { ErrorHandlerService } from '@crczp/utils';
import { HttpErrorResponse } from '@angular/common/http';

export class CommonResolverHelperService {
    constructor(
        protected errorHandler: ErrorHandlerService,
        protected router: Router,
    ) {}

    /**
     * Reports a resolver failure that did not originate from an HTTP response; an HTTP failure is
     * reported by the error interceptor.
     */
    protected emitFrontendError(error: any): void {
        if (error instanceof HttpErrorResponse) {
            return;
        }
        this.errorHandler.emitNavigationError(error);
    }
}
