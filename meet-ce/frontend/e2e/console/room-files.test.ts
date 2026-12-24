import {
	MeetChatFileEntry,
	MeetChatHistory,
	MeetParticipantType,
	MeetRoom,
	MeetRoomMemberRole,
	MeetRoomOptions,
	MeetUserRole
} from '@openvidu-meet/typings';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { createReadyUser } from '../helpers/auth.helper';
import { contentOf, deletedCards, savedBy, sendFiles, type TestFile } from '../helpers/chat-files.helper';
import { pdfOf, pngOf, textFile, videoFile } from '../helpers/chat-previews.helper';
import { openModeratorsChat, toggleChatPanel } from '../helpers/chat.helper';
import {
	asUser,
	cleanupRooms,
	cleanupUsers,
	confirmDialog,
	gotoRoomDetail,
	newRunId,
	signInAdminBeforeEach
} from '../helpers/console.helper';
import {
	createRoom,
	createRoomAsUser,
	createRoomMember,
	deleteChatFile,
	deleteChatMessage,
	deleteRoomMember,
	endMeeting,
	getChatFiles,
	updateRoomConfig,
	waitForNoActiveMeeting
} from '../helpers/meet-api.helper';
import { openMeeting } from '../helpers/meeting-navigation.helper';
import { expectCopiedText, installClipboardCapture } from '../helpers/ui-utils.helper';

const RUN_ID = newRunId();
const { MODERATOR, SPEAKER } = MeetRoomMemberRole;

signInAdminBeforeEach();

const filesTab = (page: Page) => page.getByRole('tab', { name: /shared files/i });
const tab = (page: Page) => page.locator('ov-room-files-list');
const rows = (page: Page) => tab(page).locator('tr[id^="file-row-"]');
const names = (page: Page) => tab(page).locator('#files-table .file-name');
const rowOf = (page: Page, name: string) => rows(page).filter({ has: page.getByText(name, { exact: true }) });
const emptyTitle = (page: Page) => page.locator('#files-empty-state h3');
const preview = (page: Page) => page.locator('ov-room-file-preview-dialog');
const previewName = (page: Page) => page.locator('#room-file-preview-name');
const notice = (page: Page) => page.locator('.ov-notification[data-kind="message"] .notification-message');

const press = (page: Page, action: 'Preview' | 'Download', name: string) =>
	rowOf(page, name)
		.getByRole('button', { name: `${action} ${name}`, exact: true })
		.click();

const chooseInMenu = async (page: Page, name: string, item: 'Copy file ID' | 'Delete file') => {
	await rowOf(page, name)
		.getByRole('button', { name: `More actions for ${name}` })
		.click();
	await page.getByRole('menuitem', { name: item }).click();
};

const select = async (page: Page, ...fileNames: string[]) => {
	for (const name of fileNames) await page.getByRole('checkbox', { name: `Select ${name}`, exact: true }).check();
};

const openFilesTab = async (page: Page, roomId: string) => {
	await gotoRoomDetail(page, roomId);
	await filesTab(page).click();
	await expect(tab(page)).toBeVisible();
};

