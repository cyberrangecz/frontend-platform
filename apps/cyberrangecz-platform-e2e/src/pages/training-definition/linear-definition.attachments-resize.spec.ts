import type { Locator, Page } from '@playwright/test';
import { expect, test } from '../../support/fixtures';
import type { Api } from '../../support/api/api-client';
import {
    ATTACHMENTS,
    type AttachmentFixture,
    imageFixtureOfSize,
    referenceWithMaxWidth,
} from '../../support/scenario/attachment-fixtures';
import { DefinitionEditorPage } from '../../support/pages/training-definition/definition-editor.page';
import { MarkdownEditorFrame } from '../../support/pages/training-definition/markdown-editor-frame';
import {
    definitionWithInfoLevel,
    fetchDefinition,
    importDefinitionBody,
} from '../../support/pages/training-definition/training-definition-data';
import { waitForNotification, waitForPageReady } from '../../support/ui';

const WIDE_VIEWPORT = { width: 1920, height: 1080 };
const NARROW_VIEWPORT = { width: 480, height: 900 };
const NARROWER_THAN_VIDEO_MINIMUM_VIEWPORT = { width: 320, height: 900 };
const ROUNDING_TOLERANCE_PIXELS = 2;
const DRAG_STEPS = 12;
const RESIZE_ACTIVE_CLASS = /(^|\s)resize-handle--active(\s|$)/;
const DRAG_IDENTITY_ATTRIBUTE = 'data-e2e-drag-identity';
const SESSION_CHECK_TIMEOUT = 1000;
const KEY_STEP_PIXELS = 16;
const MAXIMUM_SCALE = 2;
const VIDEO_MINIMUM_WIDTH = 352;

const SMALL_IMAGE = { width: 200, height: 150 };
const COMPACT_IMAGE = { width: 160, height: 80 };
const LARGE_IMAGE = { width: 600, height: 300 };
const SMALL_IMAGE_FIXTURE = imageFixtureOfSize(
    SMALL_IMAGE.width,
    SMALL_IMAGE.height,
);
const COMPACT_IMAGE_FIXTURE = imageFixtureOfSize(
    COMPACT_IMAGE.width,
    COMPACT_IMAGE.height,
);
const LARGE_IMAGE_FIXTURE = imageFixtureOfSize(
    LARGE_IMAGE.width,
    LARGE_IMAGE.height,
);
const STORED_VIDEO_WIDTH = 320;
const STORED_VIDEO_HEIGHT = 240;
const SAVED_SMALL_IMAGE_WIDTH = 180;

const STORED_DIMENSIONS_BY_HASH = new Map<
    string,
    { width: number; height: number }
>([
    [SMALL_IMAGE_FIXTURE.hash, SMALL_IMAGE],
    [COMPACT_IMAGE_FIXTURE.hash, COMPACT_IMAGE],
    [LARGE_IMAGE_FIXTURE.hash, LARGE_IMAGE],
    [
        ATTACHMENTS.video.hash,
        { width: STORED_VIDEO_WIDTH, height: STORED_VIDEO_HEIGHT },
    ],
]);

function storedDimensionsOf({ hash }: AttachmentFixture): {
    width?: number;
    height?: number;
} {
    return STORED_DIMENSIONS_BY_HASH.get(hash) ?? {};
}

const IMAGE_FRAME = '.image-frame';
const VIDEO_FRAME = '.video-frame';

interface Opened {
    editor: DefinitionEditorPage;
    frame: MarkdownEditorFrame;
    definitionId: number;
}

interface HandleLimits {
    minimum: number;
    maximum: number;
}

