import { and, eq, inArray, sql } from 'drizzle-orm';
import { commandTable, eventTables } from '../schema/schema';
import { EventCacheDb } from '../../cache.interface';

/**
 * Reads the ids of the runs that have a start or an end event cached for the instance, in one
 * indexed query over the two tables holding a single row per run.
 *
 * @param db Event-cache database handle.
 * @param instanceId Instance whose cached runs are listed.
 * @returns Distinct run ids present in the cache.
 */
export async function getCachedRunIds(db: EventCacheDb, instanceId: number): Promise<number[]> {
    const rows = await db.all(sql`
        SELECT training_run_id FROM training_run_started WHERE instance_id = ${instanceId}
        UNION
        SELECT training_run_id FROM training_run_ended WHERE instance_id = ${instanceId}
    `);
    return rows.map((row) => Number((row as unknown[])[0]));
}

/**
 * Deletes every cached event row of the given runs within the instance, atomically in one batch.
 * Watermarks are left untouched, so the next sync still fetches only newer events.
 *
 * @param db Event-cache database handle.
 * @param instanceId Instance owning the runs.
 * @param runIds Runs whose rows are removed; nothing is executed when empty.
 */
export async function deleteRuns(db: EventCacheDb, instanceId: number, runIds: number[]): Promise<void> {
    if (runIds.length === 0) return;
    const runKeyedTables = Object.values(eventTables).filter((table) => table !== commandTable);
    const statements = runKeyedTables.map((table) =>
        db
            .delete(table)
            .where(and(eq(table.instance_id, instanceId), inArray(table.training_run_id, runIds))),
    );
    await db.batch(statements as unknown as Parameters<typeof db.batch>[0]);
}
