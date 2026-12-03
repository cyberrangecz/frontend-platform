import type { Locator, Page, Route } from '@playwright/test';
import { AnalysisDashboard } from '../support/pages/review/analysis-dashboard';
import { expect, test } from '../support/pages/review/review-test';

/** Line ceiling the rich tooltip clamps title and value text to. */
const MAX_LINES = 5;
/** Start of the trainee given name the page receives, which marks the long given name in a tooltip. */
const LONG_GIVEN_NAME_MARKER = 'Perimeter-Gateway';
/** Given name long enough that "given family" is far above the display length limit of a full name. */
const LONG_GIVEN_NAME =
    `${LONG_GIVEN_NAME_MARKER}-host-internal-perimeter-gateway-0001.corp.internal.example.lan who narrates every ` +
    'single step of the engagement in a deliberately overlong name';
/** Short surname the page receives, which marks the trainee in a tooltip. */
const SHORT_FAMILY_NAME = 'Quill-Vexor';
/** Name a tooltip shows for the trainee: the initial of the given name and the surname. */
const ABRIDGED_TRAINEE_NAME = `${LONG_GIVEN_NAME[0]}. ${SHORT_FAMILY_NAME}`;
/** Start of the answer the page receives, which marks the long answer in a tooltip. */
const LONG_ANSWER_MARKER = 'hydra';
/** Answer long enough to wrap past the line ceiling, with long path tokens that must not overflow horizontally. */
const LONG_ANSWER =
    `${LONG_ANSWER_MARKER} -L /usr/share/wordlists/seclists/Usernames/top-usernames-shortlist.txt ` +
    '-P /usr/share/wordlists/seclists/Passwords/Leaked-Databases/rockyou-75.txt ftp://10.0.0.1 ' +
    '-t 16 -f -V -W 30 -w 5 -o /root/engagements/2026/internal/results/ftp-bruteforce-attempt-output.log ' +
    '--threads 16 --timeout 30 --retries 5 --verbose --continue-on-error --output-format json';
/** Pause after a pointer move before the tooltip is read, short enough to beat the chart's next rebuild. */
const SWEEP_PAUSE_MILLISECONDS = 50;

interface TextMetrics {
    /** Computed line clamp, for example "5". */
    lineClamp: string;
    lineHeight: number;
    /** Visible, clamped box height. */
    clientHeight: number;
    /** Full, unclamped content height. */
    scrollHeight: number;
    right: number;
}

/** Reads the layout metrics that tell whether an element wrapped and clamped rather than overflowed. */
function readTextMetrics(text: Locator): Promise<TextMetrics> {
    return text.evaluate((element) => {
        const style = getComputedStyle(element);
        return {
            lineClamp: style.getPropertyValue('-webkit-line-clamp').trim() || style.getPropertyValue('line-clamp').trim(),
            lineHeight: parseFloat(style.getPropertyValue('line-height')),
            clientHeight: element.clientHeight,
            scrollHeight: element.scrollHeight,
            right: element.getBoundingClientRect().right,
        };
    });
}

/** Reads how far an element's content overflows its own box horizontally. */
function readHorizontalOverflow(element: Locator): Promise<{ scrollWidth: number; clientWidth: number; right: number }> {
    return element.evaluate((node) => ({
        scrollWidth: node.scrollWidth,
        clientWidth: node.clientWidth,
        right: node.getBoundingClientRect().right,
    }));
}

/**
 * Expects a long text wrapped onto several lines, clamped to the line ceiling with its overflow
 * hidden, so the ellipsis shows, and ending inside its surface horizontally.
 */
async function expectClampedWithinSurface(text: Locator, surface: Locator): Promise<void> {
    const metrics = await readTextMetrics(text);
    const surfaceRight = (await readHorizontalOverflow(surface)).right;

    expect(metrics.lineClamp).toBe(String(MAX_LINES));
    expect(metrics.clientHeight, 'wrapped onto several lines').toBeGreaterThan(metrics.lineHeight * 2);
    expect(metrics.clientHeight, 'no taller than the line ceiling').toBeLessThanOrEqual(metrics.lineHeight * (MAX_LINES + 1));
    expect(metrics.scrollHeight, 'content cut off by the clamp').toBeGreaterThan(metrics.clientHeight + 1);
    expect(metrics.right, 'ends inside the surface').toBeLessThanOrEqual(surfaceRight + 1);
}

