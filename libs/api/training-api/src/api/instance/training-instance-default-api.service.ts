import { HttpClient, HttpErrorResponse, HttpHeaders, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { ResponseHeaderContentDispositionReader, SentinelParamsMerger } from '@sentinel/common';
import { saveAs } from 'file-saver';
import {
    CRCZPHttpService,
    handleJsonError,
    JavaPaginatedResource,
    OffsetPaginatedResource,
    PaginationMapper,
    ParamsBuilder,
    QueryParam,
    backgroundRequestContext
} from '@crczp/api-common';
import { OffsetPaginationEvent } from '@crczp/utils';
import {
    TrainingInstance,
    TrainingInstanceBasic,
    TrainingInstanceScoreReport,
    TrainingRun,
} from '@crczp/training-model';
import { Observable, of, throwError } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { TrainingInstanceAssignPoolDTO } from '../../dto/training-instance/training-instance-assign-pool-dto';
import { TrainingInstanceAccessTokenDTO } from '../../dto/training-instance/training-instance-access-token-dto';
import { TrainingInstanceDTO } from '../../dto/training-instance/training-instance-dto';
import { TrainingInstanceBasicDto } from '../../dto/training-instance/training-instance-basic-dto';
import { TrainingInstanceScoreReportDto } from '../../dto/training-instance/training-instance-score-report-dto';
import { trainingInstanceScoreReportMapper } from '../../mappers/training-instance/training-instance-score-report-mapper';
import { TrainingInstanceMapper } from '../../mappers/training-instance/training-instance-mapper';
import { TrainingRunMapper } from '../../mappers/training-run/training-run-mapper';
import { trainingInstanceBasicArrayMapper } from '../../mappers/training-instance/training-instance-basic-mapper';
import { LinearTrainingInstanceApi } from './training-instance-api.service';
import { TrainingRunDTO } from '../../dto/training-run/training-run-dto';
import { PortalConfig } from '@crczp/utils';
import { TrainingInstanceSort, TrainingRunSort } from '../sorts';

/**
 * Default implementation of service abstracting http communication with training instance endpoints.
 */
@Injectable()
export class TrainingInstanceDefaultApi extends LinearTrainingInstanceApi {
    private readonly http = inject(HttpClient);
    private readonly crczpHttp = inject(CRCZPHttpService);
    private readonly entityCacheTtlMs = inject(PortalConfig).caching.entityCacheTtlMs;

    private readonly trainingInstancesUriExtension = 'training-instances';
    private readonly trainingRunsUriExtension = 'training-runs';
    private readonly trainingInstancesEndpointUri: string;
    private readonly trainingExportsEndpointUri: string;

    constructor() {
        super();

        const basePath = inject(PortalConfig).basePaths.linearTraining;
        this.trainingInstancesEndpointUri =
            basePath + '/' + this.trainingInstancesUriExtension;
        this.trainingExportsEndpointUri = basePath + '/exports';
    }

    /**
     * Sends http request to retrieve all training instances on specified page of a pagination
     * @param pagination requested pagination
     * @param filters filters to be applied on resources
     */
    getAll(
        pagination: OffsetPaginationEvent<TrainingInstanceSort>,
        filters: QueryParam[] = [],
    ): Observable<OffsetPaginatedResource<TrainingInstance>> {
        const params = SentinelParamsMerger.merge([
            ParamsBuilder.javaPaginationParams(pagination),
            ParamsBuilder.queryParams(filters),
        ]);
        return this.http
            .get<
                JavaPaginatedResource<TrainingInstanceDTO>
            >(this.trainingInstancesEndpointUri, { params })
            .pipe(
                map(
                    (response) =>
                        new OffsetPaginatedResource<TrainingInstance>(
                            TrainingInstanceMapper.fromDTOs(response.content),
                            PaginationMapper.fromJavaDTO(response.pagination),
                        ),
                ),
            );
    }

    /**
     * Sends http request to retrieves training instance by id
     * @param id id of the training instance
     */
    get(id: number): Observable<TrainingInstance> {
        return this.http
            .get<TrainingInstanceDTO>(
                `${this.trainingInstancesEndpointUri}/${id}`,
            )
            .pipe(map((response) => TrainingInstanceMapper.fromDTO(response)));
    }

    /**
     * Sends http request to retrieve training access token by pool id
     * @param poolId id of the pool
     * @returns access token, or null when no training instance holds that pool
     */
    getTrainingAccessTokenByPoolId(poolId: number): Observable<string | null> {
        return this.crczpHttp
            .get<TrainingInstanceAccessTokenDTO>(
                `${this.trainingInstancesEndpointUri}/access/${poolId}`,
                'Fetch training access token by pool id',
            )
            .setExpectedErrors([404])
            .withReceiveMapper((response) => response.access_token)
            .execute()
            .pipe(
                catchError((error: HttpErrorResponse) =>
                    error.status === 404 ? of(null) : throwError(() => error),
                ),
            );
    }

    /**
     * Sends http request to retrieve all training runs associated with training instance
     * @param trainingInstanceId id of a training instance associated with training runs
     * @param pagination requested pagination
     * @param background true when a repeating background poll issues the request
     */
    getAssociatedTrainingRuns(
        trainingInstanceId: number,
        pagination: OffsetPaginationEvent<TrainingRunSort>,
        background = false,
    ): Observable<OffsetPaginatedResource<TrainingRun>> {
        const params = ParamsBuilder.javaPaginationParams(pagination);
        return this.http
            .get<
                JavaPaginatedResource<TrainingRunDTO>
            >(`${this.trainingInstancesEndpointUri}/${trainingInstanceId}/${this.trainingRunsUriExtension}`, { params, context: backgroundRequestContext(background) })
            .pipe(
                map(
                    (response) =>
                        new OffsetPaginatedResource(
                            TrainingRunMapper.fromDTOs(response.content),
                            PaginationMapper.fromJavaDTO(response.pagination),
                        ),
                ),
            );
    }

    /**
     * Sends http request to create new training instance
     * @param trainingInstance training instance which should be created
     */
    create(trainingInstance: TrainingInstance): Observable<TrainingInstance> {
        return this.http
            .post<TrainingInstanceDTO>(
                this.trainingInstancesEndpointUri,
                TrainingInstanceMapper.toCreateDTO(trainingInstance),
            )
            .pipe(map((response) => TrainingInstanceMapper.fromDTO(response)));
    }

    /**
     * Sends http request to update training instance
     * @param trainingInstance training instance which should be updated
     */
    update(trainingInstance: TrainingInstance): Observable<string> {
        return this.http
            .put<TrainingInstanceAccessTokenDTO>(
                this.trainingInstancesEndpointUri,
                TrainingInstanceMapper.toUpdateDTO(trainingInstance),
            )
            .pipe(
                map((response) => response.access_token),
                handleJsonError(),
            );
    }

    /**
     * Sends http request to delete training instance
     * @param trainingInstanceId id of training instance which should be deleted
     * @param force true if delete should be forced, false otherwise
     */
    delete(trainingInstanceId: number, force:boolean, expectedErrorCodes: number[]=[]): Observable<any> {
        const params = new HttpParams().append('forceDelete', force.toString());
        return this.crczpHttp
            .delete(
                `${this.trainingInstancesEndpointUri}/${trainingInstanceId}`,
                'Delete training instance',
            )
            .setExpectedErrors(expectedErrorCodes)
            .withParams(params)
            .execute();
    }

    /**
     * Sends http request to archive (download) training instance
     * @param id id of training instance which should be archived
     */
    archive(id: number): Observable<boolean> {
        const headers = new HttpHeaders().set('Accept', 'application/zip');
        return this.http
            .get(
                `${this.trainingExportsEndpointUri}/${this.trainingInstancesUriExtension}/${id}`,
                {
                    responseType: 'blob',
                    observe: 'response',
                    headers,
                },
            )
            .pipe(
                handleJsonError(),
                map((resp) => {
                    saveAs(
                        resp.body!,
                        ResponseHeaderContentDispositionReader.getFilenameFromResponse(
                            resp,
                            'archived-training-instance.zip',
                        ),
                    );
                    return true;
                }),
            );
    }

    assignPool(trainingInstanceId: number, poolId: number): Observable<any> {
        return this.http.patch(
            `${this.trainingInstancesEndpointUri}/${trainingInstanceId}/assign-pool`,
            new TrainingInstanceAssignPoolDTO(poolId),
        );
    }

    unassignPool(trainingInstanceId: number): Observable<any> {
        return this.http.patch(
            `${this.trainingInstancesEndpointUri}/${trainingInstanceId}/unassign-pool`,
            {},
        );
    }

    fetchInstancesByIds(ids: number[]): Observable<TrainingInstanceBasic[]> {
        return this.crczpHttp
            .get<TrainingInstanceBasicDto[]>(
                `${this.trainingInstancesEndpointUri}/by-ids`,
                'Fetch training instances by ids',
            )
            .withSplitCacheQuery({
                ids,
                cacheKey: (id) => `trainingInstanceBasic-${id}`,
                itemId: (dto) => dto.id,
                paramName: 'ids',
                ttlMs: this.entityCacheTtlMs,
            })
            .withMapper(trainingInstanceBasicArrayMapper)
            .execute();
    }

    getScoreReport(instanceId: number): Observable<TrainingInstanceScoreReport> {
        return this.crczpHttp
            .get<
                InstanceType<typeof TrainingInstanceScoreReportDto>
            >(
                `${this.trainingExportsEndpointUri}/${this.trainingInstancesUriExtension}/${instanceId}/scores`,
                'Fetch training instance score report',
            )
            .withMapper(trainingInstanceScoreReportMapper)
            .execute();
    }
}
