import { VMImagesApi, VmImageSort } from '@crczp/sandbox-api';
import { tap } from 'rxjs/operators';
import { Observable } from 'rxjs';
import { inject, Injectable } from '@angular/core';
import { VirtualImage } from '@crczp/sandbox-model';
import { OffsetPaginationEvent } from '@crczp/utils';
import { LoadingTracker, PortalConfig } from '@crczp/utils';
import {
    CrczpOffsetElementsPaginatedService,
    OffsetPaginatedResource,
    QueryParam,
    withErrorTitle,
} from '@crczp/api-common';

@Injectable()
export class VMImagesService extends CrczpOffsetElementsPaginatedService<VirtualImage> {
    private vmImagesApi = inject(VMImagesApi);
    private readonly loadingTracker = new LoadingTracker();

    override isLoading$ = this.loadingTracker.isLoading$;

    constructor() {
        super(inject(PortalConfig).defaultPageSize);
    }

    /**
     * Retrieves paginated available virtual machine images
     * @param pagination requested pagination
     * @param onlyCrczpImages filters images belonging to CyberRangeᶜᶻ Platform
     * @param onlyGuiAccess filters images with GUI access
     * @param cached Performs the faster version of this endpoint but does not retrieve a fresh list of images
     * @param filter list of sentinel filters to filter results
     *
     */
    getAvailableImages(
        pagination: OffsetPaginationEvent<VmImageSort>,
        onlyCrczpImages?: boolean,
        onlyGuiAccess?: boolean,
        cached?: boolean,
        filter?: string,
    ): Observable<OffsetPaginatedResource<VirtualImage>> {
        const filters = filter ? [new QueryParam('name', filter)] : [];
        this.hasErrorSubject$.next(false);
        return this.loadingTracker.trackRequest(() =>
            this.vmImagesApi
                .getAvailableImages(
                    pagination,
                    onlyCrczpImages,
                    onlyGuiAccess,
                    cached,
                    filters,
                )
                .pipe(
                    withErrorTitle('Fetching images'),
                    tap(
                        (resource) => {
                            this.resourceSubject$.next(resource);
                        },
                        () => {
                            this.hasErrorSubject$.next(true);
                        },
                    ),
                ),
        );
    }
}
