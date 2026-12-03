// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeCacheDb, type TestCacheDb } from '../../../integration/sqlite-test-db';
import {
    countRows,
    countWatermarks,
    makeCommandRow,
    makeLevelStartedRow,
} from '../../../integration/cache-test-fixtures';
import { RawEventRow } from '../../cache.interface';
import { insert } from './insert-operator';
import { deleteRuns, getCachedRunIds } from './stale-run-operator';

let cache: TestCacheDb;

const makeStartedRow = (overrides: Partial<RawEventRow>): RawEventRow => ({
    ...makeLevelStartedRow(overrides),
    type: 'TrainingRunStarted',
});

const makeEndedRow = (overrides: Partial<RawEventRow>): RawEventRow => ({
    ...makeLevelStartedRow(overrides),
    type: 'TrainingRunEnded',
    start_time: 1,
    end_time: 2,
});

beforeEach(async () => {
    cache = await makeCacheDb();
});

afterEach(() => {
    cache.close();
});

describe('getCachedRunIds', () => {
    it('lists the distinct runs of the instance only', async () => {
        await insert(cache.db, [
            makeStartedRow({ instance_id: 1, training_run_id: 10 }),
            makeEndedRow({ instance_id: 1, training_run_id: 10 }),
            makeEndedRow({ instance_id: 1, training_run_id: 20 }),
            makeStartedRow({ instance_id: 2, training_run_id: 30 }),
        ]);

        expect((await getCachedRunIds(cache.db, 1)).sort()).toEqual([10, 20]);
    });

    it('lists a run that has only a level event cached', async () => {
        await insert(cache.db, [makeLevelStartedRow({ instance_id: 1, training_run_id: 40 })]);

        expect(await getCachedRunIds(cache.db, 1)).toEqual([40]);
    });
});

describe('deleteRuns', () => {
    it('removes the rows of the given runs and keeps other runs, instances, commands and watermarks', async () => {
        await insert(cache.db, [
            makeLevelStartedRow({ instance_id: 1, training_run_id: 10 }),
            makeLevelStartedRow({ instance_id: 1, training_run_id: 20 }),
            makeLevelStartedRow({ instance_id: 2, training_run_id: 10 }),
            makeCommandRow({ instance_id: 1 }),
        ]);

        await deleteRuns(cache.db, 1, [10]);

        expect(await countRows(cache.db, 'level_started', 1)).toBe(1);
        expect(await countRows(cache.db, 'level_started', 2)).toBe(1);
        expect(await countRows(cache.db, 'command', 1)).toBe(1);
        expect(await countWatermarks(cache.db, 1)).toBe(2);
    });

    it('is a no-op without runs', async () => {
        await insert(cache.db, [makeLevelStartedRow({ instance_id: 1 })]);

        await deleteRuns(cache.db, 1, []);

        expect(await countRows(cache.db, 'level_started', 1)).toBe(1);
    });
});
