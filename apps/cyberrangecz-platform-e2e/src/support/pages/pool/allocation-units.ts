import { type ApiAnswer, type ApiClient, describeAnswer } from '../../api/api-client';
import { awaitRamHeadroom } from '../../cloud-usage';
import { environment } from '../../environment';
import type { AllocationUnitRecord } from './pool-data';

const UNIT_POLL_MILLISECONDS = 5_000;
const UNIT_PAGE_SIZE = 50;

/** Sandbox service header that allocates one sandbox owned by the caller in the pool of a training. */
export const TRAINING_ACCESS_TOKEN_HEADER = 'X-Training-Access-Token';

const unitsPath = (poolId: number) => `/pools/${poolId}/sandbox-allocation-units`;

const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const isAccepted = (answer: ApiAnswer, alsoAccepted: readonly number[] = []): boolean =>
    (answer.status >= 200 && answer.status < 300) || alsoAccepted.includes(answer.status);

/**
 * Starts the given number of sandbox builds in a pool, once the cloud has the RAM for them, and
 * answers the ids of the new allocation units.
 */
export async function allocateUnits(sandbox: ApiClient, poolId: number, count: number): Promise<number[]> {
    await awaitRamHeadroom(sandbox, count);
    const units = await sandbox.post<AllocationUnitRecord[]>(unitsPath(poolId), undefined, { count });
    return units.map((unit) => unit.id);
}

/**
 * Lists the allocation units of a pool; with `goneAsEmpty`, a pool that no longer exists has none.
 *
 * @throws {Error} When the list answers with any other status than 200, or 404 under `goneAsEmpty`, describing the answer.
 */
async function readUnits(sandbox: ApiClient, poolId: number, goneAsEmpty: boolean): Promise<AllocationUnitRecord[]> {
    const answer = await sandbox.answer('GET', unitsPath(poolId), { query: { page_size: UNIT_PAGE_SIZE } });
    if (answer.status === 404 && goneAsEmpty) {
        return [];
    }
    if (answer.status !== 200) {
        throw new Error(`Listing the units of pool ${poolId} answered ${describeAnswer(answer)}`);
    }
    return (answer.body as { results: AllocationUnitRecord[] }).results;
}

/**
 * Lists the allocation units of a pool.
 *
 * @throws {Error} When the list answers with any status other than 200, describing the answer.
 */
export function listUnits(sandbox: ApiClient, poolId: number): Promise<AllocationUnitRecord[]> {
    return readUnits(sandbox, poolId, false);
}

/** Names each unit with the stage states of its allocation and, once one started, of its cleanup. */
export function describeUnitStages(units: readonly AllocationUnitRecord[]): string {
    if (units.length === 0) {
        return 'no units';
    }
    return units
        .map(
            (unit) =>
                `unit ${unit.id} allocation ${unit.allocation_request.stages.join('/')}` +
                (unit.cleanup_request === null ? '' : `, cleanup ${unit.cleanup_request.stages.join('/')}`),
        )
        .join('; ');
}

/**
 * Resolves with the pool's units once they satisfy the predicate.
 *
 * @throws {Error} When the timeout passes first, naming the stage states each unit was left in.
 */
export async function waitForUnits(
    sandbox: ApiClient,
    poolId: number,
    predicate: (units: AllocationUnitRecord[]) => boolean,
    timeout: number = environment.sandboxBuildTimeoutMilliseconds,
): Promise<AllocationUnitRecord[]> {
    const deadline = Date.now() + timeout;
    for (;;) {
        const units = await listUnits(sandbox, poolId);
        if (predicate(units)) {
            return units;
        }
        if (Date.now() >= deadline) {
            throw new Error(`The units of pool ${poolId} did not reach the awaited state: ${describeUnitStages(units)}`);
        }
        await pause(UNIT_POLL_MILLISECONDS);
    }
}

/**
 * The first unit that satisfies the predicate.
 *
 * @throws {Error} When no unit does, naming the stage states of every unit.
 */
export function firstUnit(
    units: readonly AllocationUnitRecord[],
    predicate: (unit: AllocationUnitRecord) => boolean = () => true,
): AllocationUnitRecord {
    const unit = units.find(predicate);
    if (unit === undefined) {
        throw new Error(`No unit is in the awaited state: ${describeUnitStages(units)}`);
    }
    return unit;
}

/**
 * Lists the pool's units and checks that they are still in the state a step starts from.
 *
 * @param state The state the units have to be in, and its name for the failure message.
 * @throws {Error} When the units are no longer in that state, naming it and the stage states each unit was found in.
 */
export async function requireUnitState(
    sandbox: ApiClient,
    poolId: number,
    state: { name: string; holds: (units: readonly AllocationUnitRecord[]) => boolean },
): Promise<AllocationUnitRecord[]> {
    const units = await listUnits(sandbox, poolId);
    if (!state.holds(units)) {
        throw new Error(`The units of pool ${poolId} are no longer ${state.name}: ${describeUnitStages(units)}`);
    }
    return units;
}