async function openInfoEditorInPreview(
    page: Page,
    api: Api,
    title: string,
    content: string,
    files: readonly AttachmentFixture[],
): Promise<Opened> {
    const definition = await importDefinitionBody(
        api,
        definitionWithInfoLevel(title, content),
        files,
        storedDimensionsOf,
    );
    const editor = new DefinitionEditorPage(page);
    await editor.gotoEdit(definition.id);
    await editor.openLevel(0);
    const frame = new MarkdownEditorFrame(
        editor.infoLevel.root.locator('crczp-markdown-editor-frame').first(),
    );
    await frame.previewTab.click();
    await expect(frame.previewPage).toBeVisible();
    await expect(frame.cards).toHaveCount(1);
    return { editor, frame, definitionId: definition.id };
}

function mediaFrameOf(frame: MarkdownEditorFrame, selector: string): Locator {
    return frame.cards.first().locator(selector);
}

function handleOf(frame: MarkdownEditorFrame): Locator {
    return frame.cards.first().locator('crczp-media-resize-handle');
}

/** The rendered width of the element, NaN while it has no box, which a polling assertion treats as not yet matching. */
async function widthOf(locator: Locator): Promise<number> {
    return (await locator.boundingBox())?.width ?? Number.NaN;
}

async function expectWidthNear(
    locator: Locator,
    expected: number,
): Promise<void> {
    await expect
        .poll(async () => Math.abs((await widthOf(locator)) - expected), {
            message: `width of the frame near ${expected}`,
        })
        .toBeLessThanOrEqual(ROUNDING_TOLERANCE_PIXELS);
}

/** Waits until the card has loaded and its frame stopped changing size. */
async function settledWidthOf(locator: Locator): Promise<number> {
    let previous = -1;
    await expect
        .poll(async () => {
            const current = await widthOf(locator);
            const settled = current > 0 && Math.abs(current - previous) < 0.5;
            previous = current;
            return settled;
        })
        .toBe(true);
    return widthOf(locator);
}

async function settledBoxOf(
    locator: Locator,
): Promise<NonNullable<Awaited<ReturnType<Locator['boundingBox']>>>> {
    let previous = '';
    await expect
        .poll(async () => {
            const box = await locator.boundingBox();
            const current = box
                ? `${box.x},${box.y},${box.width},${box.height}`
                : '';
            const settled = current !== '' && current === previous;
            previous = current;
            return settled;
        })
        .toBe(true);
    return (await locator.boundingBox())!;
}

async function toolbarOffsetOf(
    frame: MarkdownEditorFrame,
    button: Locator,
): Promise<{ fromRight: number; fromTop: number }> {
    const frameBox = await settledBoxOf(
        frame.cards.first().locator('.attachment-frame'),
    );
    const buttonBox = await settledBoxOf(button);
    return {
        fromRight: frameBox.x + frameBox.width - buttonBox.x,
        fromTop: buttonBox.y - frameBox.y,
    };
}

async function revealHandle(frame: MarkdownEditorFrame): Promise<void> {
    await frame.cards.first().locator('.attachment-frame').hover();
}

async function showRaw(frame: MarkdownEditorFrame): Promise<string> {
    await frame.rawTab.click();
    await expect(frame.rawContent).toBeVisible();
    return frame.rawContent.innerText();
}

async function showPreview(frame: MarkdownEditorFrame): Promise<void> {
    await frame.previewTab.click();
    await expect(frame.previewPage).toBeVisible();
}

/** Waits until the recreated handle announces its limits, before which it ignores key presses and drags. */
async function expectHandleLimits(frame: MarkdownEditorFrame): Promise<void> {
    await expect(handleOf(frame)).toHaveAttribute('aria-valuemin', /\d/);
}

/** The `max N px` the attachment chip of the Raw source shows once it has settled, undefined when the reference has no saved width. */
async function rawMaxWidth(
    frame: MarkdownEditorFrame,
): Promise<number | undefined> {
    await showRaw(frame);
    const chip = frame.rawChips.first();
    await expect(chip).toBeVisible();
    await expect(chip.locator('.chip-detail')).not.toBeEmpty();
    const match = /max (\d+) px/.exec(await chip.innerText());
    return match ? Number(match[1]) : undefined;
}

