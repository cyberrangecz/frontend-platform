import type { Locator, Page } from '@playwright/test';
import { expect, test } from '../../support/fixtures';
import type { Api } from '../../support/api/api-client';
import {
    ATTACHMENT_LIST,
    ATTACHMENTS,
    type AttachmentFixture,
    imageFixtureOfSize,
    referencesOf,
    textFixtureNamed,
} from '../../support/scenario/attachment-fixtures';
import { DefinitionEditorPage } from '../../support/pages/training-definition/definition-editor.page';
import { DefinitionOverviewPage } from '../../support/pages/training-definition/definition-overview.page';
import {
    frameOf,
    infoContentOf,
    openExisting,
    openInfoEditor,
    type OpenedInfoEditor,
    saveAndWait,
} from '../../support/pages/training-definition/attachment-editor-session';
import {
    dropFiles,
    MarkdownEditorFrame,
} from '../../support/pages/training-definition/markdown-editor-frame';
import {
    definitionWithInfoLevel,
    exportDefinitionAnswer,
    fetchMaterials,
    fetchDefinitionByTitle,
    fetchMaterialHashes,
    importDefinitionBody,
} from '../../support/pages/training-definition/training-definition-data';
import {
    parseArchive,
    retitledArchive,
    ZIP_MEDIA_TYPE,
} from '../../support/scenario/definition-archive';
import {
    dragWithMouse,
    captureDownload,
    errorDialog,
    FileUploadDialog,
    waitForNotification,
} from '../../support/ui';

const MISSING_HASH = '0'.repeat(64);
const SOURCE_VIDEO = { durationSeconds: 12.5, width: 320, height: 240 };
const SOURCE_IMAGE = { width: 64, height: 48 };
const DEFAULT_VIEWPORT = { width: 1280, height: 720 };
const WIDE_VIEWPORT = { width: 1920, height: 1080 };
const NARROW_VIEWPORT = { width: 480, height: 900 };
const SAME_ROW_TOLERANCE_PIXELS = 24;
const HAIRLINE_DRAG_PIXELS = 160;
const POINTER_ACTION_TIMEOUT_MILLISECONDS = 5_000;
const PIXELS_PER_REM = 16;
const TWO_ROW_MAXIMUM_REM = 64;
const THREE_ROW_MAXIMUM_REM = 36;

async function expectContentReferences(
    api: Api,
    definitionId: number,
    files: readonly AttachmentFixture[],
) {
    const content = await infoContentOf(api, definitionId);
    for (const { hash } of files) {
        expect(content).toContain(`attachment:${hash}`);
    }
}

async function expectRawChips(
    frame: MarkdownEditorFrame,
    files: readonly AttachmentFixture[],
) {
    await expect(frame.rawChips).toHaveCount(files.length);
    for (const { fileName } of files) {
        await expect(frame.rawChips.filter({ hasText: fileName })).toHaveCount(
            1,
        );
    }
}

async function expectPreviewCards(
    frame: MarkdownEditorFrame,
    files: readonly AttachmentFixture[],
) {
    await frame.previewTab.click();
    await expect(frame.previewPage).toBeVisible();
    for (const file of files) {
        const card = frame.cardOf(file);
        await expect(card).toBeVisible();
        switch (file.kind) {
            case 'image':
                await expect
                    .poll(() =>
                        card
                            .locator('img')
                            .evaluate(
                                (image: HTMLImageElement) => image.naturalWidth,
                            ),
                    )
                    .toBeGreaterThan(0);
                break;
            case 'audio':
                await expect(
                    card.getByRole('slider', { name: 'Seek' }),
                ).toBeVisible();
                break;
            case 'video':
                await expect(card.locator('video')).toBeAttached();
                break;
            case 'text':
                await expect(card).toContainText('mode: attachment');
                break;
            case 'other':
                await expect(
                    card.getByRole('button', {
                        name: `Download ${file.fileName}`,
                    }),
                ).toBeVisible();
                break;
        }
    }
}

async function expectRenderedAfterReload(
    opened: OpenedInfoEditor,
    files: readonly AttachmentFixture[],
) {
    const { editor, definitionId } = opened;
    const reopened = await openExisting(editor.page, definitionId);
    await expectRawChips(reopened.frame, files);
    await expectPreviewCards(reopened.frame, files);
}

const CARD_DOWNLOAD_PENDING =
    'crczp-attachment-media :is([data-state="idle"], [data-state="not-loaded"], [data-state="loading"], [data-state="downloading"])';

const ATTACHMENT_FILE_ROUTE = '**/training-definitions/*/attachments/*';
const REPORTED_HEAVY_FILE_BYTES = 6 * 1024 * 1024;
const QUEUE_TURN_TIMEOUT_MILLISECONDS = 20_000;
const MAX_CONCURRENT_HEAVY_DOWNLOADS = 2;
const LIGHT_SLOT_COUNT = 3;

/** Attachment downloads held in flight by route interception. */
interface HeldDownloads {
    /** Hashes whose download request has reached the network, in arrival order. */
    requested(): string[];
    /** Lets the held download of the hash proceed, also when its request has not arrived yet. */
    release(hash: string): void;
    releaseAll(): void;
}