/** Waits until every unit of the pool is gone, which means each cleanup ended. */
export async function waitForPoolToDrain(sandbox: ApiClient, poolId: number): Promise<void> {
    await waitForUnits(sandbox, poolId, (units) => units.length === 0);
}

/** Whether the unit's first stage is building and no cleanup started. */
export const isBuilding = (unit: AllocationUnitRecord): boolean =>
    unit.cleanup_request === null && unit.allocation_request.stages.includes('RUNNING');

/** Whether the first stage finished, a later stage is still queued or running and nothing failed, so the build can be cancelled. */
export const isBuildingPastFirstStage = (unit: AllocationUnitRecord): boolean =>
    unit.cleanup_request === null &&
    unit.allocation_request.stages[0] === 'FINISHED' &&
    hasUnfinishedAllocation(unit) &&
    !unit.allocation_request.stages.includes('FAILED');

/** Whether the unit's first stage is running and no cleanup started, so a cleanup request leaves the unit alone. */
export const isInFirstStage = (unit: AllocationUnitRecord): boolean =>
    unit.cleanup_request === null && unit.allocation_request.stages[0] === 'RUNNING';

/** Whether every stage of the unit waits in the queue and no cleanup started. */
export const isQueued = (unit: AllocationUnitRecord): boolean =>
    unit.cleanup_request === null && unit.allocation_request.stages.every((stage) => stage === 'IN_QUEUE');

/** Whether every stage of the unit's allocation finished and no cleanup started. */
export const isReady = (unit: AllocationUnitRecord): boolean =>
    unit.cleanup_request === null && unit.allocation_request.stages.every((stage) => stage === 'FINISHED');

/** Whether a stage of the unit's allocation is still queued or running. */
export const hasUnfinishedAllocation = (unit: AllocationUnitRecord): boolean =>
    unit.allocation_request.stages.some((stage) => stage === 'RUNNING' || stage === 'IN_QUEUE');

const hasFailedCleanup = (unit: AllocationUnitRecord): boolean =>
    unit.cleanup_request?.stages.includes('FAILED') ?? false;

/** Describes each unit by the error its cleanup stage recorded, or by its cleanup stage states. */
async function describeCleanups(sandbox: ApiClient, units: readonly AllocationUnitRecord[]): Promise<string> {
    const descriptions = await Promise.all(
        units.map(async (unit) => {
            if (unit.cleanup_request === null) {
                return `unit ${unit.id}: no cleanup started`;
            }
            const stage = await sandbox.answer('GET', `/cleanup-requests/${unit.cleanup_request.id}/stages/terraform`);
            const errorMessage = stage.status === 200 ? (stage.body as { error_message?: string | null }).error_message : null;
            return `unit ${unit.id}: ${errorMessage ?? `cleanup stages ${unit.cleanup_request.stages.join(', ')}`}`;
        }),
    );
    return descriptions.join('; ');
}

/**
 * Removes the pool and every sandbox in it. Unfinished allocations are cancelled first, since the
 * sandbox service refuses to clean up a sandbox whose first stage is running; the forced deletion
 * then cleans up every unit and removes the pool once the cleanups end, and the final deletion
 * removes a pool still left.
 *
 * @throws {Error} When either deletion answers with a status other than 2xx or 404, naming the
 * status and body; or when a cleanup failed or the units outlive the build timeout, naming each
 * unit left with its cleanup error, such as the cloud resources the cleanup could not delete.
 */
export async function deletePool(sandbox: ApiClient, poolId: number): Promise<void> {
    await sandbox.answer('POST', `/pools/${poolId}/cancel-allocations`);
    const forcedDeletion = await sandbox.answer('DELETE', `/pools/${poolId}`, { query: { force: true } });
    if (!isAccepted(forcedDeletion, [404])) {
        throw new Error(`Forced deletion of pool ${poolId} answered ${describeAnswer(forcedDeletion)}`);
    }
    const deadline = Date.now() + environment.sandboxBuildTimeoutMilliseconds;
    let units = await readUnits(sandbox, poolId, true);
    while (units.length > 0 && !units.some(hasFailedCleanup) && Date.now() < deadline) {
        await pause(UNIT_POLL_MILLISECONDS);
        units = await readUnits(sandbox, poolId, true);
    }
    if (units.length > 0) {
        throw new Error(`Pool ${poolId} kept units after its cleanup: ${await describeCleanups(sandbox, units)}`);
    }
    const deletion = await sandbox.answer('DELETE', `/pools/${poolId}`);
    if (!isAccepted(deletion, [404])) {
        throw new Error(`Deletion of pool ${poolId} answered ${describeAnswer(deletion)}`);
    }
}