async function expectRawMaxWidthNear(
    frame: MarkdownEditorFrame,
    expected: number,
): Promise<number> {
    await expect
        .poll(async () =>
            Math.abs(((await rawMaxWidth(frame)) ?? Number.NaN) - expected),
        )
        .toBeLessThanOrEqual(ROUNDING_TOLERANCE_PIXELS);
    return (await rawMaxWidth(frame))!;
}

/** Limits the handle announces. */
async function limitsOf(handle: Locator): Promise<HandleLimits> {
    const minimum = await handle.getAttribute('aria-valuemin');
    const maximum = await handle.getAttribute('aria-valuemax');
    return { minimum: Number(minimum), maximum: Number(maximum) };
}

/** The pointer movement that changes a card's width by `growth` along its diagonal, whose height per width is `heightPerWidth`. */
function diagonalOf(
    growth: number,
    heightPerWidth: number,
): { deltaX: number; deltaY: number } {
    return { deltaX: growth, deltaY: growth * heightPerWidth };
}

/** Drags the handle with the pointer, reporting the limits it announced before the release. */
async function dragHandle(
    page: Page,
    handle: Locator,
    { deltaX, deltaY = 0 }: { deltaX: number; deltaY?: number },
): Promise<HandleLimits> {
    const box = (await handle.boundingBox())!;
    const startX = box.x + box.width / 2;
    const startY = box.y + box.height / 2;
    const targetX = Math.min(
        Math.max(startX + deltaX, 1),
        WIDE_VIEWPORT.width - 1,
    );
    const targetY = Math.min(
        Math.max(startY + deltaY, 1),
        WIDE_VIEWPORT.height - 1,
    );
    await handle.evaluate((element, marker) => {
        element.setAttribute(marker, '');
    }, DRAG_IDENTITY_ATTRIBUTE);

    await page.mouse.move(startX, startY);
    await expect
        .poll(
            () =>
                handle.evaluate(
                    (element, [x, y]) => {
                        const hit = element.ownerDocument.elementFromPoint(
                            x,
                            y,
                        );
                        return hit && element.contains(hit)
                            ? 'handle'
                            : `<${hit?.tagName.toLowerCase() ?? 'nothing'} class="${hit?.getAttribute('class') ?? ''}">`;
                    },
                    [startX, startY],
                ),
            {
                message: `press at (${startX}, ${startY}) must meet the handle`,
                timeout: SESSION_CHECK_TIMEOUT,
            },
        )
        .toBe('handle');
    await page.mouse.down();
    await expect
        .soft(handle, 'resize session started on press')
        .toHaveClass(RESIZE_ACTIVE_CLASS, { timeout: SESSION_CHECK_TIMEOUT });
    await page.mouse.move(targetX, targetY, { steps: DRAG_STEPS });
    await expect
        .soft(handle, 'resize session still active mid-drag')
        .toHaveClass(RESIZE_ACTIVE_CLASS, { timeout: SESSION_CHECK_TIMEOUT });
    await expect
        .soft(handle, 'handle element kept during drag')
        .toHaveAttribute(DRAG_IDENTITY_ATTRIBUTE, '', {
            timeout: SESSION_CHECK_TIMEOUT,
        });
    const limits = await limitsOf(handle);
    await page.mouse.up();
    return limits;
}

async function saveAndWait(editor: DefinitionEditorPage): Promise<void> {
    await expect(editor.saveButton).toBeEnabled();
    await editor.saveButton.click();
    await waitForNotification(editor.page, /saved/i);
}

async function storedContent(api: Api, definitionId: number): Promise<string> {
    const level = (await fetchDefinition(api, definitionId)).levels?.[0];
    return String(level?.['content'] ?? '');
}

/** Focuses the handle, which starts a resize session, and reads the limits it announces. */
async function focusedLimitsOf(
    frame: MarkdownEditorFrame,
): Promise<HandleLimits> {
    await revealHandle(frame);
    const handle = handleOf(frame);
    await handle.focus();
    await expect(handle).toHaveAttribute('aria-valuemin', /\d/);
    return limitsOf(handle);
}

