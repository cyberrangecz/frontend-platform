import { HttpClient, HttpContext } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { ResponseHeaderContentDispositionReader } from '@sentinel/common';
import { saveAs } from 'file-saver';
import { OffsetPaginationEvent, PortalConfig } from '@crczp/utils';
import {
    Lock,
    SandboxInstance,
    SandboxKeyPair,
    SandboxVpnCommand,
} from '@crczp/sandbox-model';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { LockDTO } from '../../dto/sandbox-instance/lock-dto';
import { SandboxInstanceDTO } from '../../dto/sandbox-instance/sandbox-instance-dto';
import { SandboxKeyPairDTO } from '../../dto/sandbox-instance/sandbox-key-pair-dto';
import { SandboxVpnCommandDTO } from '../../dto/sandbox-instance/sandbox-vpn-command-dto';
import { SandboxInstanceMapper } from '../../mappers/sandbox-instance/sandbox-instance-mapper';
import { LockMapper } from '../../mappers/sandbox-instance/lock-mapper';
import { SandboxKeyPairMapper } from '../../mappers/sandbox-instance/sandbox-key-pair-mapper';
import { sandboxVpnCommandMapper } from '../../mappers/sandbox-instance/sandbox-vpn-command-mapper';
import {
    CRCZPHttpService,
    DjangoResourceDTO,
    handleJsonError,
    OffsetPaginatedResource,
    PaginationMapper,
    ParamsBuilder,
    backgroundRequestContext,
    SKIPPED_ERROR_CODES,
} from '@crczp/api-common';
import { PoolLockSort, SandboxInstanceSort } from '../sorts';

/**
 * Service abstracting http communication with sandbox instances endpoints.
 */
@Injectable()
export class SandboxInstanceApi {
    private readonly http = inject(HttpClient);
    private readonly crczpHttp = inject(CRCZPHttpService);

    private readonly sandboxInstancesUriExtension = 'sandboxes';
    private readonly locksUriExtension = 'lock';

    private readonly poolsEndpointUri: string;
    private readonly sandboxEndpointUri: string;
    private readonly unitsEndpointUri: string;

    constructor() {
        const sandboxBasePath = inject(PortalConfig).basePaths.sandbox;
        this.poolsEndpointUri = `${sandboxBasePath}/pools`;
        this.sandboxEndpointUri = `${sandboxBasePath}/sandboxes`;
        this.unitsEndpointUri = `${sandboxBasePath}/sandbox-allocation-units`;
    }

    /**
     * Sends http request to retrieve all sandbox instances of pool on specified page of a pagination
     * @param poolId id of the associated pool
     * @param pagination requested pagination
     * @param background true when a repeating background poll issues the request
     */
    getSandboxes(
        poolId: number,
        pagination: OffsetPaginationEvent<SandboxInstanceSort>,
        background = false,
    ): Observable<OffsetPaginatedResource<SandboxInstance>> {
        return this.http
            .get<DjangoResourceDTO<SandboxInstanceDTO>>(
                `${this.poolsEndpointUri}/${poolId}/${this.sandboxInstancesUriExtension}`,
                {
                    params: ParamsBuilder.djangoPaginationParams(pagination),
                    context: backgroundRequestContext(background),
                },
            )
            .pipe(
                map(
                    (response) =>
                        new OffsetPaginatedResource<SandboxInstance>(
                            SandboxInstanceMapper.fromDTOs(response.results),
                            PaginationMapper.fromDjangoDTO(response),
                        ),
                ),
            );
    }

    /**
     * Sends http request to retrieve sandbox instance by id
     * @param sandboxUuid id of the sandbox instance
     * @param expectedErrors HTTP status codes the caller handles itself, left unreported
     */
    getSandbox(
        sandboxUuid: string,
        expectedErrors: number[] = [],
    ): Observable<SandboxInstance> {
        return this.http
            .get<SandboxInstanceDTO>(
                `${this.sandboxEndpointUri}/${sandboxUuid}`,
                {
                    context: new HttpContext().set(
                        SKIPPED_ERROR_CODES,
                        expectedErrors,
                    ),
                },
            )
            .pipe(map((response) => SandboxInstanceMapper.fromDTO(response)));
    }