/**
 * Holds the file download of every hash in `held` until it is released, and makes the HEAD
 * answer of every hash in `heavy` report a size over the heavy-file threshold, so a small fixture is
 * treated as a heavy file. Installed before the editor opens, so no size is read unrouted.
 */
async function holdDownloads(
    page: Page,
    { held, heavy = [] }: { held: readonly string[]; heavy?: readonly string[] },
): Promise<HeldDownloads> {
    const requested: string[] = [];
    const releases = new Map<string, () => void>();
    const gates = new Map<string, Promise<void>>(
        held.map((hash) => [
            hash,
            new Promise<void>((resolve) => releases.set(hash, resolve)),
        ]),
    );
    await page.route(ATTACHMENT_FILE_ROUTE, async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const hash = url.pathname.split('/').pop() ?? '';
        if (url.searchParams.has('poster')) {
            return route.continue();
        }
        if (request.method() === 'HEAD' && heavy.includes(hash)) {
            const response = await route.fetch();
            return route.fulfill({
                response,
                headers: {
                    ...response.headers(),
                    'content-length': String(REPORTED_HEAVY_FILE_BYTES),
                },
            });
        }
        const gate = gates.get(hash);
        if (request.method() === 'GET' && gate) {
            requested.push(hash);
            await gate;
        }
        return route.continue();
    });
    return {
        requested: () => [...requested],
        release: (hash) => releases.get(hash)?.(),
        releaseAll: () => releases.forEach((release) => release()),
    };
}

/** Distinct in-memory images, each a different file. */
function distinctImages(count: number, offset = 0): AttachmentFixture[] {
    return Array.from({ length: count }, (_, index) =>
        imageFixtureOfSize(16 + offset + index, 16),
    );
}

/** Waits until no card is downloading and each of the first `count` image cards shows its picture. */
async function expectImagesLoaded(
    frame: MarkdownEditorFrame,
    count: number,
): Promise<void> {
    await expect(frame.root.locator(CARD_DOWNLOAD_PENDING)).toHaveCount(0, {
        timeout: QUEUE_TURN_TIMEOUT_MILLISECONDS,
    });
    for (let index = 0; index < count; index++) {
        await expect
            .poll(() =>
                frame.cards
                    .locator('crczp-image-media')
                    .nth(index)
                    .locator('img.image-picture')
                    .evaluate((image: HTMLImageElement) => image.naturalWidth),
            )
            .toBeGreaterThan(0);
    }
}

function hashesOf(files: readonly AttachmentFixture[]): string[] {
    return files.map(({ hash }) => hash);
}

/** Waits until every card has finished its download and stopped moving, so positions read afterwards stay valid. */
async function expectCardsSettled(
    frame: MarkdownEditorFrame,
    count: number,
): Promise<void> {
    await expect(frame.cards).toHaveCount(count);
    await expect(frame.root.locator(CARD_DOWNLOAD_PENDING)).toHaveCount(0);
    let previous = '';
    await expect
        .poll(async () => {
            const boxes = await frame.cards.evaluateAll((cards) =>
                cards.map((card) => {
                    const { x, y, width, height } =
                        card.getBoundingClientRect();
                    return `${x},${y},${width},${height}`;
                }),
            );
            const current = boxes.join(';');
            const settled = current === previous;
            previous = current;
            return settled;
        })
        .toBe(true);
}

/**
 * Presses the pointer where it already rests on the shown insert slot. The slot exists only
 * while the pointer is near it, so a locator click that scrolls or moves the pointer first
 * would remove the element it aims at.
 */
async function clickInsertSlotUnderPointer(
    page: Page,
    frame: MarkdownEditorFrame,
): Promise<void> {
    await expect(frame.insertSlot).toBeVisible();
    await page.mouse.down();
    await page.mouse.up();
}

async function rowCount(locators: readonly Locator[]): Promise<number> {
    const tops: number[] = [];
    for (const locator of locators) {
        const top = (await locator.boundingBox())!.y;
        if (
            !tops.some(
                (known) => Math.abs(known - top) <= SAME_ROW_TOLERANCE_PIXELS,
            )
        ) {
            tops.push(top);
        }
    }
    return tops.length;
}

/** Asserts the header strip stacks into the number of rows its own width calls for. */
async function expectStripLayout(frame: MarkdownEditorFrame) {
    const frameWidthRem =
        (await frame.root.boundingBox())!.width / PIXELS_PER_REM;
    const expectedRows =
        frameWidthRem <= THREE_ROW_MAXIMUM_REM
            ? 3
            : frameWidthRem <= TWO_ROW_MAXIMUM_REM
              ? 2
              : 1;
    await expect.soft(frame.formatToolbar, 'format toolbar').toBeVisible();
    const controls = [
        frame.rawTab,
        frame.materialsToggle,
        frame.expandButton,
        frame.formatToolbar,
    ];
    const rows = await rowCount(controls);
    expect.soft(
        rows,
        `strip rows for a frame ${frameWidthRem.toFixed(1)}rem wide`,
    ).toBe(expectedRows);
}