async function expectNoHorizontalOverflow(surface: Locator): Promise<void> {
    const { scrollWidth, clientWidth } = await readHorizontalOverflow(surface);
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1);
}

/** Rewrites what the page receives: every trainee gets a very long given name and a short surname. */
async function rewriteTraineeNames(page: Page): Promise<void> {
    await page.route(
        (url) => url.pathname.endsWith('/users') && url.searchParams.has('ids'),
        async (route) => {
            const response = await route.fetch();
            const users = (await response.json()) as Record<string, unknown>[];
            await route.fulfill({ response, json: users.map((user) => ({ ...user, given_name: LONG_GIVEN_NAME, family_name: SHORT_FAMILY_NAME })) });
        },
    );
}

/**
 * Lengthens every submitted answer in the instance's events the page receives, so a tooltip shows an answer
 * far longer than its surface. Resolves to a function that removes the rewrite.
 */
async function rewriteEventAnswers(page: Page, instanceId: number): Promise<() => Promise<void>> {
    const matchesEvents = (url: URL): boolean => url.pathname.endsWith(`/training-instances/${instanceId}/events`);
    const lengthenAnswers = async (route: Route): Promise<void> => {
        const response = await route.fetch();
        const events = (await response.json()) as Record<string, unknown>[];
        await route.fulfill({
            response,
            json: events.map((event) => ('answer_content' in event ? { ...event, answer_content: LONG_ANSWER } : event)),
        });
    };
    await page.route(matchesEvents, lengthenAnswers);
    return () => page.unroute(matchesEvents, lengthenAnswers);
}

/** Fill colour of a finished level bar as red, green and blue channels. */
const BAR_FILL_COLOR = [167, 200, 223] as const;
/** Largest per-channel distance from the bar fill colour that still counts as bar. */
const BAR_COLOR_TOLERANCE = 12;
/** Narrowest run of bar coloured device pixels worth hovering. */
const MIN_BAR_RUN_PIXELS = 2;
/** Vertical distance in CSS pixels between the canvas lines scanned for bars. */
const SCAN_LINE_SPACING = 2;
/** Plot margins of the progress chart in CSS pixels, outside which no bar is drawn. */
const PLOT_MARGIN = { top: 84, right: 40, bottom: 64, left: 200 };
/** Smallest per-channel distance from the plot background that makes a pixel ink. */
const INK_CHANNEL_THRESHOLD = 40;
/** Widest line in CSS pixels that counts as a gridline or the now line rather than a drawn mark. */
const MAX_GRIDLINE_CSS_PIXELS = 3;
/** Share of the band's length a line of ink must cover to count as spanning it. */
const GRIDLINE_SPAN_SHARE = 0.9;
/** Zoom rounds, each followed by a sweep, before the chart part gives up. */
const MAX_ZOOM_ROUNDS = 6;
/** Time budget of the whole zoom and sweep search. */
const SWEEP_DEADLINE_MILLISECONDS = 90_000;
/** Control-wheel notches per zoom round. */
const ZOOM_NOTCHES_PER_ROUND = 5;
/** Pause between wheel notches, longer than the chart's zoom throttle so no notch is merged away. */
const ZOOM_NOTCH_PAUSE_MILLISECONDS = 130;
/** Most bar runs hovered in one sweep. */
const MAX_HOVERS_PER_SWEEP = 30;
const TOOLTIP_SURFACE_SELECTOR = 'div[style*="max-width:24rem"]';

interface Point {
    x: number;
    y: number;
}

interface ChartTooltipSnapshot {
    text: string;
    scrollWidth: number;
    clientWidth: number;
    /** Text of the line clamped span holding the trainee name, null when there is none. */
    clampedName: string | null;
}

/**
 * Reads, in one page evaluation, the visible chart tooltip that shows the abridged trainee name, so a chart
 * rebuild cannot hide it between the read and the checks. Null when no such tooltip is shown.
 */
