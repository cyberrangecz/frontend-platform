import { EMPTY, firstValueFrom, lastValueFrom, of, throwError } from 'rxjs';
import { CacheService } from '../../cache/cache.interface';
import { InstanceRunIdsApi } from '../../sync/impl/instance-run-ids-api';
import { StaleRunReconciler } from './stale-run-reconciler';

const INSTANCE_ID = 7;

describe('StaleRunReconciler', () => {
    let cacheService: {
        getCachedRunIds: ReturnType<typeof vi.fn>;
        deleteRuns: ReturnType<typeof vi.fn>;
    };
    let runIdsApi: { fetchRunIds: ReturnType<typeof vi.fn> };
    let reconciler: StaleRunReconciler;

    beforeEach(() => {
        cacheService = {
            getCachedRunIds: vi.fn(),
            deleteRuns: vi.fn().mockReturnValue(of(undefined)),
        };
        runIdsApi = { fetchRunIds: vi.fn() };
        reconciler = Object.create(StaleRunReconciler.prototype);
        Object.assign(reconciler, {
            cacheService: cacheService as unknown as CacheService,
            runIdsApi: runIdsApi as unknown as InstanceRunIdsApi,
        });
    });

    const reconcile = () =>
        lastValueFrom(reconciler.reconcile(INSTANCE_ID), {
            defaultValue: undefined,
        });

    it('deletes, in one call, the cached runs missing from the server list', async () => {
        cacheService.getCachedRunIds.mockReturnValue(of([1, 2, 3]));
        runIdsApi.fetchRunIds.mockReturnValue(of([1, 3]));

        await reconcile();

        expect(runIdsApi.fetchRunIds).toHaveBeenCalledTimes(2);
        expect(cacheService.deleteRuns).toHaveBeenCalledTimes(1);
        expect(cacheService.deleteRuns).toHaveBeenCalledWith(INSTANCE_ID, [2]);
    });

    it('keeps a run missing from the first run list but present in the confirming one', async () => {
        cacheService.getCachedRunIds.mockReturnValue(of([1, 2, 3]));
        runIdsApi.fetchRunIds.mockReturnValueOnce(of([1])).mockReturnValueOnce(of([1, 2]));

        await reconcile();

        expect(cacheService.deleteRuns).toHaveBeenCalledWith(INSTANCE_ID, [3]);
    });

    it('does not request a confirming run list when no run is stale', async () => {
        cacheService.getCachedRunIds.mockReturnValue(of([1]));
        runIdsApi.fetchRunIds.mockReturnValue(of([1]));

        await reconcile();

        expect(runIdsApi.fetchRunIds).toHaveBeenCalledTimes(1);
    });

    it('never deletes a run the server list does not know only because it is newer than the cache', async () => {
        cacheService.getCachedRunIds.mockReturnValue(of([1]));
        runIdsApi.fetchRunIds.mockReturnValue(of([1, 2]));

        await reconcile();

        expect(cacheService.deleteRuns).not.toHaveBeenCalled();
    });

    it('does not request the run list when nothing is cached', async () => {
        cacheService.getCachedRunIds.mockReturnValue(of([]));

        await reconcile();

        expect(runIdsApi.fetchRunIds).not.toHaveBeenCalled();
        expect(cacheService.deleteRuns).not.toHaveBeenCalled();
    });

    it('skips silently and keeps the cache when the run list cannot be loaded', async () => {
        cacheService.getCachedRunIds.mockReturnValue(of([1, 2]));
        runIdsApi.fetchRunIds.mockReturnValue(throwError(() => new Error('403')));

        await expect(reconcile()).resolves.toBeUndefined();

        expect(cacheService.deleteRuns).not.toHaveBeenCalled();
    });

    it('skips silently when the cache read fails', async () => {
        cacheService.getCachedRunIds.mockReturnValue(throwError(() => new Error('cache down')));

        await expect(reconcile()).resolves.toBeUndefined();

        expect(runIdsApi.fetchRunIds).not.toHaveBeenCalled();
    });

    it('reads the cache before requesting the run list', async () => {
        const order: string[] = [];
        cacheService.getCachedRunIds.mockImplementation(() => (order.push('cache'), of([1])));
        runIdsApi.fetchRunIds.mockImplementation(() => (order.push('server'), of([1])));

        await reconcile();

        expect(order).toEqual(['cache', 'server']);
    });
});
