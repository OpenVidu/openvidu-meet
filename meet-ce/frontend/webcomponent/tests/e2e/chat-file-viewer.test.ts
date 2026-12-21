import { expect, test } from '@playwright/test';
import { pdfOf } from '../../../e2e/helpers/chat-previews.helper';
import { MEET_API_URL } from '../config';
import { createRoom, deleteRooms } from '../helpers/meet-api.helper';
import { openMeeting } from '../helpers/testapp.helper';
import { wcLocator } from '../helpers/webcomponent.helper';

test.describe('Chat file viewer in the element E2E Tests', () => {
	const createdRoomIds: string[] = [];

	test.afterAll(async () => {
		await deleteRooms(createdRoomIds);
	});

	test('should open a PDF of a message from the origin of the host page, with its worker and its pages read from Meet', async ({
		page
	}) => {
		const { roomId } = await createRoom();
		createdRoomIds.push(roomId);
		const { name, head, tail, size } = pdfOf('plan.pdf', 3, 1024 * 1024);
		const meetRequests: string[] = [];
		const rangedAnswers: number[] = [];

		page.on('request', (request) => {
			if (new URL(request.url()).origin === new URL(MEET_API_URL).origin) meetRequests.push(request.url());
		});
		page.on('response', (response) => {
			if (/\/files\/[^/]+$/.test(new URL(response.url()).pathname) && response.request().headers()['range']) {
				rangedAnswers.push(response.status());
			}
		});
		await openMeeting(page, roomId);

		expect(new URL(page.url()).origin).not.toBe(new URL(MEET_API_URL).origin);

		await wcLocator(page, '#chat-panel-btn').click();
		await wcLocator(page, '#attach-input').setInputFiles({
			name,
			mimeType: 'application/pdf',
			buffer: Buffer.concat([head!, Buffer.alloc(size! - head!.length - tail!.length), tail!])
		});
		await wcLocator(page, '#chat-input').fill('the plan');
		await expect(wcLocator(page, '#send-btn')).toBeEnabled({ timeout: 30_000 });
		await wcLocator(page, '#send-btn').click();
		await wcLocator(page, 'ov-chat-file .file-preview').click();

		await expect(wcLocator(page, 'ov-file-viewer .viewer-name')).toHaveText('plan.pdf');
		await expect(wcLocator(page, 'ov-pdf-viewer canvas')).toBeVisible({ timeout: 30_000 });
		await expect(wcLocator(page, 'ov-pdf-viewer .page-position')).toHaveText('Page 1 of 3');
		expect(meetRequests.some((url) => url.endsWith('/assets/pdfjs/pdf.worker.min.mjs'))).toBe(true);
		expect(rangedAnswers).toContain(206);

		await wcLocator(page, 'ov-pdf-viewer [aria-label="Next page"]').click();

		await expect(wcLocator(page, 'ov-pdf-viewer .page-position')).toHaveText('Page 2 of 3');
	});
});