function readChartTooltipSnapshot(page: Page): Promise<ChartTooltipSnapshot | null> {
    return page.evaluate(
        ({ selector, traineeName }) => {
            for (const surface of document.querySelectorAll<HTMLElement>(selector)) {
                const text = surface.textContent ?? '';
                if (!text.includes(traineeName) || getComputedStyle(surface).visibility !== 'visible') {
                    continue;
                }
                if (surface.getBoundingClientRect().width <= 0) {
                    continue;
                }
                const clampedSpan = [...surface.querySelectorAll('span[style*="line-clamp"]')].find((span) =>
                    span.textContent?.includes(traineeName),
                );
                return {
                    text,
                    scrollWidth: surface.scrollWidth,
                    clientWidth: surface.clientWidth,
                    clampedName: clampedSpan?.textContent ?? null,
                };
            }
            return null;
        },
        { selector: TOOLTIP_SURFACE_SELECTOR, traineeName: ABRIDGED_TRAINEE_NAME },
    );
}

/**
 * Finds the page points at the centre of every horizontal run of bar coloured pixels the chart canvas
 * draws inside its plot, widest run first. Bars can be far narrower than any fixed pointer grid, so the
 * pointer is aimed at what the canvas actually painted.
 */
function findBarRuns(chart: Locator): Promise<Point[]> {
    return chart.evaluate(
        (node, { color, tolerance, minimumRun, lineSpacing, margin }) => {
            const canvas = node as HTMLCanvasElement;
            const context = canvas.getContext('2d');
            if (!context) {
                return [];
            }
            const rect = canvas.getBoundingClientRect();
            const scaleX = canvas.width / rect.width;
            const scaleY = canvas.height / rect.height;
            const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
            const firstDeviceX = Math.floor(margin.left * scaleX);
            const endDeviceX = Math.floor((rect.width - margin.right) * scaleX);
            const runs: { x: number; y: number; length: number }[] = [];
            for (let line = margin.top + lineSpacing / 2; line < rect.height - margin.bottom; line += lineSpacing) {
                const deviceY = Math.floor(line * scaleY);
                let runStart = -1;
                for (let deviceX = firstDeviceX; deviceX <= endDeviceX; deviceX++) {
                    const offset = (deviceY * canvas.width + deviceX) * 4;
                    const isBar =
                        deviceX < endDeviceX &&
                        pixels[offset + 3] > 200 &&
                        color.every((channel, index) => Math.abs(pixels[offset + index] - channel) <= tolerance);
                    if (isBar && runStart < 0) {
                        runStart = deviceX;
                    } else if (!isBar && runStart >= 0) {
                        const length = deviceX - runStart;
                        if (length >= minimumRun) {
                            runs.push({ x: rect.left + (runStart + length / 2) / scaleX, y: rect.top + line, length });
                        }
                        runStart = -1;
                    }
                }
            }
            return runs.sort((first, second) => second.length - first.length);
        },
        {
            color: BAR_FILL_COLOR,
            tolerance: BAR_COLOR_TOLERANCE,
            minimumRun: MIN_BAR_RUN_PIXELS,
            lineSpacing: SCAN_LINE_SPACING,
            margin: PLOT_MARGIN,
        },
    );
}

/**
 * Finds the page point at the mean x of all ink the chart canvas drew inside the trainee rows band of its
 * plot, at the band's vertical middle. Ink is any pixel clearly different from the plot background; thin
 * full-height columns (gridlines, the now line) and thin full-width rows are left out. Null when the band
 * holds no other ink.
 */
