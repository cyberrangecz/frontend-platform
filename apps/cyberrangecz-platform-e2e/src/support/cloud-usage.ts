import type { ApiClient } from './api/api-client';
import { environment } from './environment';

const AUDITED_RESOURCES = ['ram', 'vcpu', 'instances'] as const;

type AuditedResource = (typeof AUDITED_RESOURCES)[number];
type ResourceAmounts = Record<AuditedResource, number>;

/** Largest rounding error of one pool's usage share, as a fraction of the project limit. */
const SHARE_ROUNDING = 0.0005;
/** Largest rounding of one virtual machine's flavor RAM, in the unit the quota counts RAM in. */
const FLAVOR_RAM_ROUNDING = 0.1;
/** Longest time the unaccounted usage is given to return to its baseline. */
export const SETTLE_TIMEOUT_MILLISECONDS = 10 * 60_000;
const SETTLE_INTERVAL_MILLISECONDS = 30_000;
/** Longest time the cloud is given to free the RAM the sandboxes about to be allocated need. */
const HEADROOM_TIMEOUT_MILLISECONDS = 5 * 60_000;
const HEADROOM_INTERVAL_MILLISECONDS = 15_000;

interface Quota {
    limit: number;
    in_use: number;
}

type Quotas = Record<AuditedResource, Quota>;

/** A pool's estimated usage as shares of the project limits; the shares are null when the sandbox service has no estimate. */
interface PoolUsage {
    id: number;
    hardware_usage: Record<AuditedResource, string | null> | null;
}

/** Cloud usage the platform's sandboxes do not account for, read at one moment. */
export interface UnaccountedUsage {
    amounts: ResourceAmounts;
    inUse: ResourceAmounts;
    limits: ResourceAmounts;
    /** Pools whose usage the reading added up. */
    estimatedPoolCount: number;
    /** Virtual machines the estimated pools account for. */
    accountedInstances: number;
    unestimatedPoolIds: number[];
}

const mapResources = (amount: (resource: AuditedResource) => number): ResourceAmounts =>
    Object.fromEntries(AUDITED_RESOURCES.map((resource) => [resource, amount(resource)])) as ResourceAmounts;

const isUnestimated = (usage: PoolUsage['hardware_usage']): boolean => usage === null || usage.ram === null;

async function readQuotas(sandbox: ApiClient): Promise<Quotas> {
    return (await sandbox.get<{ quotas: Quotas }>('/info')).quotas;
}

/** Reads the project total less every pool's estimated usage. */
export async function readUnaccountedUsage(sandbox: ApiClient): Promise<UnaccountedUsage> {
    const quotas = await readQuotas(sandbox);
    const pools = await sandbox.getAll<PoolUsage>('/pools');
    const estimated = pools.filter((pool) => !isUnestimated(pool.hardware_usage));
    const accounted = mapResources((resource) =>
        estimated.reduce((sum, pool) => sum + Number(pool.hardware_usage?.[resource] ?? 0) * quotas[resource].limit, 0),
    );
    return {
        amounts: mapResources((resource) => quotas[resource].in_use - accounted[resource]),
        inUse: mapResources((resource) => quotas[resource].in_use),
        limits: mapResources((resource) => quotas[resource].limit),
        estimatedPoolCount: estimated.length,
        accountedInstances: accounted.instances,
        unestimatedPoolIds: pools.filter((pool) => isUnestimated(pool.hardware_usage)).map((pool) => pool.id),
    };
}

/**
 * Largest difference per resource still read as unchanged: the rounding of every estimated pool's
 * usage share, and for RAM also the flavor rounding of every virtual machine the pools account for.
 */
function tolerance(baseline: UnaccountedUsage, current: UnaccountedUsage): ResourceAmounts {
    const poolCount = Math.max(baseline.estimatedPoolCount, current.estimatedPoolCount);
    const instances = Math.max(baseline.accountedInstances, current.accountedInstances);
    return mapResources(
        (resource) =>
            SHARE_ROUNDING * current.limits[resource] * poolCount + (resource === 'ram' ? FLAVOR_RAM_ROUNDING * instances : 0),
    );
}

const changedResources = (baseline: UnaccountedUsage, current: UnaccountedUsage): AuditedResource[] => {
    const allowed = tolerance(baseline, current);
    return AUDITED_RESOURCES.filter(
        (resource) => Math.abs(current.amounts[resource] - baseline.amounts[resource]) > allowed[resource],
    );
};

export const describeUsage = (usage: UnaccountedUsage): string =>
    AUDITED_RESOURCES.map(
        (resource) =>
            `${resource} ${usage.inUse[resource].toFixed(1)} in use, ${usage.amounts[resource].toFixed(1)} unaccounted`,
    ).join('; ');

function describeChange(baseline: UnaccountedUsage, current: UnaccountedUsage): string {
    const changes = changedResources(baseline, current).map((resource) => {
        const change = current.amounts[resource] - baseline.amounts[resource];
        return `${resource} ${change > 0 ? '+' : ''}${change.toFixed(1)} (${current.inUse[resource].toFixed(1)} in use, ${baseline.inUse[resource].toFixed(1)} at the start)`;
    });
    const unestimated = [...new Set([...baseline.unestimatedPoolIds, ...current.unestimatedPoolIds])];
    const unestimatedNote =
        unestimated.length === 0 ? '' : `; pools without a usage estimate, counted as none: ${unestimated.join(', ')}`;
    return `Cloud usage no sandbox accounts for changed during the run: ${changes.join(', ')}${unestimatedNote}`;
}

/**
 * Rereads the unaccounted usage until it matches the baseline within the tolerance.
 *
 * @returns The matching reading.
 * @throws {Error} When the usage does not return within the settle timeout, naming each changed resource.
 */
export async function expectUsageReturnsTo(sandbox: ApiClient, baseline: UnaccountedUsage): Promise<UnaccountedUsage> {
    const deadline = Date.now() + SETTLE_TIMEOUT_MILLISECONDS;
    let current = await readUnaccountedUsage(sandbox);
    while (changedResources(baseline, current).length > 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, SETTLE_INTERVAL_MILLISECONDS));
        current = await readUnaccountedUsage(sandbox);
    }
    if (changedResources(baseline, current).length > 0) {
        throw new Error(describeChange(baseline, current));
    }
    return current;
}

/**
 * Waits until the cloud has the RAM that the given number of sandboxes of the shared sandbox
 * definition need, which absorbs a sandbox removal that frees its quota with a delay.
 *
 * @param sandboxCount Sandboxes about to be allocated; at least 1.
 * @throws {Error} When the free RAM stays too low for the headroom timeout, naming the free and the needed RAM.
 */
export async function awaitRamHeadroom(sandbox: ApiClient, sandboxCount = 1): Promise<void> {
    const needed = sandboxCount * environment.sandboxRam;
    const deadline = Date.now() + HEADROOM_TIMEOUT_MILLISECONDS;
    for (;;) {
        const { limit, in_use: inUse } = (await readQuotas(sandbox)).ram;
        const free = limit - inUse;
        if (free >= needed) {
            return;
        }
        if (Date.now() >= deadline) {
            throw new Error(
                `The cloud kept too little free RAM for ${sandboxCount} sandbox(es): ${free.toFixed(1)} free, ${needed.toFixed(1)} needed`,
            );
        }
        await new Promise((resolve) => setTimeout(resolve, HEADROOM_INTERVAL_MILLISECONDS));
    }
}