test.describe('linear-definition.attachments', () => {
    test.use({ account: 'trainingDesigner' });

    test('adds an image, audio, video, text and other file by browsing and placing them', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        test.slow();
        const api = apiAs('trainingDesigner');
        const opened = await openInfoEditor(
            page,
            api,
            uniqueName('attachments-browse'),
            'Intro',
        );
        const { editor, frame, definitionId } = opened;

        await frame.browseMaterials(ATTACHMENT_LIST);
        await expect(frame.materialRows).toHaveCount(ATTACHMENT_LIST.length);
        await frame.rawContent.click();
        for (const file of ATTACHMENT_LIST) {
            await frame.openMaterials();
            await dragWithMouse(
                frame.materialRows.filter({ hasText: file.fileName }),
                frame.rawContent.locator('.cm-line').first(),
            );
            await expect(frame.materialsPanel).toBeHidden();
            await expect(
                frame.rawChips.filter({ hasText: file.fileName }),
            ).toHaveCount(1);
        }

        await saveAndWait(editor);
        await expectContentReferences(api, definitionId, ATTACHMENT_LIST);
        await expectRenderedAfterReload(opened, ATTACHMENT_LIST);
    });

    test('adds an image, audio, video, text and other file by dropping them on the content', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        const api = apiAs('trainingDesigner');
        const opened = await openInfoEditor(
            page,
            api,
            uniqueName('attachments-drop'),
            'Intro',
        );
        const { editor, frame, definitionId } = opened;

        for (const file of ATTACHMENT_LIST) {
            await dropFiles(frame.rawContent, [file]);
            await expect(
                frame.rawChips.filter({ hasText: file.fileName }),
            ).toHaveCount(1);
        }

        await saveAndWait(editor);
        await expectContentReferences(api, definitionId, ATTACHMENT_LIST);
        await expectRenderedAfterReload(opened, ATTACHMENT_LIST);
    });

    test('adds files by dropping them on the Preview and shows the card toolbar on hover', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        test.slow();
        const api = apiAs('trainingDesigner');
        const opened = await openInfoEditor(
            page,
            api,
            uniqueName('attachments-preview-drop'),
            'Intro',
        );
        const { editor, frame, definitionId } = opened;

        await test.step('adds files by dropping them on the Preview', async () => {
            await frame.previewTab.click();
            await expect(frame.previewPage).toBeVisible();
            for (const file of ATTACHMENT_LIST) {
                await dropFiles(frame.previewPage, [file]);
                await expect
                    .soft(frame.cardOf(file), `card of ${file.fileName}`)
                    .toBeVisible();
            }
        });

        await test.step('shows the card toolbar on pointer hover', async () => {
            await frame.cards.nth(0).locator('.attachment-frame').hover();
            await expect
                .soft(frame.cardToolbars.nth(0), 'card toolbar')
                .toHaveCSS('opacity', '1');
        });

        await test.step('keeps the dropped files through save and reload', async () => {
            await saveAndWait(editor);
            await expectContentReferences(api, definitionId, ATTACHMENT_LIST);
            await expectRenderedAfterReload(opened, ATTACHMENT_LIST);
        });
    });

    test('starts light media at most 3 at once, top to bottom', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        const images = distinctImages(LIGHT_SLOT_COUNT + 1);
        const hashes = hashesOf(images);
        const downloads = await holdDownloads(page, { held: hashes });
        const { frame } = await openInfoEditor(
            page,
            apiAs('trainingDesigner'),
            uniqueName('attachments-queue'),
            referencesOf(images),
            images,
        );
        await frame.previewTab.click();

        await expect
            .poll(() => [...downloads.requested()].sort(), {
                timeout: QUEUE_TURN_TIMEOUT_MILLISECONDS,
            })
            .toEqual([...hashes.slice(0, LIGHT_SLOT_COUNT)].sort());
        await expect(
            frame.cards.locator('crczp-image-media').nth(LIGHT_SLOT_COUNT),
        ).toHaveAttribute('data-state', 'idle');
        expect(downloads.requested()).toHaveLength(LIGHT_SLOT_COUNT);

        downloads.release(hashes[0]);
        await expect
            .poll(downloads.requested, {
                timeout: QUEUE_TURN_TIMEOUT_MILLISECONDS,
            })
            .toEqual(hashes);

        downloads.releaseAll();
        await expectImagesLoaded(frame, images.length);
    });

    test.describe('Preview at a wide viewport', () => {
        test.use({ viewport: WIDE_VIEWPORT });

        test('starts a text block between 2 media in Preview from the slot beside them, and only there', async ({
            page,
            apiAs,
            uniqueName,
        }) => {
            const api = apiAs('trainingDesigner');
            const pair = [ATTACHMENTS.image, ATTACHMENTS.audio];
            const { frame } = await openInfoEditor(
                page,
                api,
                uniqueName('attachments-preview-slot'),
                `${referencesOf(pair)}\n\nClosing text`,
                pair,
            );
            await frame.previewTab.click();
            await expect(frame.previewPage).toBeVisible();
            const [first, second] = [frame.cards.nth(0), frame.cards.nth(1)];
            await second.scrollIntoViewIfNeeded();
            const firstBox = (await first.boundingBox())!;
            const secondBox = (await second.boundingBox())!;

            await page.mouse.move(
                firstBox.x + firstBox.width / 2,
                firstBox.y + 4,
            );
            await expect(frame.insertSlot).toBeVisible();
            await page.mouse.move(
                firstBox.x + firstBox.width / 2,
                (firstBox.y + firstBox.height + secondBox.y) / 2,
            );
            await expect(frame.insertSlot).toBeVisible();
            await page.mouse.move(
                secondBox.x + secondBox.width / 2,
                secondBox.y + secondBox.height - 4,
            );
            await expect(frame.insertSlot).toHaveCount(0);

            await page.mouse.move(
                firstBox.x + firstBox.width / 2,
                (firstBox.y + firstBox.height + secondBox.y) / 2,
            );
            await clickInsertSlotUnderPointer(page, frame);
            await expect(frame.previewEditor).toBeFocused();
            await frame.previewEditor.fill('between');
            await page.keyboard.press('Escape');

            await frame.rawTab.click();
            await expect(frame.rawTab).toBeChecked();
            await expect(frame.rawChips).toHaveCount(pair.length);
            await expect(frame.rawContent).toContainText('between');
            await frame.previewTab.click();
            await second.scrollIntoViewIfNeeded();
            const reopenedBox = (await first.boundingBox())!;
            await page.mouse.move(
                reopenedBox.x + reopenedBox.width / 2,
                reopenedBox.y + 4,
            );
            await expect(frame.insertSlot).toBeVisible();
            const inserted = frame.previewPage.locator('.preview-block', {
                hasText: 'between',
            });
            const insertedBox = (await inserted.boundingBox())!;
            await page.mouse.move(
                insertedBox.x + insertedBox.width / 2,
                insertedBox.y + insertedBox.height / 2,
            );
            await expect(frame.insertSlot).toHaveCount(0);
        });

        test('keeps every media card in Preview when a text block is inserted, typed in and deleted', async ({
            page,
            apiAs,
            uniqueName,
        }) => {
            const api = apiAs('trainingDesigner');
            const files = [
                ATTACHMENTS.image,
                ATTACHMENTS.audio,
                ATTACHMENTS.video,
                ATTACHMENTS.text,
            ];
            const { frame } = await openInfoEditor(
                page,
                api,
                uniqueName('attachments-preview-stable'),
                `${referencesOf(files)}\n\nClosing text`,
                files,
            );
            await frame.previewTab.click();
            for (const file of files) {
                await expect(frame.cardOf(file)).toBeVisible();
            }
            await expectCardsSettled(frame, files.length);

            const tagCards = () =>
                frame.cards.evaluateAll((cards) =>
                    cards.forEach((card, index) => {
                        (card as HTMLElement & { cardTag?: number }).cardTag =
                            index;
                    }),
                );
            const survivingTags = () =>
                frame.cards.evaluateAll((cards) =>
                    cards.map(
                        (card) =>
                            (card as HTMLElement & { cardTag?: number })
                                .cardTag ?? -1,
                    ),
                );
            await tagCards();
            const downloads: string[] = [];
            page.on('request', (request) => {
                if (
                    request.url().includes('/materials') ||
                    request.url().includes('attachment')
                ) {
                    downloads.push(request.url());
                }
            });

            const firstBox = (await frame.cards.nth(0).boundingBox())!;
            const secondBox = (await frame.cards.nth(1).boundingBox())!;
            await page.mouse.move(
                firstBox.x + firstBox.width / 2,
                (firstBox.y + firstBox.height + secondBox.y) / 2,
            );
            await clickInsertSlotUnderPointer(page, frame);
            await expect(frame.previewEditor).toBeFocused();
            expect(await survivingTags()).toEqual([0, 1, 2, 3]);

            await frame.previewEditor.fill('abc');
            await expect(frame.previewEditor).toHaveText('abc');
            expect(await survivingTags()).toEqual([0, 1, 2, 3]);

            await page.keyboard.press('Escape');
            expect(await survivingTags()).toEqual([0, 1, 2, 3]);

            await frame.cards.nth(1).focus();
            await page.keyboard.press('Delete');
            await expect(frame.cards).toHaveCount(files.length - 1);
            expect(await survivingTags()).toEqual([0, 2, 3]);
            expect(downloads).toEqual([]);
        });

        test('shows a caret in a new Preview text block and takes typing right after the click', async ({
            page,
            apiAs,
            uniqueName,
        }) => {
            const api = apiAs('trainingDesigner');
            const pair = [ATTACHMENTS.image, ATTACHMENTS.audio];
            const { frame } = await openInfoEditor(
                page,
                api,
                uniqueName('attachments-preview-caret'),
                referencesOf(pair),
                pair,
            );
            await frame.previewTab.click();
            await expectCardsSettled(frame, pair.length);

            const firstBox = (await frame.cards.nth(0).boundingBox())!;
            const secondBox = (await frame.cards.nth(1).boundingBox())!;
            await page.mouse.move(
                firstBox.x + firstBox.width / 2,
                (firstBox.y + firstBox.height + secondBox.y) / 2,
            );
            await clickInsertSlotUnderPointer(page, frame);

            await expect(frame.previewCaret).toBeVisible();
            const caretBox = (await frame.previewCaret.boundingBox())!;
            const scrollerBox = (await frame.previewEditor
                .locator('xpath=ancestor::*[contains(@class, "cm-scroller")]')
                .boundingBox())!;
            expect(caretBox.height).toBeGreaterThan(0);
            expect(caretBox.x).toBeGreaterThanOrEqual(scrollerBox.x);
            await page.keyboard.insertText('typed at once');
            await expect(frame.previewEditor).toHaveText('typed at once');
        });
    });

    test('places the caret after a media chip in Raw with one click, opening a blank line when no text follows', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        const api = apiAs('trainingDesigner');
        const pair = [ATTACHMENTS.image, ATTACHMENTS.audio];
        const { frame } = await openInfoEditor(
            page,
            api,
            uniqueName('attachments-raw-caret'),
            referencesOf(pair),
            pair,
        );

        await frame.rawChips.first().click();
        await page.keyboard.type('x');
        await expect(frame.rawContent).toContainText('x');
        await expect(frame.rawChips).toHaveCount(pair.length);
        const lines = (
            await frame.rawContent.locator('.cm-line').allInnerTexts()
        ).map((line) => line.trim());
        const typedIndex = lines.indexOf('x');
        expect(typedIndex).toBeGreaterThan(0);
        expect(lines[typedIndex - 1]).toBe('');

        await frame.rawChips.last().click();
        await page.keyboard.type('y');
        const after = (
            await frame.rawContent.locator('.cm-line').allInnerTexts()
        ).map((line) => line.trim());
        expect(after.at(-1)).toBe('y');
    });

    test('keeps a material stored without placing it through save and reload', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        const api = apiAs('trainingDesigner');
        const { editor, frame, definitionId } = await openInfoEditor(
            page,
            api,
            uniqueName('attachments-stored'),
            'Intro',
        );

        await frame.browseMaterials([ATTACHMENTS.other]);
        await expect(frame.materialRows).toHaveCount(1);
        await expect(editor.unsavedChangesWarning).toBeVisible();
        await saveAndWait(editor);

        expect(await fetchMaterialHashes(api, definitionId)).toContain(
            ATTACHMENTS.other.hash,
        );
        expect(await infoContentOf(api, definitionId)).not.toContain(
            ATTACHMENTS.other.hash,
        );

        const reopened = await openExisting(page, definitionId);
        await expect(reopened.frame.materialsToggle).toContainText('1 file');
        await reopened.frame.openMaterials();
        await expect(
            reopened.frame.materialRows.filter({
                hasText: ATTACHMENTS.other.fileName,
            }),
        ).toHaveCount(1);
    });

    test('shows a missing reference red in Raw and Preview and fixes it with Choose a file', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        const api = apiAs('trainingDesigner');
        const { editor, frame, definitionId } = await openInfoEditor(
            page,
            api,
            uniqueName('attachments-missing'),
            'Intro',
            [ATTACHMENTS.image],
        );

        await frame.rawContent.fill(`![gone](attachment:${MISSING_HASH})`);
        await expect(frame.missingRawChips).toHaveCount(1);

        await frame.previewTab.click();
        await expect(frame.missingCards).toHaveCount(1);
        await expect(frame.missingCards).toContainText(
            'This file is unavailable',
        );

        await frame.missingCards
            .getByRole('button', { name: 'Choose a file' })
            .click();
        await expect(frame.picker.locator('.picker-option')).toHaveCount(1);
        await frame.picker.locator('.picker-option').click();
        await expect(frame.missingCards).toHaveCount(0);
        await expect(frame.cardOf(ATTACHMENTS.image)).toBeVisible();

        await frame.rawTab.click();
        await expect(frame.missingRawChips).toHaveCount(0);
        await expect(frame.rawChips).toHaveCount(1);

        await saveAndWait(editor);
        const content = await infoContentOf(api, definitionId);
        expect(content).toContain(`attachment:${ATTACHMENTS.image.hash}`);
        expect(content).not.toContain(MISSING_HASH);
    });

    test('keeps names, metadata and embeds when a definition is exported as a ZIP and imported again through the UI', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        test.slow();
        const api = apiAs('trainingDesigner');
        const clashing = textFixtureNamed(
            ATTACHMENTS.image.fileName,
            'a second file named like the image',
        );
        const files = [...ATTACHMENT_LIST, clashing];
        const poster = ATTACHMENTS.image.bytes.toString('base64');
        const metadataOf = ({ kind }: AttachmentFixture) =>
            kind === 'video'
                ? {
                      durationSeconds: SOURCE_VIDEO.durationSeconds,
                      width: SOURCE_VIDEO.width,
                      height: SOURCE_VIDEO.height,
                      poster,
                  }
                : kind === 'image'
                  ? { width: SOURCE_IMAGE.width, height: SOURCE_IMAGE.height }
                  : {};
        const sourceTitle = uniqueName('attachments-export');
        await importDefinitionBody(
            api,
            definitionWithInfoLevel(sourceTitle, referencesOf(files)),
            files,
            metadataOf,
        );

        const overview = new DefinitionOverviewPage(page);
        await overview.goto();
        const row = await overview.findRow(sourceTitle);
        const download = await captureDownload(page, () =>
            overview.action(row, 'download').click(),
        );
        expect(download.fileName).toBe(`${sourceTitle}.zip`);
        const exported = parseArchive(download.bytes);
        expect(Object.keys(exported.files).sort()).toEqual(
            [
                'diagram (1).png',
                'diagram.png',
                'clip.mp4',
                'payload.bin',
                'settings.yaml',
                'tone.wav',
            ].sort(),
        );
        expect(
            new Set(
                Object.values(exported.metadata).map(
                    ({ fileName }) => fileName,
                ),
            ),
        ).toEqual(new Set(files.map(({ fileName }) => fileName)));

        const importedTitle = uniqueName('attachments-imported');
        await overview.uploadButton.click();
        const dialog = new FileUploadDialog(page);
        await dialog.chooseFiles({
            name: download.fileName,
            mimeType: ZIP_MEDIA_TYPE,
            buffer: retitledArchive(download.bytes, importedTitle),
        });
        await expect(dialog.definitionCards).toHaveCount(1);
        await dialog.confirmButton.click();
        expect(
            (
                await waitForNotification(
                    page,
                    'Training definition was uploaded',
                )
            ).kind,
        ).toBe('success');

        await expect
            .poll(() => fetchDefinitionByTitle(api, importedTitle))
            .toBeDefined();
        const imported = (await fetchDefinitionByTitle(api, importedTitle))!;
        const materials = await fetchMaterials(api, imported.id);
        expect(materials.map(({ fileName }) => fileName).sort()).toEqual(
            files.map(({ fileName }) => fileName).sort(),
        );
        expect(materials.map(({ hash }) => hash).sort()).toEqual(
            files.map(({ hash }) => hash).sort(),
        );
        expect(
            materials.find(({ hash }) => hash === ATTACHMENTS.video.hash),
        ).toMatchObject(SOURCE_VIDEO);
        expect(
            materials.find(({ hash }) => hash === ATTACHMENTS.image.hash),
        ).toMatchObject(SOURCE_IMAGE);

        const reExport = await exportDefinitionAnswer(api, imported.id);
        expect(reExport.kind).toBe('zip');
        if (reExport.kind === 'zip') {
            const videoEntry = Object.values(reExport.archive.metadata).find(
                ({ poster: entryPoster }) => entryPoster,
            );
            expect(videoEntry).toMatchObject({
                fileName: ATTACHMENTS.video.fileName,
                poster,
            });
        }

        const { frame } = await openExisting(page, imported.id);
        await expectPreviewCards(frame, ATTACHMENT_LIST);
    });

    test('loads the media cards in Preview without a click', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        const files = [
            ATTACHMENTS.image,
            ATTACHMENTS.audio,
            ATTACHMENTS.video,
            ATTACHMENTS.text,
        ];
        const { frame } = await openInfoEditor(
            page,
            apiAs('trainingDesigner'),
            uniqueName('attachments-automatic-download'),
            referencesOf(files),
            files,
        );
        await frame.previewTab.click();
        await expect(frame.root.locator(CARD_DOWNLOAD_PENDING)).toHaveCount(0);
        await expect(
            frame.cardOf(ATTACHMENTS.image).locator('img.image-picture'),
        ).toBeVisible();
        await expect
            .poll(() =>
                frame
                    .cardOf(ATTACHMENTS.image)
                    .locator('img.image-picture')
                    .evaluate((image: HTMLImageElement) => image.naturalWidth),
            )
            .toBeGreaterThan(0);
        await expect(frame.cardOf(ATTACHMENTS.video)).toHaveAttribute(
            'data-state',
            /^(ready|playing)$/,
        );
        await expect(frame.cardOf(ATTACHMENTS.text)).toContainText(
            'mode: attachment',
        );
        await expect(
            frame
                .cardOf(ATTACHMENTS.audio)
                .getByRole('slider', { name: 'Seek' }),
        ).toBeVisible();
    });

    test('retries a failed image download from the retry button in Preview', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        const { frame } = await openInfoEditor(
            page,
            apiAs('trainingDesigner'),
            uniqueName('attachments-image-retry'),
            ATTACHMENTS.image.reference,
            [ATTACHMENTS.image],
        );
        const attachmentRoute = '**/training-definitions/*/attachments/*';
        await page.route(attachmentRoute, (route) =>
            route.request().method() === 'GET'
                ? route.fulfill({ status: 500, body: '' })
                : route.continue(),
        );
        await frame.previewTab.click();
        const card = frame.cardOf(ATTACHMENTS.image);
        const retry = card.getByRole('button', {
            name: `Retry ${ATTACHMENTS.image.fileName}`,
        });
        await expect(retry).toBeVisible();
        await expect(card.getByRole('alert')).toContainText('Could not load');
        await expect(errorDialog(page)).toBeHidden();

        await page.unroute(attachmentRoute);
        await retry.click();
        await expect
            .poll(() =>
                card
                    .locator('img.image-picture')
                    .evaluate((image: HTMLImageElement) => image.naturalWidth),
            )
            .toBeGreaterThan(0);
    });

    test('runs at most 2 heavy media downloads at once and starts a light one below in the light slot', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        const heavyImages = distinctImages(MAX_CONCURRENT_HEAVY_DOWNLOADS + 1);
        const heavyHashes = hashesOf(heavyImages);
        const light = distinctImages(1, heavyImages.length)[0];
        const files = [...heavyImages, light];
        const downloads = await holdDownloads(page, {
            held: hashesOf(files),
            heavy: heavyHashes,
        });
        const { frame } = await openInfoEditor(
            page,
            apiAs('trainingDesigner'),
            uniqueName('attachments-heavy-cap'),
            referencesOf(files),
            files,
        );
        await frame.previewTab.click();

        // The third heavy file waits for a shared slot; the light file below it takes the
        // light slot.
        await expect
            .poll(() => [...downloads.requested()].sort(), {
                timeout: QUEUE_TURN_TIMEOUT_MILLISECONDS,
            })
            .toEqual(
                [
                    ...heavyHashes.slice(0, MAX_CONCURRENT_HEAVY_DOWNLOADS),
                    light.hash,
                ].sort(),
            );
        expect(downloads.requested()).not.toContain(
            heavyHashes[MAX_CONCURRENT_HEAVY_DOWNLOADS],
        );

        downloads.release(heavyHashes[0]);
        await expect
            .poll(() => downloads.requested().at(-1), {
                timeout: QUEUE_TURN_TIMEOUT_MILLISECONDS,
            })
            .toBe(heavyHashes[MAX_CONCURRENT_HEAVY_DOWNLOADS]);

        downloads.releaseAll();
        await expectImagesLoaded(frame, files.length);
    });

    for (const kind of ['video', 'audio'] as const) {
        test(`starts a queued ${kind} download at once from its play toggle and plays it on arrival`, async ({
            page,
            apiAs,
            uniqueName,
        }) => {
            const target = ATTACHMENTS[kind];
            const leading = distinctImages(MAX_CONCURRENT_HEAVY_DOWNLOADS);
            const files = [...leading, target];
            const downloads = await holdDownloads(page, {
                held: hashesOf(files),
                heavy: hashesOf(files),
            });
            const { frame } = await openInfoEditor(
                page,
                apiAs('trainingDesigner'),
                uniqueName(`attachments-play-queued-${kind}`),
                referencesOf(files),
                files,
            );
            await frame.previewTab.click();
            await expect
                .poll(() => [...downloads.requested()].sort(), {
                    timeout: QUEUE_TURN_TIMEOUT_MILLISECONDS,
                })
                .toEqual([...hashesOf(leading)].sort());

            const card = frame.cardOf(target);
            // Two held heavy downloads fill both shared slots, so the queue cannot start the
            // heavy target; only the click can.
            await expect(card).toHaveAttribute('data-state', 'not-loaded');
            await card
                .getByRole('button', { name: `Play ${target.fileName}` })
                .click();
            await expect(card).toHaveAttribute('data-state', 'downloading');
            await expect
                .poll(downloads.requested, {
                    timeout: QUEUE_TURN_TIMEOUT_MILLISECONDS,
                })
                .toContain(target.hash);

            downloads.release(target.hash);
            await expect(card).toHaveAttribute('data-state', 'playing', {
                timeout: QUEUE_TURN_TIMEOUT_MILLISECONDS,
            });
            if (kind === 'video') {
                await expect
                    .poll(() =>
                        card
                            .locator('video')
                            .evaluate(
                                (video: HTMLVideoElement) => !video.paused,
                            ),
                    )
                    .toBe(true);
            }
            expect(
                downloads.requested().filter((hash) => hash === target.hash),
            ).toHaveLength(1);
            downloads.releaseAll();
        });
    }

    test.describe('failed download', () => {
        async function openFailingDownload(
            page: DefinitionEditorPage['page'],
            api: Api,
            title: string,
        ): Promise<{ frame: MarkdownEditorFrame; download: Locator }> {
            const { frame } = await openInfoEditor(
                page,
                api,
                title,
                ATTACHMENTS.other.reference,
                [ATTACHMENTS.other],
            );
            await page.route(
                '**/training-definitions/*/attachments/*',
                (route) =>
                    route.request().method() === 'GET'
                        ? route.fulfill({ status: 500, body: '' })
                        : route.continue(),
            );
            await frame.previewTab.click();
            const download = frame
                .cardOf(ATTACHMENTS.other)
                .getByRole('button', {
                    name: `Download ${ATTACHMENTS.other.fileName}`,
                });
            return { frame, download };
        }

        test('shows a failed download on the card without the platform error dialog', async ({
            page,
            apiAs,
            uniqueName,
        }) => {
            const { frame, download } = await openFailingDownload(
                page,
                apiAs('trainingDesigner'),
                uniqueName('attachments-failed-download'),
            );
            await download.focus();
            await page.keyboard.press('Enter');
            await expect(
                frame.cardOf(ATTACHMENTS.other).getByRole('alert'),
            ).toContainText('Download failed');
            await expect(errorDialog(page)).toBeHidden();
        });

        test('starts a download from the pointer on a file card in Preview', async ({
            page,
            apiAs,
            uniqueName,
        }) => {
            const { frame, download } = await openFailingDownload(
                page,
                apiAs('trainingDesigner'),
                uniqueName('attachments-pointer-download'),
            );
            await expect(download).toBeEnabled();
            await download.scrollIntoViewIfNeeded();
            await expect(download).toBeInViewport();
            await download.click({
                timeout: POINTER_ACTION_TIMEOUT_MILLISECONDS,
            });
            await expect(
                frame.cardOf(ATTACHMENTS.other).getByRole('alert'),
            ).toContainText('Download failed');
        });
    });

    test.describe('editor frame layout', () => {
        test.use({ viewport: WIDE_VIEWPORT });

        test('checks the layout of the markdown editor frame', async ({
            page,
            apiAs,
            uniqueName,
        }) => {
            test.slow();
            const { frame, editor } = await openInfoEditor(
                page,
                apiAs('trainingDesigner'),
                uniqueName('attachments-layout'),
                'Intro',
            );
            const expandDialog = page
                .getByRole('dialog')
                .filter({ has: page.locator('crczp-markdown-editor-frame') });
            const reloadAtViewport = async (viewport: {
                width: number;
                height: number;
            }): Promise<MarkdownEditorFrame> => {
                await page.setViewportSize(viewport);
                await page.reload();
                await editor.openLevel(0);
                const reloaded = frameOf(editor);
                await reloaded.rawTab.click();
                await expect(reloaded.rawTab).toBeChecked();
                return reloaded;
            };

            await test.step('offers a visible close control in the expand modal', async () => {
                await frame.expandButton.click();
                const close = expandDialog.getByRole('button', {
                    name: /close/i,
                });
                await expect.soft(close, 'close control').toBeVisible();
                await close.click();
                await expect.soft(expandDialog, 'expand modal').toBeHidden();
            });

            await test.step('switches the expand modal with the editor and remembers the view after a reload', async () => {
                await frame.previewTab.click();
                await frame.expandButton.click();
                const expanded = new MarkdownEditorFrame(
                    expandDialog.locator('crczp-markdown-editor-frame'),
                );
                await expect
                    .soft(expanded.previewTab, 'modal view')
                    .toBeChecked();

                await expanded.rawTab.click();
                await page.keyboard.press('Escape');
                await expect.soft(expandDialog, 'expand modal').toBeHidden();
                await expect.soft(frame.rawTab, 'editor view').toBeChecked();

                await frame.previewTab.click();
                await page.reload();
                const reloaded = new DefinitionEditorPage(page);
                await reloaded.openLevel(0);
                await expect
                    .soft(frameOf(reloaded).previewTab, 'remembered view')
                    .toBeChecked();
            });

            for (const viewport of [
                DEFAULT_VIEWPORT,
                WIDE_VIEWPORT,
                NARROW_VIEWPORT,
            ]) {
                await test.step(`lays the header strip out for its own width at a ${viewport.width} px viewport`, async () => {
                    await expectStripLayout(await reloadAtViewport(viewport));
                });
            }

            await test.step('resizes the Preview symmetrically when a hairline is dragged with the pointer', async () => {
                const reloaded = await reloadAtViewport(DEFAULT_VIEWPORT);
                await reloaded.previewTab.click();
                await expect
                    .soft(reloaded.hairlines, 'hairlines')
                    .toHaveCount(2);
                await reloaded.hairlines.first().scrollIntoViewIfNeeded();
                const before = (await reloaded.previewPage.boundingBox())!;
                const handle = (await reloaded.hairlines
                    .first()
                    .boundingBox())!;
                const x = handle.x + handle.width / 2;
                const y = handle.y + handle.height / 2;
                await page.mouse.move(x, y);
                await page.mouse.down();
                await page.mouse.move(x + HAIRLINE_DRAG_PIXELS, y, {
                    steps: 8,
                });
                await page.mouse.up();
                const after = (await reloaded.previewPage.boundingBox())!;

                expect
                    .soft(after.width, 'Preview width after the drag')
                    .toBeLessThan(before.width);
                expect
                    .soft(after.x - before.x, 'left shift of the Preview')
                    .toBeCloseTo(
                        before.x + before.width - (after.x + after.width),
                        -1,
                    );
            });

            await test.step('keeps edits made in the expand modal in the form', async () => {
                const reloaded = await reloadAtViewport(DEFAULT_VIEWPORT);
                await reloaded.expandButton.click();
                await expect.soft(expandDialog, 'expand modal').toBeVisible();
                const expanded = new MarkdownEditorFrame(
                    expandDialog.locator('crczp-markdown-editor-frame'),
                );
                await expect
                    .soft(expanded.materialsToggle, 'materials toggle')
                    .toBeVisible();
                await expanded.rawContent.click();
                await page.keyboard.press('Control+End');
                await page.keyboard.type(' expanded edit');
                await page.keyboard.press('Escape');

                await expect.soft(expandDialog, 'expand modal').toBeHidden();
                await expect
                    .soft(reloaded.rawContent, 'raw content')
                    .toContainText('expanded edit');
            });
        });
    });
});