function findInkPivot(chart: Locator): Promise<Point | null> {
    return chart.evaluate(
        (node, { margin, threshold, thinnestMaximum, spanShare }) => {
            const canvas = node as HTMLCanvasElement;
            const context = canvas.getContext('2d');
            if (!context) {
                return null;
            }
            const rect = canvas.getBoundingClientRect();
            const scaleX = canvas.width / rect.width;
            const scaleY = canvas.height / rect.height;
            const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
            const left = Math.floor(margin.left * scaleX);
            const right = Math.floor((rect.width - margin.right) * scaleX);
            const top = Math.floor(margin.top * scaleY);
            const bottom = Math.floor((rect.height - margin.bottom) * scaleY);
            const width = right - left;
            const height = bottom - top;
            if (width <= 0 || height <= 0) {
                return null;
            }
            const backgroundOffset = (top * canvas.width + left) * 4;
            const isInk = (deviceX: number, deviceY: number): boolean => {
                const offset = (deviceY * canvas.width + deviceX) * 4;
                return [0, 1, 2, 3].some(
                    (channel) => Math.abs(pixels[offset + channel] - pixels[backgroundOffset + channel]) > threshold,
                );
            };
            const columnInk = new Array<number>(width).fill(0);
            const rowInk = new Array<number>(height).fill(0);
            for (let deviceY = top; deviceY < bottom; deviceY++) {
                for (let deviceX = left; deviceX < right; deviceX++) {
                    if (isInk(deviceX, deviceY)) {
                        columnInk[deviceX - left]++;
                        rowInk[deviceY - top]++;
                    }
                }
            }
            const thinLines = (counts: number[], span: number, scale: number): Set<number> => {
                const lines = new Set<number>();
                let groupStart = -1;
                for (let index = 0; index <= counts.length; index++) {
                    const isFull = index < counts.length && counts[index] >= span * spanShare;
                    if (isFull && groupStart < 0) {
                        groupStart = index;
                    } else if (!isFull && groupStart >= 0) {
                        if (index - groupStart <= thinnestMaximum * scale) {
                            for (let line = groupStart; line < index; line++) {
                                lines.add(line);
                            }
                        }
                        groupStart = -1;
                    }
                }
                return lines;
            };
            const thinColumns = thinLines(columnInk, height, scaleX);
            const thinRows = thinLines(rowInk, width, scaleY);
            let inkCount = 0;
            let inkSumX = 0;
            for (let column = 0; column < width; column++) {
                if (thinColumns.has(column)) {
                    continue;
                }
                for (let row = 0; row < height; row++) {
                    if (!thinRows.has(row) && isInk(left + column, top + row)) {
                        inkCount++;
                        inkSumX += column;
                    }
                }
            }
            if (inkCount === 0) {
                return null;
            }
            return {
                x: rect.left + (left + inkSumX / inkCount) / scaleX,
                y: rect.top + (margin.top + (rect.height - margin.top - margin.bottom) / 2),
            };
        },
        {
            margin: PLOT_MARGIN,
            threshold: INK_CHANNEL_THRESHOLD,
            thinnestMaximum: MAX_GRIDLINE_CSS_PIXELS,
            spanShare: GRIDLINE_SPAN_SHARE,
        },
    );
}

/** Zooms the time axis about the pivot point with control-wheel notches over it. */
async function zoomTimeAxis(page: Page, pivot: Point): Promise<void> {
    await page.mouse.move(pivot.x, pivot.y);
    await page.keyboard.down('Control');
    try {
        for (let notch = 0; notch < ZOOM_NOTCHES_PER_ROUND; notch++) {
            await page.mouse.wheel(0, -100);
            await page.waitForTimeout(ZOOM_NOTCH_PAUSE_MILLISECONDS);
        }
    } finally {
        await page.keyboard.up('Control');
    }
}

/**
 * Zooms the chart's time axis about the bars the canvas painted, or about the mean of all ink in the trainee
 * rows band when event icons cover every bar, round by round, and after each round moves
 * the pointer over those bars, widest first, until the chart shows a tooltip with the trainee name. Only bars
 * inside the viewport are tried. Fails with the bar and tooltip counts seen when no round shows it, or the
 * deadline passes first.
 */
