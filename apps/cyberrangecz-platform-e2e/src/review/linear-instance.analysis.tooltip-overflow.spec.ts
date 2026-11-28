import type { Locator, Page } from '@playwright/test';
import { AnalysisDashboard } from '../support/pages/review/analysis-dashboard';
import { expect, test } from '../support/pages/review/review-test';

/** Line ceiling the rich tooltip clamps title and value text to. */
const MAX_LINES = 5;
/** Start of the trainee surname the page receives, which marks the long name in a tooltip. */
const LONG_NAME_MARKER = 'Perimeter-Gateway';
/** Surname long enough to wrap well beyond the line ceiling, an unbreakable token included. */
const LONG_FAMILY_NAME =
    `${LONG_NAME_MARKER}-host-internal-perimeter-gateway-0001.corp.internal.example.lan who narrates every ` +
    'single step of the engagement in a deliberately overlong name that keeps going far past the point ' +
    'of reason so that it is guaranteed to wrap onto well over five lines at the tooltip width on every ' +
    'browser engine and therefore must be clamped with an ellipsis';
/** Start of the answer the page receives, which marks the long answer in a tooltip. */
const LONG_ANSWER_MARKER = 'hydra';
/** Answer long enough to wrap past the line ceiling, with long path tokens that must not overflow horizontally. */
const LONG_ANSWER =
    `${LONG_ANSWER_MARKER} -L /usr/share/wordlists/seclists/Usernames/top-usernames-shortlist.txt ` +
    '-P /usr/share/wordlists/seclists/Passwords/Leaked-Databases/rockyou-75.txt ftp://10.0.0.1 ' +
    '-t 16 -f -V -W 30 -w 5 -o /root/engagements/2026/internal/results/ftp-bruteforce-attempt-output.log ' +
    '--threads 16 --timeout 30 --retries 5 --verbose --continue-on-error --output-format json';
const SWEEP_PAUSE_MILLISECONDS = 150;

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

/**
 * Lengthens what the page receives: every trainee's surname, and every submitted answer in the
 * instance's events, so the tooltips that show them hold text far longer than their surface.
 */
async function lengthenTraineeTexts(page: Page, instanceId: number): Promise<void> {
    await page.route(
        (url) => url.pathname.endsWith('/users') && url.searchParams.has('ids'),
        async (route) => {
            const response = await route.fetch();
            const users = (await response.json()) as Record<string, unknown>[];
            await route.fulfill({ response, json: users.map((user) => ({ ...user, family_name: LONG_FAMILY_NAME })) });
        },
    );
    await page.route(
        (url) => url.pathname.endsWith(`/training-instances/${instanceId}/events`),
        async (route) => {
            const response = await route.fetch();
            const events = (await response.json()) as Record<string, unknown>[];
            await route.fulfill({
                response,
                json: events.map((event) => ('answer_content' in event ? { ...event, answer_content: LONG_ANSWER } : event)),
            });
        },
    );
}

/** Smallest colour channel spread that makes a canvas pixel chromatic, which separates bars from the grey and white chrome. */
const CHROMATIC_SPREAD = 25;
/** Narrowest run of chromatic device pixels that counts as a hoverable shape. */
const MIN_SHAPE_RUN_PIXELS = 3;
/** Vertical distance in CSS pixels between the canvas lines scanned for shapes. */
const SCAN_LINE_SPACING = 4;

interface Point {
    x: number;
    y: number;
}

/**
 * Finds the page points at the centre of every horizontal run of chromatic pixels the chart canvas
 * draws, widest run first, so bars come before the narrower event icons. Bars can be far narrower than
 * any fixed pointer grid, so the pointer is aimed at what the canvas actually painted.
 */
