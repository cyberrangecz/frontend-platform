import { describe, expect, it } from 'vitest';
import { AXIS_PADDING_MS } from '../config/ui.config';
import { EventRow } from '../types/event.types';
import { computeAxisWindow } from './axis-window';

const INSTANCE_START = 1_000_000_000_000;
const MINUTE = 60_000;

function eventAt(timestamp: number): EventRow {
    return {
        kind: 'CORRECT_ANSWER',
        key: 'bar' as EventRow['key'],
        trainingRunId: 1 as EventRow['trainingRunId'],
        levelId: 1 as EventRow['levelId'],
        timestamp,
        answer: null,
        hintTitle: null,
        hint: null,
    };
}

describe('computeAxisWindow', () => {
    it('spans from the instance start to now when there are no events', () => {
        const now = INSTANCE_START + 30 * MINUTE;

        expect(computeAxisWindow(INSTANCE_START, [], now, false)).toEqual({
            startMs: INSTANCE_START - AXIS_PADDING_MS,
            endMs: now + AXIS_PADDING_MS,
        });
    });

    it('starts at the first event, not at the instance start', () => {
        const events = [eventAt(INSTANCE_START + 20 * MINUTE), eventAt(INSTANCE_START + 25 * MINUTE)];

        const window = computeAxisWindow(INSTANCE_START, events, INSTANCE_START + 90 * MINUTE, false);

        expect(window.startMs).toBe(INSTANCE_START + 20 * MINUTE - AXIS_PADDING_MS);
    });

    it('ends at the last event when no run is running, however late it is now', () => {
        const events = [eventAt(INSTANCE_START + 20 * MINUTE), eventAt(INSTANCE_START + 25 * MINUTE)];

        const window = computeAxisWindow(INSTANCE_START, events, INSTANCE_START + 90 * MINUTE, false);

        expect(window.endMs).toBe(INSTANCE_START + 25 * MINUTE + AXIS_PADDING_MS);
    });

    it('extends to now while a run is running', () => {
        const events = [eventAt(INSTANCE_START + 20 * MINUTE), eventAt(INSTANCE_START + 25 * MINUTE)];

        const window = computeAxisWindow(INSTANCE_START, events, INSTANCE_START + 90 * MINUTE, true);

        expect(window.endMs).toBe(INSTANCE_START + 90 * MINUTE + AXIS_PADDING_MS);
    });

    it('keeps the last event as the end when now is before it, even with a running run', () => {
        const events = [eventAt(INSTANCE_START + 20 * MINUTE), eventAt(INSTANCE_START + 25 * MINUTE)];

        const window = computeAxisWindow(INSTANCE_START, events, INSTANCE_START + 10 * MINUTE, true);

        expect(window.endMs).toBe(INSTANCE_START + 25 * MINUTE + AXIS_PADDING_MS);
    });

    it('pads a single event on both sides', () => {
        const timestamp = INSTANCE_START + 5 * MINUTE;

        expect(computeAxisWindow(INSTANCE_START, [eventAt(timestamp)], timestamp, false)).toEqual({
            startMs: timestamp - AXIS_PADDING_MS,
            endMs: timestamp + AXIS_PADDING_MS,
        });
    });
});