async function zoomAndSweepUntilShown(page: Page, chart: Locator): Promise<ChartTooltipSnapshot> {
    await chart.scrollIntoViewIfNeeded();
    const viewport = page.viewportSize();
    if (!viewport) {
        throw new Error('The page has no viewport to move the pointer in');
    }
    const deadline = Date.now() + SWEEP_DEADLINE_MILLISECONDS;
    const seenTooltips = new Set<string>();
    let barRunCount = 0;
    for (let round = 0; round <= MAX_ZOOM_ROUNDS && Date.now() < deadline; round++) {
        const barRuns = (await findBarRuns(chart)).filter(
            ({ x, y }) => x >= 0 && y >= 0 && x < viewport.width && y < viewport.height,
        );
        const pivot = barRuns.length
            ? { x: barRuns.reduce((sum, { x }) => sum + x, 0) / barRuns.length, y: barRuns[0].y }
            : await findInkPivot(chart);
        if (!pivot || pivot.x < 0 || pivot.y < 0 || pivot.x >= viewport.width || pivot.y >= viewport.height) {
            break;
        }
        barRunCount = Math.max(barRunCount, barRuns.length);
        for (const barRun of barRuns.slice(0, MAX_HOVERS_PER_SWEEP)) {
            await page.mouse.move(barRun.x, barRun.y);
            await page.waitForTimeout(SWEEP_PAUSE_MILLISECONDS);
            const snapshot = await readChartTooltipSnapshot(page);
            if (snapshot) {
                return snapshot;
            }
            (await page.locator(TOOLTIP_SURFACE_SELECTOR).allInnerTexts()).forEach((text) => seenTooltips.add(text));
            if (Date.now() >= deadline) {
                break;
            }
        }
        if (round < MAX_ZOOM_ROUNDS) {
            await zoomTimeAxis(page, pivot);
        }
    }
    throw new Error(
        `No bar of the progress chart showed a tooltip with the trainee name after ${MAX_ZOOM_ROUNDS} zoom rounds (most bar runs found in one round: ${barRunCount}; tooltips seen: ${JSON.stringify([...seenTooltips])})`,
    );
}

test.describe('linear-instance.analysis tooltip overflow', () => {
    test.use({ account: 'trainingOrganizer' });

    let dashboard: AnalysisDashboard;
    let removeEventAnswersRewrite: () => Promise<void>;

    test.beforeEach(async ({ page, shared }) => {
        await rewriteTraineeNames(page);
        removeEventAnswersRewrite = await rewriteEventAnswers(page, shared.trainingInstance.id);
        dashboard = new AnalysisDashboard(page, shared.trainingInstance.id);
        await dashboard.open();
    });

    test.afterEach(async ({ page }) => {
        await page.unrouteAll({ behavior: 'ignoreErrors' });
    });

    test('the feed tooltip and the progress chart tooltip show a long full name as the given initial and the surname', async ({
        page,
    }) => {
        test.setTimeout(240_000);

        await test.step('the overlay tooltip of a live event abridges the trainee name and clamps a long answer within its surface', async () => {
            const wrongAnswer = dashboard
                .panel('Live event feed')
                .getByRole('listitem')
                .filter({ hasText: 'Wrong answer' })
                .first();
            await expect(wrongAnswer).toBeVisible();

            await wrongAnswer.hover();

            const surface = page.locator('crczp-rich-tooltip').first();
            await expect(surface).toBeVisible();
            await expect(surface).toContainText(ABRIDGED_TRAINEE_NAME);
            await expect(surface).not.toContainText(LONG_GIVEN_NAME_MARKER);
            await expectNoHorizontalOverflow(surface);
            await expectClampedWithinSurface(
                surface.locator('.tooltip-rows__value').filter({ hasText: LONG_ANSWER_MARKER }),
                surface,
            );
            await page.mouse.move(0, 0);
            await expect(surface).toBeHidden();
            await removeEventAnswersRewrite();
        });

        await test.step('the chart tooltip of a progress bar abridges the trainee name within its surface', async () => {
            const progress = dashboard.panel('Progress');
            const chart = progress.locator('canvas').first();
            await expect(chart).toBeVisible();

            const tooltip = await zoomAndSweepUntilShown(page, chart);

            expect(tooltip.scrollWidth).toBeLessThanOrEqual(tooltip.clientWidth + 1);
            expect(tooltip.text).toContain(ABRIDGED_TRAINEE_NAME);
            expect(tooltip.text).not.toContain(LONG_GIVEN_NAME_MARKER);
            expect(tooltip.clampedName?.trim()).toBe(ABRIDGED_TRAINEE_NAME);
        });
    });
});