function findPaintedShapes(chart: Locator): Promise<Point[]> {
    return chart.evaluate(
        (node, { spread, minimumRun, lineSpacing }) => {
            const canvas = node as HTMLCanvasElement;
            const context = canvas.getContext('2d');
            if (!context) {
                return [];
            }
            const rect = canvas.getBoundingClientRect();
            const scaleX = canvas.width / rect.width;
            const scaleY = canvas.height / rect.height;
            const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
            const shapes: { x: number; y: number; length: number }[] = [];
            for (let line = lineSpacing / 2; line < rect.height; line += lineSpacing) {
                const deviceY = Math.floor(line * scaleY);
                let runStart = -1;
                for (let deviceX = 0; deviceX <= canvas.width; deviceX++) {
                    const offset = (deviceY * canvas.width + deviceX) * 4;
                    const chromatic =
                        deviceX < canvas.width &&
                        pixels[offset + 3] > 200 &&
                        Math.max(pixels[offset], pixels[offset + 1], pixels[offset + 2]) -
                            Math.min(pixels[offset], pixels[offset + 1], pixels[offset + 2]) >
                            spread;
                    if (chromatic && runStart < 0) {
                        runStart = deviceX;
                    } else if (!chromatic && runStart >= 0) {
                        const length = deviceX - runStart;
                        if (length >= minimumRun) {
                            shapes.push({
                                x: rect.left + (runStart + length / 2) / scaleX,
                                y: rect.top + line,
                                length,
                            });
                        }
                        runStart = -1;
                    }
                }
            }
            return shapes.sort((first, second) => second.length - first.length);
        },
        { spread: CHROMATIC_SPREAD, minimumRun: MIN_SHAPE_RUN_PIXELS, lineSpacing: SCAN_LINE_SPACING },
    );
}

/**
 * Moves the pointer over the shapes the chart canvas painted, widest first, until the chart shows a tooltip
 * matching the surface locator. The chart is scrolled into view first and only shapes inside the viewport are tried.
 */
async function sweepUntilShown(page: Page, chart: Locator, surface: Locator): Promise<void> {
    await chart.scrollIntoViewIfNeeded();
    const viewport = page.viewportSize();
    if (!viewport) {
        throw new Error('The page has no viewport to move the pointer in');
    }
    const shapes = (await findPaintedShapes(chart)).filter(
        ({ x, y }) => x >= 0 && y >= 0 && x < viewport.width && y < viewport.height,
    );
    for (const shape of shapes) {
        await page.mouse.move(shape.x, shape.y);
        await page.waitForTimeout(SWEEP_PAUSE_MILLISECONDS);
        if (await surface.isVisible()) {
            return;
        }
    }
    throw new Error(`No painted shape of the chart showed a tooltip with the trainee name (${shapes.length} tried)`);
}

test.describe('linear-instance.analysis tooltip overflow', () => {
    test.use({ account: 'trainingOrganizer' });

    let dashboard: AnalysisDashboard;

    test.beforeEach(async ({ page, shared }) => {
        await lengthenTraineeTexts(page, shared.trainingInstance.id);
        dashboard = new AnalysisDashboard(page, shared.trainingInstance.id);
        await dashboard.open();
    });

    test('the feed tooltip and the progress chart tooltip clamp a long trainee name within their surface', async ({
        page,
    }) => {
        test.setTimeout(240_000);

        await test.step('the overlay tooltip of a live event clamps a long trainee name and answer within its surface', async () => {
            const wrongAnswer = dashboard
                .panel('Live event feed')
                .getByRole('listitem')
                .filter({ hasText: 'Wrong answer' })
                .first();
            await expect(wrongAnswer).toBeVisible();

            await wrongAnswer.hover();

            const surface = page.locator('crczp-rich-tooltip').first();
            await expect(surface).toBeVisible();
            await expect(surface).toContainText(LONG_NAME_MARKER);
            await expectNoHorizontalOverflow(surface);
            await expectClampedWithinSurface(surface.locator('.tooltip-title__text'), surface);
            await expectClampedWithinSurface(
                surface.locator('.tooltip-rows__value').filter({ hasText: LONG_ANSWER_MARKER }),
                surface,
            );
            await page.mouse.move(0, 0);
            await expect(surface).toBeHidden();
        });

        await test.step('the chart tooltip of a progress bar clamps a long trainee name within its surface', async () => {
            const progress = dashboard.panel('Progress');
            const chart = progress.locator('canvas').first();
            await expect(chart).toBeVisible();
            const surface = page
                .locator('div[style*="max-width:24rem"]')
                .filter({ hasText: LONG_NAME_MARKER })
                .first();

            await sweepUntilShown(page, chart, surface);

            await expectNoHorizontalOverflow(surface);
            await expectClampedWithinSurface(
                surface.locator('span[style*="line-clamp"]').filter({ hasText: LONG_NAME_MARKER }),
                surface,
            );
        });
    });
});