test.describe('linear-definition.attachments-resize', () => {
    test.use({ account: 'trainingDesigner', viewport: WIDE_VIEWPORT });

    test('writes ?maxWidth into the reference when the handle is dragged in Preview', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        const api = apiAs('trainingDesigner');
        const { editor, frame, definitionId } = await openInfoEditorInPreview(
            page,
            api,
            uniqueName('resize-drag'),
            SMALL_IMAGE_FIXTURE.reference,
            [SMALL_IMAGE_FIXTURE],
        );
        const imageFrame = mediaFrameOf(frame, IMAGE_FRAME);
        const startWidth = Math.round(await settledWidthOf(imageFrame));
        const growth = 60;

        await revealHandle(frame);
        await dragHandle(
            page,
            handleOf(frame),
            diagonalOf(growth, SMALL_IMAGE.height / SMALL_IMAGE.width),
        );

        await expectWidthNear(imageFrame, startWidth + growth);
        const written = await expectRawMaxWidthNear(frame, startWidth + growth);
        await saveAndWait(editor);
        expect(await storedContent(api, definitionId)).toContain(
            `attachment:${SMALL_IMAGE_FIXTURE.hash}?maxWidth=${written}`,
        );
    });

    test('lets the vertical pointer axis drive the width on the locked aspect ratio', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        const api = apiAs('trainingDesigner');
        const { frame } = await openInfoEditorInPreview(
            page,
            api,
            uniqueName('resize-vertical'),
            SMALL_IMAGE_FIXTURE.reference,
            [SMALL_IMAGE_FIXTURE],
        );
        const imageFrame = mediaFrameOf(frame, IMAGE_FRAME);
        const startWidth = Math.round(await settledWidthOf(imageFrame));
        const heightPerWidth = SMALL_IMAGE.height / SMALL_IMAGE.width;
        const verticalTravel = 60;
        const expectedGrowth =
            (verticalTravel * heightPerWidth) / (1 + heightPerWidth ** 2);

        await revealHandle(frame);
        await dragHandle(page, handleOf(frame), {
            deltaX: 0,
            deltaY: verticalTravel,
        });

        await expectWidthNear(imageFrame, startWidth + expectedGrowth);
        await expectRawMaxWidthNear(frame, startWidth + expectedGrowth);
    });

    test('changes the width with the arrow keys and Home and End, commits with Enter and drops the change with Escape', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        test.slow();
        const api = apiAs('trainingDesigner');
        const { frame } = await openInfoEditorInPreview(
            page,
            api,
            uniqueName('resize-keyboard'),
            SMALL_IMAGE_FIXTURE.reference,
            [SMALL_IMAGE_FIXTURE],
        );
        const imageFrame = mediaFrameOf(frame, IMAGE_FRAME);
        const startWidth = Math.round(await settledWidthOf(imageFrame));
        const handle = handleOf(frame);
        const { minimum, maximum } = await focusedLimitsOf(frame);

        await handle.press('ArrowRight');
        await handle.press('ArrowRight');
        await expectWidthNear(imageFrame, startWidth + 2 * KEY_STEP_PIXELS);
        await handle.press('Enter');
        const committed = await expectRawMaxWidthNear(
            frame,
            startWidth + 2 * KEY_STEP_PIXELS,
        );
        await showPreview(frame);
        await expectHandleLimits(frame);

        await handle.press('ArrowLeft');
        await expectWidthNear(imageFrame, committed - KEY_STEP_PIXELS);
        await handle.press('Escape');
        await expectWidthNear(imageFrame, committed);
        expect(await expectRawMaxWidthNear(frame, committed)).toBe(committed);
        await showPreview(frame);
        await expectHandleLimits(frame);

        await handle.focus();
        await handle.press('End');
        await expectWidthNear(imageFrame, maximum);
        await handle.press('Enter');
        expect(await expectRawMaxWidthNear(frame, maximum)).toBe(maximum);
        await showPreview(frame);
        await expectHandleLimits(frame);

        await handle.focus();
        await handle.press('Home');
        await expectWidthNear(imageFrame, minimum);
        await handle.press('Enter');
        expect(await expectRawMaxWidthNear(frame, minimum)).toBe(minimum);
    });

    test('announces the slider value and removes the parameter with Reset size', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        const api = apiAs('trainingDesigner');
        const { frame } = await openInfoEditorInPreview(
            page,
            api,
            uniqueName('resize-reset'),
            referenceWithMaxWidth(SMALL_IMAGE_FIXTURE, SAVED_SMALL_IMAGE_WIDTH),
            [SMALL_IMAGE_FIXTURE],
        );
        const handle = handleOf(frame);
        const imageFrame = mediaFrameOf(frame, IMAGE_FRAME);

        await test.step('announces the slider value and range without focus', async () => {
            await expect
                .soft(handle, 'minimum')
                .toHaveAttribute('aria-valuemin', /^\d+$/);
            await expect
                .soft(handle, 'maximum')
                .toHaveAttribute('aria-valuemax', /^\d+$/);
            await expect
                .soft(handle, 'value')
                .toHaveAttribute(
                    'aria-valuenow',
                    String(SAVED_SMALL_IMAGE_WIDTH),
                );
            await expect.soft(handle, 'focus').not.toBeFocused();
        });

        await test.step('removes the parameter with Reset size', async () => {
            await expectWidthNear(imageFrame, SAVED_SMALL_IMAGE_WIDTH);

            await revealHandle(frame);
            const resetButton = frame.cards
                .first()
                .getByRole('button', { name: 'Reset size' });
            const replaceButton = frame.cards
                .first()
                .getByRole('button', { name: 'Replace file' });
            await expect.soft(resetButton, 'Reset size before').toBeEnabled();
            const offsetBefore = await toolbarOffsetOf(frame, replaceButton);
            await resetButton.click();

            await expectWidthNear(imageFrame, SMALL_IMAGE.width);
            await expect.poll(() => rawMaxWidth(frame)).toBeUndefined();
            await expect
                .soft(frame.rawContent, 'raw content')
                .not.toContainText('maxWidth');
            await showPreview(frame);
            await revealHandle(frame);
            await expect.soft(resetButton, 'Reset size after').toBeVisible();
            await expect.soft(resetButton, 'Reset size after').toBeDisabled();
            const offsetAfter = await toolbarOffsetOf(frame, replaceButton);
            expect
                .soft(offsetAfter.fromRight, 'toolbar offset from the right')
                .toBeCloseTo(offsetBefore.fromRight, 0);
            expect
                .soft(offsetAfter.fromTop, 'toolbar offset from the top')
                .toBeCloseTo(offsetBefore.fromTop, 0);
        });
    });

    test('keeps Reset size in the toolbar, disabled, while no width is saved', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        const api = apiAs('trainingDesigner');
        const { frame } = await openInfoEditorInPreview(
            page,
            api,
            uniqueName('resize-reset-disabled'),
            SMALL_IMAGE_FIXTURE.reference,
            [SMALL_IMAGE_FIXTURE],
        );

        await revealHandle(frame);

        await expect(
            frame.cards.first().getByRole('button', { name: 'Reset size' }),
        ).toBeDisabled();
    });

    test('wraps the corner of a small card and of a larger one with the handle bracket', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        const api = apiAs('trainingDesigner');
        const cases = [
            ['compact', COMPACT_IMAGE_FIXTURE],
            ['larger', SMALL_IMAGE_FIXTURE],
        ] as const;
        for (const [size, fixture] of cases) {
            const { frame } = await openInfoEditorInPreview(
                page,
                api,
                uniqueName(`resize-handle-${size}`),
                fixture.reference,
                [fixture],
            );
            await settledWidthOf(mediaFrameOf(frame, IMAGE_FRAME));
            await revealHandle(frame);
            const frameBox = (await mediaFrameOf(
                frame,
                IMAGE_FRAME,
            ).boundingBox())!;
            const handleBox = (await handleOf(frame).boundingBox())!;
            const overhangRight =
                handleBox.x + handleBox.width - (frameBox.x + frameBox.width);
            const overhangBottom =
                handleBox.y + handleBox.height - (frameBox.y + frameBox.height);
            expect(overhangRight).toBeGreaterThanOrEqual(
                -ROUNDING_TOLERANCE_PIXELS,
            );
            expect(overhangRight).toBeLessThanOrEqual(handleBox.width / 2);
            expect(overhangBottom).toBeGreaterThanOrEqual(
                -ROUNDING_TOLERANCE_PIXELS,
            );
            expect(overhangBottom).toBeLessThanOrEqual(handleBox.height / 2);
        }
    });

    test('caps a resize at the editor column and leaves a saved width alone when the column narrows', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        const api = apiAs('trainingDesigner');
        const saved = 500;
        const { frame } = await openInfoEditorInPreview(
            page,
            api,
            uniqueName('resize-column'),
            referenceWithMaxWidth(LARGE_IMAGE_FIXTURE, saved),
            [LARGE_IMAGE_FIXTURE],
        );
        const imageFrame = mediaFrameOf(frame, IMAGE_FRAME);
        const handle = handleOf(frame);
        await expectWidthNear(imageFrame, saved);

        const column = await widthOf(frame.cards.first());
        const { maximum } = await focusedLimitsOf(frame);
        expect(maximum).toBeLessThanOrEqual(column + ROUNDING_TOLERANCE_PIXELS);
        expect(maximum).toBeLessThan(MAXIMUM_SCALE * LARGE_IMAGE.width);
        await handle.press('End');
        await expectWidthNear(imageFrame, maximum);
        await handle.press('Escape');

        await page.setViewportSize(NARROW_VIEWPORT);
        await expect.poll(async () => widthOf(imageFrame)).toBeLessThan(saved);
        await handle.focus();
        await handle.blur();
        await page.setViewportSize(WIDE_VIEWPORT);
        await expectWidthNear(imageFrame, saved);
        expect(await rawMaxWidth(frame)).toBe(saved);
    });

    test('keeps a dragged width inside the minimum and the larger of twice the natural width and the minimum', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        const api = apiAs('trainingDesigner');
        const { frame } = await openInfoEditorInPreview(
            page,
            api,
            uniqueName('resize-clamp'),
            SMALL_IMAGE_FIXTURE.reference,
            [SMALL_IMAGE_FIXTURE],
        );
        const imageFrame = mediaFrameOf(frame, IMAGE_FRAME);
        const startWidth = Math.round(await settledWidthOf(imageFrame));

        await revealHandle(frame);
        const upperLimits = await dragHandle(page, handleOf(frame), {
            deltaX: WIDE_VIEWPORT.width,
        });
        const maximum = Math.max(
            MAXIMUM_SCALE * SMALL_IMAGE.width,
            upperLimits.minimum,
        );
        expect(upperLimits.maximum).toBe(maximum);
        expect(await expectRawMaxWidthNear(frame, maximum)).toBe(maximum);
        await showPreview(frame);
        await expectHandleLimits(frame);
        await expectWidthNear(imageFrame, maximum);

        await revealHandle(frame);
        const lowerLimits = await dragHandle(page, handleOf(frame), {
            deltaX: -WIDE_VIEWPORT.width,
        });
        expect(lowerLimits.minimum).toBeGreaterThan(0);
        expect(lowerLimits.minimum).toBeLessThanOrEqual(startWidth);
        expect(await expectRawMaxWidthNear(frame, lowerLimits.minimum)).toBe(
            lowerLimits.minimum,
        );
        await showPreview(frame);
        await expectHandleLimits(frame);
        await expectWidthNear(imageFrame, lowerLimits.minimum);
    });

    test('keeps a video stored narrower than the video minimum at that minimum', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        const api = apiAs('trainingDesigner');
        const { frame } = await openInfoEditorInPreview(
            page,
            api,
            uniqueName('resize-video-minimum'),
            ATTACHMENTS.video.reference,
            [ATTACHMENTS.video],
        );
        const videoFrame = mediaFrameOf(frame, VIDEO_FRAME);

        await test.step('shows a video stored narrower than the video minimum scaled up to it', async () => {
            const { minimum, maximum } = await focusedLimitsOf(frame);

            expect.soft(minimum, 'minimum').toBeGreaterThan(STORED_VIDEO_WIDTH);
            expect
                .soft(maximum, 'maximum')
                .toBe(Math.max(MAXIMUM_SCALE * STORED_VIDEO_WIDTH, minimum));
            await expectWidthNear(videoFrame, minimum);

            await showRaw(frame);
            await expect
                .soft(frame.rawContent, 'raw content')
                .not.toContainText('maxWidth');
            await showPreview(frame);
        });

        await test.step('keeps a video at its minimum width in a narrower column and scrolls the card sideways, not the preview', async () => {
            await page.setViewportSize(NARROWER_THAN_VIDEO_MINIMUM_VIEWPORT);

            await expect
                .poll(async () => widthOf(videoFrame))
                .toBeGreaterThanOrEqual(
                    VIDEO_MINIMUM_WIDTH - ROUNDING_TOLERANCE_PIXELS,
                );
            await expectWidthNear(videoFrame, VIDEO_MINIMUM_WIDTH);
            const scrollsSideways = await frame.cards
                .first()
                .evaluate(
                    (element) => element.scrollWidth > element.clientWidth,
                );
            const pageScrollsSideways = await frame.previewPage.evaluate(
                (element) => element.scrollWidth > element.clientWidth,
            );
            expect.soft(scrollsSideways, 'card scrolls sideways').toBe(true);
            expect
                .soft(pageScrollsSideways, 'preview scrolls sideways')
                .toBe(false);
        });
    });

    test('scales a video up to the minimum however small a width is saved for it', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        const api = apiAs('trainingDesigner');
        const { frame } = await openInfoEditorInPreview(
            page,
            api,
            uniqueName('resize-video-saved-small'),
            referenceWithMaxWidth(ATTACHMENTS.video, 100),
            [ATTACHMENTS.video],
        );
        const { minimum } = await focusedLimitsOf(frame);

        await expectWidthNear(mediaFrameOf(frame, VIDEO_FRAME), minimum);
        expect(minimum).toBeGreaterThan(100);
    });

    test('clamps a hand-written out-of-range maxWidth when it is rendered', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        const api = apiAs('trainingDesigner');
        const tooWide = await openInfoEditorInPreview(
            page,
            api,
            uniqueName('resize-hand-written-wide'),
            referenceWithMaxWidth(SMALL_IMAGE_FIXTURE, 100_000),
            [SMALL_IMAGE_FIXTURE],
        );
        const { minimum: imageMinimum, maximum: imageMaximum } =
            await focusedLimitsOf(tooWide.frame);
        expect(imageMaximum).toBe(
            Math.max(MAXIMUM_SCALE * SMALL_IMAGE.width, imageMinimum),
        );
        await expectWidthNear(
            mediaFrameOf(tooWide.frame, IMAGE_FRAME),
            imageMaximum,
        );

        const tooNarrow = await openInfoEditorInPreview(
            page,
            api,
            uniqueName('resize-hand-written-narrow'),
            referenceWithMaxWidth(SMALL_IMAGE_FIXTURE, 1),
            [SMALL_IMAGE_FIXTURE],
        );
        const narrowLimits = await focusedLimitsOf(tooNarrow.frame);
        await expectWidthNear(
            mediaFrameOf(tooNarrow.frame, IMAGE_FRAME),
            narrowLimits.minimum,
        );
        expect(narrowLimits.minimum).toBeGreaterThan(1);

        const videoTooWide = await openInfoEditorInPreview(
            page,
            api,
            uniqueName('resize-hand-written-video'),
            referenceWithMaxWidth(ATTACHMENTS.video, 100_000),
            [ATTACHMENTS.video],
        );
        const videoLimits = await focusedLimitsOf(videoTooWide.frame);
        const videoWidth = await settledWidthOf(
            mediaFrameOf(videoTooWide.frame, VIDEO_FRAME),
        );
        expect(videoWidth).toBeLessThanOrEqual(
            videoLimits.maximum + ROUNDING_TOLERANCE_PIXELS,
        );
        expect(videoWidth).toBeGreaterThanOrEqual(
            videoLimits.minimum - ROUNDING_TOLERANCE_PIXELS,
        );
    });

    test('renders a saved maxWidth on a wide, a narrow and a narrower than the video minimum viewport', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        test.slow();
        const SAVED_IMAGE_WIDTH = 400;
        const SAVED_VIDEO_WIDTH = 2 * STORED_VIDEO_WIDTH;
        const content = [
            referenceWithMaxWidth(LARGE_IMAGE_FIXTURE, SAVED_IMAGE_WIDTH),
            referenceWithMaxWidth(ATTACHMENTS.video, SAVED_VIDEO_WIDTH),
        ].join('\n\n');
        const definition = await importDefinitionBody(
            apiAs('trainingDesigner'),
            definitionWithInfoLevel(uniqueName('resize-render'), content),
            [LARGE_IMAGE_FIXTURE, ATTACHMENTS.video],
            storedDimensionsOf,
        );
        const openSavedDefinitionPreview = async (viewport: {
            width: number;
            height: number;
        }): Promise<Locator> => {
            await page.setViewportSize(viewport);
            await page.goto(`/linear-definition/${definition.id}/preview`);
            await waitForPageReady(page);
            const markdown = page
                .locator('crczp-abstract-level crczp-markdown-view')
                .first();
            await expect(markdown.locator(IMAGE_FRAME)).toBeVisible();
            await expect(markdown.locator(VIDEO_FRAME)).toBeVisible();
            return markdown;
        };

        await test.step('shows a saved maxWidth at that width on a wide viewport', async () => {
            const markdown = await openSavedDefinitionPreview(WIDE_VIEWPORT);
            const available = await widthOf(markdown);

            await expectWidthNear(
                markdown.locator(IMAGE_FRAME),
                Math.min(SAVED_IMAGE_WIDTH, available),
            );
            await expectWidthNear(
                markdown.locator(VIDEO_FRAME),
                Math.min(SAVED_VIDEO_WIDTH, available),
            );
        });

        await test.step('shrinks a saved maxWidth to fit a narrow viewport', async () => {
            const markdown = await openSavedDefinitionPreview(NARROW_VIEWPORT);
            const available = await widthOf(markdown);

            expect
                .soft(available, 'available width')
                .toBeLessThan(SAVED_IMAGE_WIDTH);
            await expectWidthNear(markdown.locator(IMAGE_FRAME), available);
            await expectWidthNear(
                markdown.locator(VIDEO_FRAME),
                Math.max(available, VIDEO_MINIMUM_WIDTH),
            );
        });

        await test.step('keeps a video at its minimum width below it and scrolls its card sideways', async () => {
            const markdown = await openSavedDefinitionPreview(
                NARROWER_THAN_VIDEO_MINIMUM_VIEWPORT,
            );

            expect
                .soft(await widthOf(markdown), 'available width')
                .toBeLessThan(VIDEO_MINIMUM_WIDTH);
            await expectWidthNear(
                markdown.locator(VIDEO_FRAME),
                VIDEO_MINIMUM_WIDTH,
            );
            const card = markdown.locator(
                `crczp-attachment-media:has(${VIDEO_FRAME})`,
            );
            const scrollsSideways = await card.evaluate(
                (element) => element.scrollWidth > element.clientWidth,
            );
            expect.soft(scrollsSideways, 'card scrolls sideways').toBe(true);
        });
    });
});
