import { HttpClient, HttpContext, HttpHeaders, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { ResponseHeaderContentDispositionReader, SentinelParamsMerger } from '@sentinel/common';
import { saveAs } from 'file-saver';
import {
    CRCZPHttpService,
    handleJsonError,
    JavaPaginatedResource,
    SKIPPED_ERROR_CODES,
    OffsetPaginatedResource,
    PaginationMapper,
    ParamsBuilder,
    QueryParam
} from '@crczp/api-common';
import { OffsetPaginationEvent, PortalConfig } from '@crczp/utils';
import {
    AbstractLevelBasic,
    HintBasic,
    PendingAttachmentUpload,
    TrainingDefinition,
    TrainingDefinitionBasic,
    TrainingDefinitionInfo,
    TrainingDefinitionStateEnum,
    TrainingDefinitionWithLevels
} from '@crczp/training-model';
import { defer, fromEvent, merge, Observable, of, throwError } from 'rxjs';
import { map, mergeMap, switchMap, take } from 'rxjs/operators';
import { multipartBodyOf } from '../../mappers/training-definition/attachment-multipart';
import {
    BUDGET_EXCEEDED_STATUS,
    withAttachmentSaveMessages,
} from './attachment-save-error';
import { REPORTED_FAILURE_STATUSES } from './training-attachment-api.service';
import {
    TrainingDefinitionDTO,
    TrainingDefinitionWithLevelsDTO
} from '../../dto/training-definition/training-definition-dto';
import { TrainingDefinitionCreateDTO } from '../../dto/training-definition/training-definition-create-dto';
import { TrainingDefinitionUpdateDTO } from '../../dto/training-definition/training-definition-update-dto';
import { TrainingDefinitionInfoMapper } from '../../mappers/training-definition/training-definition-info-mapper';
import { TrainingDefinitionMapper } from '../../mappers/training-definition/training-definition-mapper';
import { LinearTrainingDefinitionApi } from './training-definition-api.service';
import { TrainingDefinitionInfoDTO } from '../../dto/training-definition/training-definition-info-dto';
import { TrainingDefinitionSort } from '../sorts';
import { TrainingDefinitionBasicDto } from '../../dto/training-definition/training-definition-basic-dto';
import { LevelBasicDto } from '../../dto/level/level-basic-dto';
import { HintBasicDto } from '../../dto/level/training/training-level-basic-dto';
import { levelBasicArrayMapper } from '../../mappers/level/level-basic-mapper';
import { trainingDefinitionBasicArrayMapper } from '../../mappers/training-definition/training-definition-basic-mapper';
import { hintBasicArrayMapper } from '../../mappers/level/training/hint-basic-mapper';

const ZIP_MEDIA_TYPE = 'application/zip';

/** Marks an import request whose failure the caller reports by file name, so no global error dialog precedes it. */
const IMPORT_REQUEST_CONTEXT = new HttpContext().set(SKIPPED_ERROR_CODES, REPORTED_FAILURE_STATUSES);

function isZipFile(file: File): boolean {
    return file.type === ZIP_MEDIA_TYPE || file.name.toLowerCase().endsWith('.zip');
}

/**
 * Service abstracting http communication with training definition endpoints.
 */
@Injectable()
export class TrainingDefinitionDefaultApi extends LinearTrainingDefinitionApi {
    private readonly http = inject(HttpClient);
    private readonly crczpHttp = inject(CRCZPHttpService);
    private readonly entityCacheTtlMs = inject(PortalConfig).caching.entityCacheTtlMs;
    private readonly trainingDefinitionUriExtension = 'training-definitions';
    private readonly levelsUriExtension = 'levels';
    private readonly trainingDefsEndpointUri: string;
    private readonly trainingExportEndpointUri: string;
    private readonly trainingImportEndpointUri: string;

    constructor() {
        super();

        const basePath = inject(PortalConfig).basePaths.linearTraining;
        this.trainingDefsEndpointUri =
            basePath + '/' + this.trainingDefinitionUriExtension;
        this.trainingExportEndpointUri = basePath + '/exports';
        this.trainingImportEndpointUri = basePath + '/imports';
    }

    fetchLevelsByIds(ids: number[]): Observable<AbstractLevelBasic[]> {
        return this.crczpHttp
            .get<LevelBasicDto[]>(
                `${this.trainingDefsEndpointUri}/${this.levelsUriExtension}/by-ids`,
                'Fetch levels by ids',
            )
            .withSplitCacheQuery({
                ids,
                cacheKey: (id) => `levelBasic-${id}`,
                itemId: (dto) => dto.id,
                paramName: 'ids',
                ttlMs: this.entityCacheTtlMs,
            })
            .withMapper(levelBasicArrayMapper)
            .execute();
    }

    fetchTrainingDefinitionsByIds(
        ids: number[],
    ): Observable<TrainingDefinitionBasic[]> {
        return this.crczpHttp
            .get<TrainingDefinitionBasicDto[]>(
                `${this.trainingDefsEndpointUri}/by-ids`,
                'Fetch training definitions by ids',
            )
            .withSplitCacheQuery({
                ids,
                cacheKey: (id) => `trainingDefinitionBasic-${id}`,
                itemId: (dto) => dto.id,
                paramName: 'ids',
                ttlMs: this.entityCacheTtlMs,
            })
            .withMapper(trainingDefinitionBasicArrayMapper)
            .execute();
    }

    fetchHintsByIds(ids: number[]): Observable<HintBasic[]> {
        return this.crczpHttp
            .get<HintBasicDto[]>(
                `${this.trainingDefsEndpointUri}/hints/by-ids`,
                'Fetch hints by ids',
            )
            .withSplitCacheQuery({
                ids,
                cacheKey: (id) => `hintBasic-${id}`,
                itemId: (dto) => dto.id,
                paramName: 'ids',
                ttlMs: this.entityCacheTtlMs,
            })
            .withMapper(hintBasicArrayMapper)
            .execute();
    }

    /**
     * Sends http request to retrieve all training definitions on specified page of a pagination
     * @param pagination requested pagination
     * @param filters filters to be applied on result
     */
    getAll(
        pagination: OffsetPaginationEvent<TrainingDefinitionSort>,
        filters: QueryParam[] = [],
    ): Observable<OffsetPaginatedResource<TrainingDefinition>> {
        const params = SentinelParamsMerger.merge([
            ParamsBuilder.javaPaginationParams(pagination),
            ParamsBuilder.queryParams(filters),
        ]);
        return this.http
            .get<
                JavaPaginatedResource<TrainingDefinitionDTO>
            >(this.trainingDefsEndpointUri, { params })
            .pipe(
                map(
                    (response) =>
                        new OffsetPaginatedResource(
                            TrainingDefinitionMapper.fromDTOs(
                                response.content,
                            ),
                            PaginationMapper.fromJavaDTO(response.pagination),
                        ),
                ),
            );
    }

    /**
     * Sends http request to retrieve all training instances on specified page of a pagination for organizer (different access rights)
     * @param pagination requested pagination
     * @param filters filters to be applied on result
     */
    getAllForOrganizer(
        pagination: OffsetPaginationEvent<TrainingDefinitionSort>,
        filters: QueryParam[] = [],
    ): Observable<OffsetPaginatedResource<TrainingDefinitionInfo>> {
        const params = SentinelParamsMerger.merge([
            ParamsBuilder.javaPaginationParams(pagination),
            ParamsBuilder.queryParams(filters),
        ]);
        return this.http
            .get<
                JavaPaginatedResource<TrainingDefinitionInfoDTO>
            >(`${this.trainingDefsEndpointUri}/for-organizers`, { params })
            .pipe(
                map(
                    (response) =>
                        new OffsetPaginatedResource(
                            TrainingDefinitionInfoMapper.fromDTOs(
                                response.content,
                            ),
                            PaginationMapper.fromJavaDTO(response.pagination),
                        ),
                ),
            );
    }

    /**
     * Sends http request to retrieve training definition by its id
     * @param id id of training definition
     */
    get(id: number): Observable<TrainingDefinitionWithLevels> {
        return this.http
            .get<TrainingDefinitionWithLevelsDTO>(`${this.trainingDefsEndpointUri}/${id}`)
            .pipe(map((response) => TrainingDefinitionMapper.withLevelsFromDTO(response)));
    }

    /**
     * Sends http request to change state of a training definition
     * @param trainingDefinitionId id of a training definition which state should be changed
     * @param newState new state to be set
     */
    changeState(
        trainingDefinitionId: number,
        newState: TrainingDefinitionStateEnum,
    ): Observable<any> {
        return this.http.put(
            `${
                this.trainingDefsEndpointUri
            }/${trainingDefinitionId}/states/${TrainingDefinitionMapper.stateToDTO(
                newState,
            )}`,
            {},
        );
    }

    /**
     * Sends request to download the exported training definition: a ZIP when the definition has
     * attachments, a JSON file otherwise. The file is saved under the name the server gives.
     * @param id id of training definition which should be downloaded
     */
    download(id: number): Observable<boolean> {
        const headers = new HttpHeaders().set('Accept', `${ZIP_MEDIA_TYPE}, application/json`);

        return this.http
            .get(
                `${this.trainingExportEndpointUri}/${this.trainingDefinitionUriExtension}/${id}`,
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
                            resp.headers.get('Content-Type')?.includes(ZIP_MEDIA_TYPE)
                                ? 'training-definition.zip'
                                : 'training-definition.json',
                        ),
                    );
                    return true;
                }),
            );
    }

    /**
     * Sends http request to upload a training definition file.
     * A ZIP file is sent unchanged as raw bytes; a JSON file is converted to a JSON object first.
     * A file the browser cannot read fails the returned stream with a message naming the read
     * failure, so the caller is released instead of awaiting a result that never arrives.
     * @param file json or zip file to be uploaded
     */
    upload(file: File): Observable<TrainingDefinitionWithLevels> {
        return defer(() => (isZipFile(file) ? this.postArchive(file) : this.readAndPostDefinition(file))).pipe(
            take(1),
            map((resp) => TrainingDefinitionMapper.withLevelsFromDTO(resp)),
        );
    }

    private postArchive(file: File): Observable<TrainingDefinitionWithLevelsDTO> {
        return this.http.post<TrainingDefinitionWithLevelsDTO>(
            `${this.trainingImportEndpointUri}/${this.trainingDefinitionUriExtension}`,
            file,
            {
                headers: new HttpHeaders().set('Content-Type', ZIP_MEDIA_TYPE),
                context: IMPORT_REQUEST_CONTEXT,
            },
        );
    }

    private readAndPostDefinition(
        file: File,
    ): Observable<TrainingDefinitionWithLevelsDTO> {
        const fileReader = new FileReader();
        const fileRead$ = merge(
            fromEvent(fileReader, 'load').pipe(
                mergeMap(() =>
                    this.postReadDefinition(fileReader.result as string),
                ),
            ),
            fromEvent(fileReader, 'error').pipe(
                mergeMap(() =>
                    throwError(
                        () =>
                            new Error(
                                `The selected file could not be read\n${
                                    fileReader.error?.message ??
                                    'The browser gave no reason'
                                }`,
                            ),
                    ),
                ),
            ),
        );
        fileReader.readAsText(file);
        return fileRead$;
    }

    /**
     * Sends the read file content for import. Content that is not well-formed JSON fails the
     * returned stream with a message stating the file is not well-formed JSON, without reaching the server.
     * @param content the text read from the selected file
     */
    private postReadDefinition(
        content: string,
    ): Observable<TrainingDefinitionWithLevelsDTO> {
        let definition: unknown;
        try {
            definition = JSON.parse(content);
        } catch {
            return throwError(
                () => new Error('The selected file is not well-formed JSON'),
            );
        }
        return this.http.post<TrainingDefinitionWithLevelsDTO>(
            `${this.trainingImportEndpointUri}/${this.trainingDefinitionUriExtension}`,
            definition,
            { context: IMPORT_REQUEST_CONTEXT },
        );
    }

    /**
     * Sends http request to delete training definition
     * @param id id of training definition which should be deleted
     */
    delete(id: number): Observable<any> {
        return this.http.delete(`${this.trainingDefsEndpointUri}/${id}`, {
            headers: this.createDefaultHeaders(),
        });
    }

    /**
     * Sends http request to clone training definition
     * @param id id of training definition which should be cloned.
     * @param title title of new cloned training definition
     */
    clone(id: number, title: string): Observable<number> {
        let params = new HttpParams();
        params = params.append('title', title);
        return this.http.post<number>(
            `${this.trainingDefsEndpointUri}/${id}`,
            {},
            {
                params,
                headers: this.createDefaultHeaders(),
            },
        );
    }

    /**
     * Sends http request to overwrite a training definition and all its levels in one write.
     * The levels sent are the complete ordered list; a level without an id is created and a stored
     * level that is left out is deleted.
     * @param trainingDefinition definition holding the edited fields, its levels and the version it was read at
     */
    update(
        trainingDefinition: TrainingDefinitionWithLevels,
        pendingUploads: readonly PendingAttachmentUpload[] = [],
    ): Observable<TrainingDefinitionWithLevels> {
        return this.saveBody(
            TrainingDefinitionMapper.toUpdateDTO(trainingDefinition),
            pendingUploads,
        ).pipe(
            switchMap((body) =>
                this.crczpHttp
                    .put<
                        TrainingDefinitionUpdateDTO | FormData,
                        TrainingDefinitionWithLevelsDTO
                    >(
                        `${this.trainingDefsEndpointUri}/${trainingDefinition.id}`,
                        'Update training definition',
                    )
                    .withBody(body)
                    .setExpectedErrors([BUDGET_EXCEEDED_STATUS])
                    .withMapper((response) =>
                        TrainingDefinitionMapper.withLevelsFromDTO(response),
                    )
                    .execute(),
            ),
            withAttachmentSaveMessages(),
        );
    }

    /**
     * Sends http request to create new training definition together with its levels
     * @param trainingDefinition training definition which should be created, its levels included
     */
    create(
        trainingDefinition: TrainingDefinitionWithLevels,
        pendingUploads: readonly PendingAttachmentUpload[] = [],
    ): Observable<TrainingDefinitionWithLevels> {
        return this.saveBody(
            TrainingDefinitionMapper.toCreateDTO(trainingDefinition),
            pendingUploads,
        ).pipe(
            switchMap((body) =>
                this.crczpHttp
                    .post<
                        TrainingDefinitionCreateDTO | FormData,
                        TrainingDefinitionWithLevelsDTO
                    >(this.trainingDefsEndpointUri, 'Create training definition')
                    .withBody(body)
                    .setExpectedErrors([BUDGET_EXCEEDED_STATUS])
                    .withMapper((response) =>
                        TrainingDefinitionMapper.withLevelsFromDTO(response),
                    )
                    .execute(),
            ),
            withAttachmentSaveMessages(),
        );
    }

    private saveBody<Definition>(
        definition: Definition,
        pendingUploads: readonly PendingAttachmentUpload[],
    ): Observable<Definition | FormData> {
        return pendingUploads.length > 0
            ? multipartBodyOf(definition, pendingUploads)
            : of(definition);
    }

    private createDefaultHeaders() {
        return new HttpHeaders().set('Accept', '*/*');
    }
}
