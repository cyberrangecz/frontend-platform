import type { Page } from '@playwright/test';
import type { Api } from '../../support/api/api-client';
import { accountFor } from '../../support/accounts';
import {
    editStoredAttachments,
    refuseAttachmentDatabase,
    refuseAttachmentWrites,
    STORED_ATTACHMENT_LIFETIME_MILLISECONDS,
    storedAttachments,
    storedRecordsOf,
    watchAttachmentDownloads,
} from '../../support/attachment-store';
import { freshStorageState } from '../../support/fresh-storage-state';
import { expect, test } from '../../support/fixtures';
import { ATTACHMENTS } from '../../support/scenario/attachment-fixtures';
import { openExisting, openInfoEditor } from '../../support/pages/training-definition/attachment-editor-session';
import {
    definitionWithInfoLevel,
    importDefinitionBody,
} from '../../support/pages/training-definition/training-definition-data';
import type { MarkdownEditorFrame } from '../../support/pages/training-definition/markdown-editor-frame';
import { logoutMenuItem, openUserMenu, waitForPageReady } from '../../support/ui';

const { image, video } = ATTACHMENTS;
const LOGIN_URL = /\/login(\?|$)/;
const EXPIRED_PROBE_HASH = 'e'.repeat(64);

async function expectImageShown(frame: MarkdownEditorFrame): Promise<void> {
    await expect
        .poll(() =>
            frame
                .cardOf(image)
                .locator('img.image-picture')
                .evaluate((picture: HTMLImageElement) => picture.naturalWidth),
        )
        .toBeGreaterThan(0);
}

/** Opens the definition's info level in Preview, as a fresh page load, and waits for the image to show. */
async function showImageOf(page: Page, definitionId: number): Promise<MarkdownEditorFrame> {
    const { frame } = await openExisting(page, definitionId);
    await frame.previewTab.click();
    await expectImageShown(frame);
    return frame;
}