test.describe('Console Shared files tab E2E Tests', () => {
	const createdRoomIds: string[] = [];
	const userIds: string[] = [];
	const meetingPages: Page[] = [];

	test.afterEach(async () => {
		await Promise.all(meetingPages.splice(0).map((page) => page.context().close()));
		await cleanupRooms(createdRoomIds.splice(0));
		await cleanupUsers(userIds.splice(0));
	});

	const createFilesRoom = async (options: MeetRoomOptions = {}): Promise<MeetRoom> => {
		const room = await createRoom({ roomName: `${RUN_ID}-files`, ...options });
		createdRoomIds.push(room.roomId);

		return room;
	};

	/** Joins a new member of the room to its meeting, in a browser of its own, with the chat open. */
	const join = async (browser: Browser, roomId: string, name: string, baseRole = SPEAKER) => {
		const member = await createRoomMember(roomId, { name, baseRole });
		const page = await browser.newPage();
		meetingPages.push(page);
		await openMeeting(page, member.accessUrl, { name, videoEnabled: false, audioEnabled: false });
		await toggleChatPanel(page);

		return { page, member };
	};

	const endMeetingOf = async (roomId: string) => {
		await endMeeting(roomId);
		await waitForNoActiveMeeting(roomId);
	};

	/** A room whose ended meeting left these files, sent by Marcos in one message. */
	const roomWithFiles = async (browser: Browser, files: TestFile[], options: MeetRoomOptions = {}) => {
		const room = await createFilesRoom(options);
		const marcos = await join(browser, room.roomId, 'Marcos');
		await sendFiles(marcos.page, files);
		await endMeetingOf(room.roomId);

		return room;
	};

	test.describe('the list', () => {
		test('lists the files of both chats newest first, with sender, chat and size', async ({ page, browser }) => {
			const room = await createFilesRoom();
			const marcos = await join(browser, room.roomId, 'Marcos');
			const lucia = await join(browser, room.roomId, 'Lucía', MODERATOR);
			await sendFiles(marcos.page, [pdfOf('hoja-de-ruta.pdf', 1, 2_516_582)]);
			await openModeratorsChat(lucia.page);
			await sendFiles(lucia.page, [{ name: 'presupuesto.xlsx', startsAs: 'docx' }]);

			await openFilesTab(page, room.roomId);

			await expect(names(page)).toHaveText(['presupuesto.xlsx', 'hoja-de-ruta.pdf']);
			await expect(rowOf(page, 'presupuesto.xlsx')).toContainText('Lucía');
			await expect(rowOf(page, 'presupuesto.xlsx')).toContainText('Moderators');
			await expect(rowOf(page, 'hoja-de-ruta.pdf')).toContainText('Marcos');
			await expect(rowOf(page, 'hoja-de-ruta.pdf')).toContainText('Everyone');
			await expect(rowOf(page, 'hoja-de-ruta.pdf')).toContainText('2.4 MB');
		});

		test('lists the files of earlier meetings with the date of their message', async ({ page, browser }) => {
			const room = await roomWithFiles(browser, [{ name: 'old.pdf' }], {
				config: { chat: { enabled: true, persist: true, history: MeetChatHistory.CURRENT_MEETING } }
			});
			const [{ sendDate }] = await getChatFiles(room.roomId);

			await openFilesTab(page, room.roomId);

			const sent = new Date(sendDate);
			await expect(rowOf(page, 'old.pdf').locator('.date')).toHaveText(
				sent.toLocaleDateString('en-US', { dateStyle: 'medium' })
			);
			await expect(rowOf(page, 'old.pdf').locator('.time')).toHaveText(
				sent.toLocaleTimeString('en-US', { timeStyle: 'short' })
			);
		});

		test('loads more files until all of them are listed and counts them in its label', async ({
			page,
			browser
		}) => {
			const room = await createFilesRoom();
			const marcos = await join(browser, room.roomId, 'Marcos');
			const files = Array.from({ length: 25 }, (_, index) => textFile(`file-${index + 1}.txt`, 'a'));

			for (let first = 0; first < files.length; first += 10) {
				await sendFiles(marcos.page, files.slice(first, first + 10));
			}

			await openFilesTab(page, room.roomId);
			await expect(rows(page)).toHaveCount(20);

			await page.locator('#files-load-more-btn').click();

			await expect(rows(page)).toHaveCount(25);
			await expect(page.locator('#files-load-more-btn')).toHaveCount(0);
			await expect(filesTab(page).locator('.tab-count')).toHaveText('25');
		});

		test('shows Former member for a file of a member who was removed', async ({ page, browser }) => {
			const room = await createFilesRoom();
			const marta = await join(browser, room.roomId, 'Marta');
			await sendFiles(marta.page, [{ name: 'plan.pdf' }]);
			await endMeetingOf(room.roomId);
			await deleteRoomMember(room.roomId, marta.member.memberId);

			await openFilesTab(page, room.roomId);

			await expect(rowOf(page, 'plan.pdf')).toContainText('Former member');
			await expect(rowOf(page, 'plan.pdf')).not.toContainText('Marta');
		});

		test('lists a file shared while the tab is open once refreshed', async ({ page, browser }) => {
			const room = await createFilesRoom();
			const marcos = await join(browser, room.roomId, 'Marcos');
			await sendFiles(marcos.page, [{ name: 'plan.pdf' }]);
			await openFilesTab(page, room.roomId);
			await expect(names(page)).toHaveText(['plan.pdf']);

			await sendFiles(marcos.page, [{ name: 'panel.png' }]);
			await page.locator('#files-refresh-btn').click();

			await expect(names(page)).toHaveText(['panel.png', 'plan.pdf']);
		});

		test('keeps the tab in the URL across a reload', async ({ page }) => {
			const room = await createFilesRoom();
			await openFilesTab(page, room.roomId);
			await expect(page).toHaveURL(/[?&]tab=files/);

			await page.reload({ waitUntil: 'domcontentloaded' });

			await expect(filesTab(page)).toHaveAttribute('aria-selected', 'true');
			await expect(tab(page)).toBeVisible();
		});

		test('shows the owner of the room its three tabs', async ({ browser }) => {
			const { user, accessToken } = await createReadyUser('Console owner', MeetUserRole.ROOM_MANAGER);
			userIds.push(user.userId);
			const room = await createRoomAsUser(accessToken, { roomName: `${RUN_ID}-owned` });
			createdRoomIds.push(room.roomId);

			await asUser(browser, user, async (page) => {
				await gotoRoomDetail(page, room.roomId);

				await expect(page.getByRole('tab')).toHaveText([/Recordings/, /Room Members/, /Shared files/]);
			});
		});
	});

	test('searches by name and filters by type and chat', async ({ page, browser }) => {
		const room = await createFilesRoom();
		const marcos = await join(browser, room.roomId, 'Marcos');
		const lucia = await join(browser, room.roomId, 'Lucía', MODERATOR);
		await sendFiles(marcos.page, [{ name: 'Hoja-de-ruta.pdf' }, { name: 'boceto.png' }, { name: 'ruta-norte.md' }]);
		await openModeratorsChat(lucia.page);
		await sendFiles(lucia.page, [{ name: 'captura.png' }, { name: 'notas.md' }]);
		await openFilesTab(page, room.roomId);
		const all = ['captura.png', 'notas.md', 'Hoja-de-ruta.pdf', 'boceto.png', 'ruta-norte.md'];
		await expect(names(page)).toHaveText(all);

		await test.step('Searching part of a name in any letter case', async () => {
			await page.locator('#files-search-input').fill('RUTA');
			await page.locator('#files-search-input').press('Enter');

			await expect(names(page)).toHaveText(['Hoja-de-ruta.pdf', 'ruta-norte.md']);
		});

		await test.step('A search that finds nothing offers to clear it', async () => {
			await page.locator('#files-search-input').fill('nothing-is-called-this');
			await page.locator('#files-search-input').press('Enter');
			await expect(page.locator('#files-no-match-state')).toContainText('No files match');

			await page.locator('#files-clear-filters-btn').click();

			await expect(names(page)).toHaveText(all);
		});

		await test.step('Images of the moderators chat', async () => {
			await page.locator('#files-type-images').click();
			await expect(names(page)).toHaveText(['captura.png', 'boceto.png']);

			await page.locator('#files-chat-filter').click();
			await page.locator('#files-chat-moderators').click();

			await expect(names(page)).toHaveText(['captura.png']);
		});
	});

	test.describe('with no files', () => {
		test('says no files have been shared yet', async ({ page }) => {
			const room = await createFilesRoom();

			await openFilesTab(page, room.roomId);

			await expect(emptyTitle(page)).toHaveText('No files shared yet');
		});

		test('says a room that does not save its chat does not keep its files, and offers to edit it', async ({
			page,
			browser
		}) => {
			const room = await createFilesRoom({ config: { chat: { enabled: true, persist: false } } });
			const marcos = await join(browser, room.roomId, 'Marcos');
			await sendFiles(marcos.page, [{ name: 'plan.pdf' }]);

			await openFilesTab(page, room.roomId);

			await expect(emptyTitle(page)).toHaveText('This room does not keep its files');
			await expect(rows(page)).toHaveCount(0);
			await expect(page.locator('#files-edit-room-btn')).toBeVisible();
		});

		test('says an encrypted room does not keep its files', async ({ page }) => {
			const room = await createFilesRoom({ config: { e2ee: { enabled: true } } });

			await openFilesTab(page, room.roomId);

			await expect(emptyTitle(page)).toHaveText('This room does not keep its files');
		});

		test('says file sharing is off, and offers to edit the room', async ({ page }) => {
			const room = await createFilesRoom({ config: { file: { enabled: false } } });

			await openFilesTab(page, room.roomId);

			await expect(emptyTitle(page)).toHaveText('File sharing is off');

			await page.locator('#files-edit-room-btn').click();

			await expect(page).toHaveURL(new RegExp(`/rooms/${room.roomId}/edit`));
		});

		test('lists the files shared before file sharing was turned off', async ({ page, browser }) => {
			const room = await roomWithFiles(browser, [{ name: 'plan.pdf' }]);
			await updateRoomConfig(room.roomId, { file: { enabled: false } });

			await openFilesTab(page, room.roomId);

			await expect(names(page)).toHaveText(['plan.pdf']);
		});
	});

	test('previews over the page the files it can show and moves between them', async ({ page, browser }) => {
		const room = await roomWithFiles(browser, [
			pdfOf('hoja-de-ruta.pdf', 2),
			{ name: 'contrato.docx' },
			{ name: 'boceto.png', head: pngOf(300, 200), size: 0 },
			videoFile('demo.webm')
		]);
		await openFilesTab(page, room.roomId);

		await test.step('A file with no preview offers the download alone', async () => {
			await expect(rowOf(page, 'contrato.docx').getByRole('button', { name: /^Preview/ })).toHaveCount(0);
			await expect(rowOf(page, 'contrato.docx').getByRole('button', { name: /^Download/ })).toHaveCount(1);
		});

		await test.step('A PDF shows its first page with its details', async () => {
			await press(page, 'Preview', 'hoja-de-ruta.pdf');

			await expect(previewName(page)).toHaveText('hoja-de-ruta.pdf');
			await expect(preview(page).locator('.details')).toContainText('Marcos');
			await expect(preview(page).locator('.details')).toContainText('Everyone');
			await expect(preview(page).locator('.details')).toContainText(String(new Date().getFullYear()));
			await expect(preview(page).locator('.details')).toContainText(/\d+(\.\d)? (B|KB)/);
			await expect(preview(page).locator('.canvas-host canvas')).toBeVisible();
		});

		await test.step('The next arrow skips the file with no preview', async () => {
			await page.locator('#preview-next-btn').click();

			await expect(previewName(page)).toHaveText('boceto.png');
			await expect(preview(page).locator('img')).toHaveJSProperty('naturalWidth', 300);
		});

		await test.step('A video plays', async () => {
			await page.locator('#preview-next-btn').click();

			await expect(previewName(page)).toHaveText('demo.webm');
			await expect
				.poll(() =>
					preview(page)
						.locator('video')
						.evaluate((video: HTMLVideoElement) => video.currentTime)
				)
				.toBeGreaterThan(0);
		});

		await test.step('Escape and the close button close it', async () => {
			await page.keyboard.press('Escape');
			await expect(preview(page)).toHaveCount(0);

			await press(page, 'Preview', 'boceto.png');
			await page.locator('#preview-close-btn').click();
			await expect(preview(page)).toHaveCount(0);
		});
	});

	test('says in the preview that a file deleted meanwhile is no longer available', async ({ page, browser }) => {
		const room = await roomWithFiles(browser, [{ name: 'plan.pdf' }]);
		await openFilesTab(page, room.roomId);
		await expect(names(page)).toHaveText(['plan.pdf']);
		const [{ file }] = await getChatFiles(room.roomId);
		await deleteChatFile(room.roomId, file.fileId);

		await press(page, 'Preview', 'plan.pdf');

		await expect(preview(page).locator('.viewer-problem')).toContainText('This file is no longer available');
	});

	test('downloads one file, the selection as a ZIP and copies a fileId', async ({ page, browser }) => {
		const contract: TestFile = { name: 'contrato.docx', size: 312 * 1024 };
		const room = await roomWithFiles(browser, [
			{ name: 'hoja-de-ruta.pdf' },
			{ name: 'boceto.png' },
			{ name: 'presupuesto.xlsx', startsAs: 'docx' },
			contract
		]);
		await openFilesTab(page, room.roomId);

		await test.step('One file', async () => {
			const { filename, content } = await savedBy(page, () => press(page, 'Download', 'contrato.docx'));

			expect(filename).toBe('contrato.docx');
			expect(content.equals(contentOf(contract))).toBe(true);
		});

		await test.step('The selected files as one ZIP', async () => {
			const selected = ['hoja-de-ruta.pdf', 'boceto.png', 'presupuesto.xlsx'];
			await select(page, ...selected);

			const { filename, content } = await savedBy(page, () => page.locator('#files-bulk-download-btn').click());

			expect(filename).toBe('files.zip');

			for (const name of selected) expect(content.includes(name)).toBe(true);

			expect(content.includes('contrato.docx')).toBe(false);
		});

		await test.step('Copy file ID', async () => {
			const listed = (await getChatFiles(room.roomId)).find(({ file }) => file.name === 'contrato.docx')!;
			await installClipboardCapture(page);
			await page.locator('#files-clear-selection-btn').click();

			await chooseInMenu(page, 'contrato.docx', 'Copy file ID');

			await expectCopiedText(page, listed.file.fileId);
		});
	});

	test('disables download and delete above 100 selected files, saying why', async ({ page }) => {
		const room = await createFilesRoom();
		const items: MeetChatFileEntry[] = Array.from({ length: 101 }, (_, index) => ({
			file: { fileId: `file-${index}`, name: `file-${index}.pdf`, mimeType: 'application/pdf', size: 1024 },
			messageId: `message-${index}`,
			meetingId: 'meeting',
			channel: 'all',
			sendDate: Date.now(),
			sender: { participantIdentity: 'marcos', participantName: 'Marcos', type: MeetParticipantType.USER }
		}));
		await page.route(/\/rooms\/[^/]+\/chat\/files\?/, (route) =>
			route.fulfill({ json: { items, pagination: { isTruncated: false, maxItems: 101 } } })
		);
		await openFilesTab(page, room.roomId);

		await page.getByRole('checkbox', { name: 'Select all files' }).check();

		await expect(page.locator('#files-bulk-download-btn')).toBeDisabled();
		await expect(page.locator('#files-bulk-delete-btn')).toBeDisabled();
		await expect(page.locator('#files-selection-limit')).toContainText('at most 100 files');
	});

	test('deletes one file after confirming, which the meeting in progress sees at once', async ({ page, browser }) => {
		const room = await createFilesRoom();
		const marcos = await join(browser, room.roomId, 'Marcos');
		await sendFiles(marcos.page, [{ name: 'plan.pdf' }], 'the plan');
		await openFilesTab(page, room.roomId);

		await test.step('Cancelling keeps the file', async () => {
			await chooseInMenu(page, 'plan.pdf', 'Delete file');
			await page.getByRole('button', { name: 'Cancel' }).click();

			const { filename } = await savedBy(page, () => press(page, 'Download', 'plan.pdf'));

			expect(filename).toBe('plan.pdf');
		});

		await test.step('Confirming deletes it', async () => {
			await chooseInMenu(page, 'plan.pdf', 'Delete file');
			await confirmDialog(page);

			await expect(rows(page)).toHaveCount(0);
			await expect(deletedCards(marcos.page)).toHaveText(['File deleted']);
		});
	});

	test('deletes from the preview and then a selection', async ({ page, browser }) => {
		const room = await roomWithFiles(browser, [
			{ name: 'plan.pdf' },
			{ name: 'hoja-de-ruta.pdf' },
			{ name: 'boceto.png' },
			{ name: 'presupuesto.xlsx', startsAs: 'docx' }
		]);
		await openFilesTab(page, room.roomId);

		await test.step('From the preview, which closes', async () => {
			await press(page, 'Preview', 'plan.pdf');
			await page.locator('#preview-delete-btn').click();
			await confirmDialog(page);

			await expect(preview(page)).toHaveCount(0);
			await expect(names(page)).toHaveText(['hoja-de-ruta.pdf', 'boceto.png', 'presupuesto.xlsx']);
		});

		await test.step('Three selected files', async () => {
			await select(page, 'hoja-de-ruta.pdf', 'boceto.png', 'presupuesto.xlsx');
			await page.locator('#files-bulk-delete-btn').click();
			await expect(page.locator('.confirm-button')).toHaveText('Delete 3 files');
			await confirmDialog(page);

			await expect(rows(page)).toHaveCount(0);
			await expect(page.locator('#files-selection-bar')).toHaveCount(0);
		});
	});

	test('says how many of the selected files could not be deleted', async ({ page, browser }) => {
		const room = await createFilesRoom();
		const marcos = await join(browser, room.roomId, 'Marcos');
		await sendFiles(marcos.page, [{ name: 'plan.pdf' }]);
		await sendFiles(marcos.page, [{ name: 'notes.md' }]);
		await openFilesTab(page, room.roomId);
		await select(page, 'plan.pdf', 'notes.md');
		const notes = (await getChatFiles(room.roomId)).find(({ file }) => file.name === 'notes.md')!;
		await deleteChatMessage(room.roomId, notes.messageId);

		await page.locator('#files-bulk-delete-btn').click();
		await confirmDialog(page);

		await expect(notice(page)).toContainText('1 file could not be deleted');
		await expect(rowOf(page, 'plan.pdf')).toHaveCount(0);
	});
});
