import { AXIS_PADDING_MS } from '../config/ui.config';
import { BarWithLag } from '../types/bar.types';
import { EventRow } from '../types/event.types';

/**
 * Tells whether at least one bar is still running (its run has neither
 * completed nor ended).
 *
 * @param bars - Lag-classified bars.
 * @returns `true` when any bar is running.
 */
export function hasRunningBar(bars: readonly BarWithLag[]): boolean {
    return bars.some((bar) => bar.isRunning);
}

/**
 * Computes the X-axis window bounds from the available data.
 *
 * With events the window starts at the first event:
 *   startMs = firstEventTs - AXIS_PADDING_MS
 * and ends at the last event, or at the current time when a run is still
 * running and that time is later:
 *   endMs = lastEventTs                + AXIS_PADDING_MS   (no run running)
 *   endMs = max(lastEventTs, nowMs)    + AXIS_PADDING_MS   (a run running)
 *
 * Without events the window spans from the instance start to the current
 * wall-clock time, padded on both sides by AXIS_PADDING_MS, so the axis
 * stays anchored before activity begins.
 *
 * Events are assumed to be sorted ascending by timestamp (as guaranteed
 * by the events-source ORDER BY clause), so first/last timestamp lookup
 * is O(1).
 *
 * @param instanceStartMs - Instance start time in milliseconds; used only when there are no events.
 * @param events          - Raw event rows from the events source.
 * @param nowMs           - Current wall-clock time in milliseconds; used when there are no events or a run is running.
 * @param hasRunningRun   - Whether at least one run is still running.
 * @returns The axis window `{ startMs, endMs }`.
 */
export function computeAxisWindow(
    instanceStartMs: number,
    events: readonly EventRow[],
    nowMs: number,
    hasRunningRun: boolean,
): { readonly startMs: number; readonly endMs: number } {
    if (events.length === 0) {
        return {
            startMs: instanceStartMs - AXIS_PADDING_MS,
            endMs: nowMs + AXIS_PADDING_MS,
        };
    }

    const lastEventTs = events[events.length - 1].timestamp;
    const windowEnd = hasRunningRun ? Math.max(lastEventTs, nowMs) : lastEventTs;

    return {
        startMs: events[0].timestamp - AXIS_PADDING_MS,
        endMs: windowEnd + AXIS_PADDING_MS,
    };
}