test.describe('linear-definition.attachments browser store', () => {
    test.use({ account: 'trainingDesigner' });

    /** Imports a definition showing the image, shows it in Preview, and waits until its bytes are stored. */
    async function storeImage(page: Page, api: Api, title: string): Promise<number> {
        const { frame, definitionId } = await openInfoEditor(page, api, title, image.reference, [image]);
        await frame.previewTab.click();
        await expectImageShown(frame);
        await expect.poll(async () => (await storedRecordsOf(page, image.hash)).length).toBe(1);
        return definitionId;
    }

    test('serves a stored image after a reload from IndexedDB without downloading it again', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        const definitionId = await storeImage(page, apiAs('trainingDesigner'), uniqueName('attachments-store-reload'));
        const downloads = watchAttachmentDownloads(page);

        await showImageOf(page, definitionId);

        expect(downloads.files(image.hash)).toBe(0);
    });

    test('lets a second tab show the stored image without downloading it', async ({ page, apiAs, uniqueName }) => {
        const definitionId = await storeImage(page, apiAs('trainingDesigner'), uniqueName('attachments-store-second-tab'));
        const secondTab = await page.context().newPage();
        const downloads = watchAttachmentDownloads(secondTab);

        await showImageOf(secondTab, definitionId);

        expect(downloads.files(image.hash)).toBe(0);
        await secondTab.close();
    });

    test('keeps a stored image for 3 days from storing it', async ({ page, apiAs, uniqueName }) => {
        const { frame } = await openInfoEditor(
            page,
            apiAs('trainingDesigner'),
            uniqueName('attachments-store-lifetime'),
            image.reference,
            [image],
        );
        const shownFrom = await page.evaluate(() => Date.now());
        await frame.previewTab.click();
        await expectImageShown(frame);
        await expect.poll(async () => (await storedRecordsOf(page, image.hash)).length).toBe(1);
        const storedBy = await page.evaluate(() => Date.now());

        const [record] = await storedRecordsOf(page, image.hash);
        expect(record!.expiresAt).toBeGreaterThanOrEqual(shownFrom + STORED_ATTACHMENT_LIFETIME_MILLISECONDS);
        expect(record!.expiresAt).toBeLessThanOrEqual(storedBy + STORED_ATTACHMENT_LIFETIME_MILLISECONDS);
        expect(record!.runId).toBeUndefined();
    });

    test('deletes expired records on the next start and downloads an expired image again', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        const definitionId = await storeImage(page, apiAs('trainingDesigner'), uniqueName('attachments-store-expired'));
        const [stored] = await storedRecordsOf(page, image.hash);
        await editStoredAttachments(page, {
            action: 'add-expired',
            userId: stored!.userId,
            definitionId: 0,
            hash: EXPIRED_PROBE_HASH,
        });
        await editStoredAttachments(page, { action: 'expire-all' });
        const downloads = watchAttachmentDownloads(page);

        await showImageOf(page, definitionId);

        expect(downloads.files(image.hash)).toBe(1);
        await expect.poll(async () => (await storedRecordsOf(page, EXPIRED_PROBE_HASH)).length).toBe(0);
        await expect
            .poll(async () => (await storedRecordsOf(page, image.hash))[0]?.expiresAt ?? 0)
            .toBeGreaterThan(await page.evaluate(() => Date.now()));
    });

    test('downloads an image whose record is missing again and stores it anew', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        const definitionId = await storeImage(page, apiAs('trainingDesigner'), uniqueName('attachments-store-missing'));
        await editStoredAttachments(page, { action: 'delete', hash: image.hash });
        const downloads = watchAttachmentDownloads(page);

        await showImageOf(page, definitionId);

        expect(downloads.files(image.hash)).toBe(1);
        await expect.poll(async () => (await storedRecordsOf(page, image.hash)).length).toBe(1);
    });

    test('downloads an image whose record is corrupted again and stores the fresh bytes', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        const definitionId = await storeImage(page, apiAs('trainingDesigner'), uniqueName('attachments-store-corrupted'));
        await editStoredAttachments(page, { action: 'corrupt', hash: image.hash });
        const downloads = watchAttachmentDownloads(page);

        await showImageOf(page, definitionId);

        expect(downloads.files(image.hash)).toBe(1);
        await expect
            .poll(async () => (await storedRecordsOf(page, image.hash)).map(({ holdsBytes, size }) => ({ holdsBytes, size })))
            .toEqual([{ holdsBytes: true, size: image.bytes.length }]);
    });

    test('shows the image and stores nothing when the storage refuses the write', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        await refuseAttachmentWrites(page);
        const { frame, definitionId } = await openInfoEditor(
            page,
            apiAs('trainingDesigner'),
            uniqueName('attachments-store-refused'),
            image.reference,
            [image],
        );
        await frame.previewTab.click();
        await expectImageShown(frame);
        const downloads = watchAttachmentDownloads(page);

        await showImageOf(page, definitionId);

        expect(downloads.files(image.hash)).toBe(1);
        expect(await storedAttachments(page)).toEqual([]);
    });

    test('shows the image on every visit when IndexedDB cannot be opened', async ({ page, apiAs, uniqueName }) => {
        await refuseAttachmentDatabase(page);
        const { frame, definitionId } = await openInfoEditor(
            page,
            apiAs('trainingDesigner'),
            uniqueName('attachments-store-unavailable'),
            image.reference,
            [image],
        );
        await frame.previewTab.click();
        await expectImageShown(frame);
        const downloads = watchAttachmentDownloads(page);

        await showImageOf(page, definitionId);

        expect(downloads.files(image.hash)).toBe(1);
    });

    test('serves a stored poster after a reload without asking the server again', async ({
        page,
        apiAs,
        uniqueName,
    }) => {
        await page.route('**/training-definitions/*/attachments/*', (route) =>
            new URL(route.request().url()).searchParams.has('poster')
                ? route.fulfill({ status: 200, contentType: image.mimeType, body: image.bytes })
                : route.fallback(),
        );
        const definition = await importDefinitionBody(
            apiAs('trainingDesigner'),
            definitionWithInfoLevel(uniqueName('attachments-store-poster'), video.reference),
            [video],
            () => ({ poster: image.bytes.toString('base64') }),
        );
        const definitionId = definition.id;
        const { frame } = await openExisting(page, definitionId);
        await frame.previewTab.click();
        await expect(frame.cardOf(video)).toHaveAttribute('data-poster', 'stored');
        await expect.poll(async () => (await storedRecordsOf(page, video.hash, 'poster')).length).toBe(1);
        const downloads = watchAttachmentDownloads(page);

        const reopened = await openExisting(page, definitionId);
        await reopened.frame.previewTab.click();

        await expect(reopened.frame.cardOf(video)).toHaveAttribute('data-poster', 'stored');
        expect(downloads.posters(video.hash)).toBe(0);
    });

    test('deletes the stored attachments of the user who signs out', async ({ page, apiAs, uniqueName }) => {
        await storeImage(page, apiAs('trainingDesigner'), uniqueName('attachments-store-sign-out'));
        const applicationOrigin = new URL(page.url()).origin;
        const loginUrl = new URL('/login', applicationOrigin).href;
        // Answers every navigation leaving the application with a redirect to its login page; no request reaches the identity provider.
        const leaveApplication = (url: URL): boolean => url.origin !== applicationOrigin;
        await page.route(leaveApplication, (route) =>
            route.request().isNavigationRequest()
                ? route.fulfill({ status: 302, headers: { location: loginUrl } })
                : route.fallback(),
        );

        await openUserMenu(page);
        await logoutMenuItem(page).click();
        await expect(page).toHaveURL(LOGIN_URL);

        await expect.poll(() => storedAttachments(page)).toEqual([]);
    });

    test('deletes the stored attachments of the previous user once another user signs in on the same browser', async ({
        page,
        apiAs,
        uniqueName,
        browserKey,
        origin,
    }) => {
        await storeImage(page, apiAs('trainingDesigner'), uniqueName('attachments-store-sign-in'));
        const [stored] = await storedRecordsOf(page, image.hash);

        const secondUser = await freshStorageState(accountFor('trainingOrganizer', browserKey), origin);
        const tokens = secondUser.origins.find((entry) =>
            entry.localStorage.some(({ name }) => name === 'refresh_token'),
        )!.localStorage;
        await page.evaluate((entries) => {
            localStorage.clear();
            for (const { name, value } of entries) {
                localStorage.setItem(name, value);
            }
        }, tokens);
        await page.goto('/home');
        await waitForPageReady(page);

        await expect
            .poll(async () => (await storedAttachments(page)).filter(({ userId }) => userId === stored!.userId))
            .toEqual([]);
    });
});