    /**
     * Sends http request to unlock a sandbox instance
     * @param sandboxId id of the sandbox instance to unlock
     */
    unlockSandbox(sandboxId: number): Observable<any> {
        return this.http.delete(
            `${this.unitsEndpointUri}/${sandboxId}/${this.locksUriExtension}`,
        );
    }

    /**
     * Sends http request to lock a sandbox instance
     * @param sandboxId id of the sandbox instance to lock
     */
    lockSandbox(sandboxId: number): Observable<Lock> {
        return this.http
            .post<LockDTO>(
                `${this.unitsEndpointUri}/${sandboxId}/${this.locksUriExtension}`,
                {},
            )
            .pipe(map((response) => LockMapper.fromDTO(response)));
    }

    /**
     * Sends http request to get a user key-pair
     * @param sandboxId id of the sandbox instance to lock
     */
    getSandboxUserKeyPair(sandboxId: number): Observable<SandboxKeyPair> {
        return this.http
            .get<SandboxKeyPairDTO>(
                `${this.sandboxEndpointUri}/${sandboxId}/key-pairs/user`,
            )
            .pipe(map((response) => SandboxKeyPairMapper.fromDTO(response)));
    }

    /**
     * Sends http request to get locks for given sandbox
     * @param sandboxId id of the sandbox instance to lock
     * @param pagination requested pagination
     */
    getSandboxLocks(
        sandboxId: number,
        pagination: OffsetPaginationEvent<PoolLockSort>,
    ): Observable<OffsetPaginatedResource<Lock>> {
        return this.http
            .get<DjangoResourceDTO<LockDTO>>(
                `${this.unitsEndpointUri}/${sandboxId}/${this.locksUriExtension}`,
                {
                    params: ParamsBuilder.djangoPaginationParams(pagination),
                },
            )
            .pipe(
                map(
                    (response) =>
                        new OffsetPaginatedResource<Lock>(
                            LockMapper.fromDTOs(response.results),
                            PaginationMapper.fromDjangoDTO(response),
                        ),
                ),
            );
    }

    /**
     * Sends http request to get specific lock for given sandbox
     * @param sandboxId id of the sandbox instance to lock
     * @param lockId id of the lock to get
     */
    getSandboxLock(sandboxId: number, lockId: number): Observable<Lock> {
        return this.http
            .get<LockDTO>(
                `${this.sandboxEndpointUri}/${sandboxId}/${this.locksUriExtension}/${lockId}`,
            )
            .pipe(map((response) => LockMapper.fromDTO(response)));
    }

    /**
     * Sends http request to get zip file that contains configurations, key and script for remote ssh access for user
     * @param sandboxUuid id of the sandbox for which remote ssh access is demanded
     */
    getUserSshAccess(sandboxUuid: string): Observable<boolean> {
        return this.http
            .get(`${this.sandboxEndpointUri}/${sandboxUuid}/user-ssh-access`, {
                responseType: 'blob',
                observe: 'response',
            })
            .pipe(
                handleJsonError(),
                map((resp) => {
                    saveAs(
                        resp.body!,
                        ResponseHeaderContentDispositionReader.getFilenameFromResponse(
                            resp,
                            'user-ssh-access.zip',
                        ),
                    );
                    return true;
                }),
            );
    }

    /**
     * Sends http request to get the VPN client configuration granting access to a sandbox. The
     * configuration reports itself unavailable where the sandbox holds no VPN access credential.
     * @param sandboxUuid id of the sandbox for which VPN access is demanded
     */
    getSandboxVpnCommand(sandboxUuid: string): Observable<SandboxVpnCommand> {
        return this.crczpHttp
            .get<SandboxVpnCommandDTO>(
                `${this.sandboxEndpointUri}/${sandboxUuid}/vpn`,
                'Fetching sandbox VPN command',
            )
            .setExpectedErrors([425])
            .withReceiveMapper(sandboxVpnCommandMapper)
            .withCache('5m')
            .execute();
    }
}
