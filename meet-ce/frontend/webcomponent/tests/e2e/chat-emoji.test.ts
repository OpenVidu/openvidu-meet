import { expect, test } from '@playwright/test';
import { createRoom, deleteRooms } from '../helpers/meet-api.helper';
import { openMeeting } from '../helpers/testapp.helper';
import { wcLocator } from '../helpers/webcomponent.helper';

const EMOJI_DATA = /\/assets\/emoji\/[a-z]+\.json$/;

test.describe('Chat emoji picker in the element E2E Tests', () => {
	const createdRoomIds: string[] = [];

	test.afterAll(async () => {
		await deleteRooms(createdRoomIds);
	});

	test('should open on the origin of the host page, insert the emoji picked and revalidate its data when it opens again', async ({
		page
	}) => {
		const { roomId } = await createRoom();
		createdRoomIds.push(roomId);
		const requests: string[] = [];
		page.on('request', (request) => {
			if (EMOJI_DATA.test(new URL(request.url()).pathname)) requests.push(request.method());
		});
		await openMeeting(page, roomId);
		await wcLocator(page, '#chat-panel-btn').click();
		const picker = wcLocator(page, 'ov-chat-emoji-picker emoji-picker');
		const input = wcLocator(page, '#chat-input');

		await input.fill('ab');
		await input.evaluate((textarea: HTMLTextAreaElement) => textarea.setSelectionRange(1, 1));
		await wcLocator(page, '#emoji-btn').click();
		await expect(picker.locator('.tabpanel button.emoji').first()).toBeVisible();
		await picker.locator('.tabpanel button.emoji:text-is("😀")').click();

		await expect(input).toHaveValue('a😀b');
		expect(requests).toEqual(['GET']);

		await wcLocator(page, '#emoji-btn').click();
		await expect(picker).toHaveCount(0);
		await wcLocator(page, '#emoji-btn').click();
		await expect(picker.locator('.tabpanel button.emoji').first()).toBeVisible();

		await expect.poll(() => requests).toEqual(['GET', 'HEAD']);
	});
});
