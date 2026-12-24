import {
	MeetChatHistory,
	MeetRoomMemberRole,
	type MeetChatMessage,
	type MeetPermissionKey,
	type MeetRoomOptions
} from '@openvidu-meet/typings';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import {
	confirmDeletion,
	chatInput,
	DELETED_BY_AUTHOR,
	DELETED_BY_MODERATOR,
	deleteDialog,
	deleteFromMenu,
	expectQuoteOf,
	openChatOf,
	openModeratorsChat,
	replyingBanner,
	sendChatMessage,
	toggleChatPanel,
	trackRoomMemberToken,
	waitForChatStored
} from './helpers/chat.helper';
import {
	attachButton,
	attachFiles,
	chooseFromMenuOfFile,
	contentOf,
	dragAwayFromChat,
	dragOverChat,
	downloadFromCard,
	downloadFromList,
	draftFile,
	draftFiles,
	dropOverlay,
	expectDraftFile,
	fileCard,
	fileList,
	filesLimitNotice,
	listedFile,
	listedNames,
	listFilter,
	MAX_FILES,
	openFileList,
	removeDraftFile,
	requestFile,
	retryDraftFile,
	rowOfFile,
	sendError,
	sendFiles,
	settle,
	shownFileNames,
	deletedCards,
	deleteFilesOfMessage,
	type TestFile
} from './helpers/chat-files.helper';
import {
	createRoom,
	createRoomMember,
	deleteChatFile,
	deleteRooms,
	endMeeting,
	getChatHistory,
	updateRoomConfig,
	updateRoomMemberPermissions,
	waitForNoActiveMeeting
} from './helpers/meet-api.helper';
import {
	expectPreviewDrawn,
	filePreview,
	pdfOf,
	pngOf,
	textFile,
	trackFileRequests,
	videoFile,
	viewer,
	viewerName
} from './helpers/chat-previews.helper';
import { enableCaptions, mockCaptionsBackend } from './helpers/captions.helper';
import { clickJoinMeeting, openMeeting, reopenPrejoin } from './helpers/meeting-navigation.helper';
import { toggleParticipantsPanel } from './helpers/panels.helper';
import {
	cutNetwork,
	disconnectAllBrowserFakeParticipants,
	getParticipantIdByName,
	makeParticipantModerator,
	removeParticipantModerator
} from './helpers/participant-management.helper';

const MODERATOR = MeetRoomMemberRole.MODERATOR;
const SPEAKER = MeetRoomMemberRole.SPEAKER;
const UPLOADS = '**/internal-api/v1/meetings/*/chat/files';
const SENDS = '**/internal-api/v1/meetings/*/chat/files/send';
const FILE_DELETIONS = '**/internal-api/v1/meetings/*/chat/files/messages/*';
const MB = 1024 * 1024;

test.describe('Chat files E2E Tests', () => {
	const createdRoomIds: string[] = [];
	const pages: Page[] = [];

	test.afterEach(async () => {
		await Promise.all(pages.splice(0).map((page) => page.close().catch(() => undefined)));
	});

	test.afterAll(async () => {
		await Promise.all([disconnectAllBrowserFakeParticipants(), deleteRooms(createdRoomIds)]);
	});

	const createChatRoom = async (options: MeetRoomOptions = {}) => {
		const room = await createRoom(options);
		createdRoomIds.push(room.roomId);

		return room;
	};

	/** Opens the meeting of a new member of the room in a browser of its own, without camera or microphone, and its chat. */
	const join = async (
		browser: Browser,
		roomId: string,
		name: string,
		role: MeetRoomMemberRole,
		customPermissions?: Partial<Record<MeetPermissionKey, boolean>>,
		encryption?: { key: string; inUrl?: boolean },
		beforeOpening?: (page: Page) => Promise<void>
	) => {
		const member = await createRoomMember(roomId, { name, baseRole: role, customPermissions });
		const page = await browser.newPage();
		pages.push(page);
		await beforeOpening?.(page);
		const roomMemberToken = trackRoomMemberToken(page);
		const accessUrl = new URL(member.accessUrl);

		if (encryption?.inUrl) accessUrl.searchParams.set('e2ee-key', encryption.key);

		await openMeeting(page, accessUrl.toString(), {
			name,
			videoEnabled: false,
			audioEnabled: false,
			e2eeKey: encryption?.inUrl ? undefined : encryption?.key
		});
		await toggleChatPanel(page);

		return { page, member, roomMemberToken, roomId };
	};

	type Joined = Awaited<ReturnType<typeof join>>;

	/** Limits what the browser of the page uploads per second, or lifts the limit. */
	const limitUploads = async (page: Page, bytesPerSecond = -1) => {
		const cdp = await page.context().newCDPSession(page);

		await cdp.send('Network.emulateNetworkConditions', {
			offline: false,
			latency: 50,
			downloadThroughput: -1,
			uploadThroughput: bytesPerSecond
		});
	};

	const names = (count: number, prefix: string, extension = 'txt'): TestFile[] =>
		Array.from({ length: count }, (_, index) => ({ name: `${prefix}${index + 1}.${extension}`, size: 100 }));

	const uploadedCount = (page: Page) => draftFiles(page).and(page.locator('[data-status="uploaded"]'));

	/** The message of the history of the room whose text is this one, as its server stored it. */
	const storedMessage = async (joined: Joined, text: string): Promise<MeetChatMessage> =>
		(await getChatHistory(joined.roomId, await joined.roomMemberToken())).find((message) => message.text === text)!;

	const openParticipantsPanel = async (page: Page) => {
		if (!(await page.locator('ov-participants-panel').isVisible())) await toggleParticipantsPanel(page);
	};

	test('should show the progress of each file, refuse the ones that do not comply and send the others', async ({
		browser
	}) => {
		const room = await createChatRoom();
		const [alice, bob] = await Promise.all([
			join(browser, room.roomId, 'alice', SPEAKER),
			join(browser, room.roomId, 'bob', SPEAKER)
		]);

		await test.step('Attaching two files, one of them slow', async () => {
			await expect(attachButton(alice.page)).toBeVisible();
			await limitUploads(alice.page, MB / 2);
			await attachFiles(alice.page, [{ name: 'slides.pdf', size: 2 * MB }, { name: 'panel.png' }]);

			await expectDraftFile(alice.page, 'slides.pdf', 'uploading');
			await expect(draftFile(alice.page, 'slides.pdf').locator('.attachment-status')).toContainText('of 2 MB');
			await expect
				.poll(() =>
					draftFile(alice.page, 'slides.pdf').evaluate(
						(row) => row.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow') ?? '100'
					)
				)
				.not.toBe('0');
			await expect(draftFile(alice.page, 'panel.png')).toBeVisible();
			await expect(alice.page.locator('#chat-files-hint')).toContainText('Up to 10 files of 50 MB');
			await expect(alice.page.locator('#chat-files-hint')).not.toContainText('Types:');
		});

		await test.step('Pressing Enter while one of them uploads sends nothing', async () => {
			await chatInput(alice.page).fill('here they are');
			await chatInput(alice.page).press('Enter');

			await expect(alice.page.locator('#send-btn')).toBeDisabled();
			await expect(bob.page.locator('#chat-container .chat-message')).toHaveCount(0);

			await limitUploads(alice.page);
			await expectDraftFile(alice.page, 'slides.pdf', 'uploaded');
			await expect(alice.page.locator('#send-btn')).toBeEnabled();
		});

		await test.step('Removing a file', async () => {
			await removeDraftFile(alice.page, 'panel.png');

			await expect(draftFiles(alice.page)).toHaveCount(1);
		});

		await test.step('Dragging files over the chat, dropping a too large one, a program and an empty one', async () => {
			await dragOverChat(alice.page);
			await expect(dropOverlay(alice.page)).toContainText('Drop to share with everyone');

			await dragAwayFromChat(alice.page);
			await expect(dropOverlay(alice.page)).toHaveCount(0);

			await dragOverChat(alice.page);
			await attachFiles(
				alice.page,
				[{ name: 'demo.mov', size: 51 * MB }, { name: 'installer.exe' }, { name: 'empty.txt', size: 0 }],
				'drop'
			);

			await expect(dropOverlay(alice.page)).toHaveCount(0);
			await expectDraftFile(alice.page, 'demo.mov', 'refused', '51 MB. The limit is 50 MB');
			await expectDraftFile(alice.page, 'installer.exe', 'refused', 'This type of file is not allowed');
			await expectDraftFile(alice.page, 'empty.txt', 'refused', 'This file is empty');
		});

		await test.step('Pasting a file', async () => {
			await attachFiles(alice.page, [{ name: 'notes.md' }], 'paste');

			await expectDraftFile(alice.page, 'notes.md', 'uploaded');
			await expect(chatInput(alice.page)).toHaveValue('here they are');
		});

		await test.step('Sending delivers the message with the accepted files alone, in order', async () => {
			await alice.page.locator('#send-btn').click();

			await expect(bob.page.locator('#chat-container .chat-message p')).toHaveText(['here they are']);
			await expect(shownFileNames(bob.page)).toHaveText(['slides.pdf', 'notes.md']);
			await expect(draftFiles(alice.page)).toHaveCount(0);
		});

		await test.step('Attaching an eleventh file', async () => {
			await attachFiles(alice.page, names(MAX_FILES, 'ten'));
			await expect(uploadedCount(alice.page)).toHaveCount(MAX_FILES);

			await attachFiles(alice.page, [{ name: 'eleven.txt' }]);

			await expect(filesLimitNotice(alice.page)).toHaveText('Up to 10 files per message');
			await expect(draftFile(alice.page, 'eleven.txt')).toHaveCount(0);
			await expect(draftFiles(alice.page)).toHaveCount(MAX_FILES);
		});
	});

	test('should keep what is attached when an upload is interrupted or a message does not reach the server, and say why a program renamed to .pdf is refused', async ({
		browser
	}) => {
		const room = await createChatRoom();
		const [alice, bob] = await Promise.all([
			join(browser, room.roomId, 'alice', SPEAKER),
			join(browser, room.roomId, 'bob', SPEAKER)
		]);

		await test.step('Upload interrupted', async () => {
			await alice.page.route(UPLOADS, (route) =>
				route.request().method() === 'POST' ? route.abort('connectionreset') : route.fallback()
			);
			await attachFiles(alice.page, [{ name: 'slides.pdf' }]);

			await expectDraftFile(alice.page, 'slides.pdf', 'failed', "Couldn't upload");
			await expect(draftFile(alice.page, 'slides.pdf').locator('.attachment-remove')).toBeVisible();

			await chatInput(alice.page).fill('not yet');
			await chatInput(alice.page).press('Enter');

			await expect(alice.page.locator('#send-btn')).toBeDisabled();
			await expect(bob.page.locator('#chat-container .chat-message')).toHaveCount(0);

			await chatInput(alice.page).clear();
			await alice.page.unroute(UPLOADS);
			await retryDraftFile(alice.page, 'slides.pdf');

			await expectDraftFile(alice.page, 'slides.pdf', 'uploaded');
		});

		await test.step('Server out of reach when sending', async () => {
			await alice.page.route(SENDS, (route) => route.abort('connectionreset'));
			await chatInput(alice.page).fill('here it is');
			await chatInput(alice.page).press('Enter');

			await expect(sendError(alice.page)).toHaveText("Couldn't send. Try again");
			await expect(chatInput(alice.page)).toHaveValue('here it is');
			await expectDraftFile(alice.page, 'slides.pdf', 'uploaded');
			await expect(bob.page.locator('#chat-container .chat-message')).toHaveCount(0);

			await alice.page.unroute(SENDS);
			await chatInput(alice.page).press('Enter');

			await expect(bob.page.locator('#chat-container .chat-message p')).toHaveText(['here it is']);
			await expect(fileCard(bob.page, 'slides.pdf')).toBeVisible();
			await expect(sendError(alice.page)).toHaveCount(0);
			await expect(draftFiles(alice.page)).toHaveCount(0);
		});

		await test.step('While the message goes to the server nothing of the draft can change, and one message arrives', async () => {
			let release!: () => void;
			const held = new Promise<void>((resolve) => (release = resolve));

			await alice.page.route(SENDS, async (route) => {
				await held;
				await route.fallback();
			});
			await attachFiles(alice.page, [{ name: 'a.pdf' }, { name: 'b.png' }]);
			await expect(uploadedCount(alice.page)).toHaveCount(2);
			await chatInput(alice.page).fill('one message');
			await chatInput(alice.page).press('Enter');

			await expect(chatInput(alice.page)).toBeDisabled();
			await expect(attachButton(alice.page)).toBeDisabled();
			await expect(alice.page.locator('#send-btn')).toBeDisabled();
			await expect(draftFile(alice.page, 'a.pdf').locator('.attachment-remove')).toBeDisabled();

			await toggleChatPanel(alice.page);
			await toggleChatPanel(alice.page);

			await expect(chatInput(alice.page)).toBeDisabled();
			await expect(alice.page.locator('#send-btn')).toBeDisabled();
			await expect(draftFiles(alice.page)).toHaveCount(2);

			release();

			await expect(bob.page.locator('#chat-container .chat-message p')).toHaveText(['here it is', 'one message']);
			await expect(shownFileNames(bob.page)).toHaveText(['slides.pdf', 'a.pdf', 'b.png']);
			await expect(draftFiles(alice.page)).toHaveCount(0);
			await expect(chatInput(alice.page)).toBeEnabled();
			await expect(chatInput(alice.page)).toBeFocused();
			await expect(chatInput(alice.page)).toHaveValue('');

			await alice.page.unroute(SENDS);
		});

		await test.step('A program of 20 MB renamed to report.pdf, over a slow connection', async () => {
			await limitUploads(alice.page, MB / 2);
			await attachFiles(alice.page, [{ name: 'report.pdf', size: 20 * MB, startsAs: 'exe' }]);

			await expectDraftFile(
				alice.page,
				'report.pdf',
				'refused',
				'The content of this file does not match its type'
			);
			await expect(draftFile(alice.page, 'report.pdf').locator('.attachment-retry')).toHaveCount(0);
		});
	});

	test('should deliver, quote, edit, download and delete the messages with files, and show them to who joins later', async ({
		browser
	}) => {
		const room = await createChatRoom();
		const [alice, bob, ana] = await Promise.all([
			join(browser, room.roomId, 'alice', SPEAKER),
			join(browser, room.roomId, 'bob', SPEAKER),
			join(browser, room.roomId, 'ana', MODERATOR)
		]);
		const slides = { name: 'slides.pdf' };

		await test.step('Message with text and files', async () => {
			await attachFiles(alice.page, [slides, { name: 'panel.png' }, { name: 'contract.docx', size: 312 * 1024 }]);
			await expect(uploadedCount(alice.page)).toHaveCount(3);
			await chatInput(alice.page).fill('here they are');
			await alice.page.locator('#send-btn').click();

			for (const reader of [bob, ana]) {
				await expect(reader.page.locator('#chat-container .chat-message p')).toHaveText(['here they are']);
				await expect(shownFileNames(reader.page)).toHaveText(['slides.pdf', 'panel.png', 'contract.docx']);
			}

			await expect(fileCard(bob.page, 'contract.docx').locator('.file-details')).toHaveText('Word · 312 KB');
		});

		await test.step('Downloading a file', async () => {
			const { filename, content } = await downloadFromCard(bob.page, 'slides.pdf');

			expect(filename).toBe('slides.pdf');
			expect(content.equals(contentOf(slides))).toBe(true);
		});

		await test.step('Message of only files, and a reply to it', async () => {
			await attachFiles(alice.page, [{ name: 'a.pdf' }, { name: 'b.png' }, { name: 'c.md' }]);
			await expect(uploadedCount(alice.page)).toHaveCount(3);
			await alice.page.locator('#send-btn').click();

			await expect(shownFileNames(bob.page)).toHaveCount(6);
			await expect(rowOfFile(bob.page, 'a.pdf').locator('.chat-message')).toHaveCount(0);

			await chooseFromMenuOfFile(bob.page, 'a.pdf', 'reply-action');
			await expect(replyingBanner(bob.page)).toContainText('a.pdf and 2 more');
			await chatInput(bob.page).fill('got them');
			await chatInput(bob.page).press('Enter');

			await expectQuoteOf(bob.page, 'got them', 'alice', 'a.pdf and 2 more');
			await expectQuoteOf(alice.page, 'got them', 'alice', 'a.pdf and 2 more');
		});

		await test.step('Giving text to a message of only files', async () => {
			await chooseFromMenuOfFile(alice.page, 'a.pdf', 'edit-action');
			await expect(chatInput(alice.page)).toHaveValue('');
			await chatInput(alice.page).fill('final version');
			await chatInput(alice.page).press('Enter');

			for (const reader of [alice, bob, ana]) {
				await expect(rowOfFile(reader.page, 'a.pdf').locator('.chat-message p')).toHaveText('final version');
				await expect(rowOfFile(reader.page, 'a.pdf').locator('.edited-mark')).toHaveText('edited');
				await expect(rowOfFile(reader.page, 'a.pdf').locator('ov-chat-file-card')).toHaveCount(3);
			}
		});

		const carol = await test.step('Joining later', async () => {
			await waitForChatStored(room.roomId, alice.roomMemberToken, ['here they are', 'final version', 'got them']);
			const late = await join(browser, room.roomId, 'carol', SPEAKER);

			await expect(shownFileNames(late.page)).toHaveCount(6);

			const { filename, content } = await downloadFromCard(late.page, 'panel.png');

			expect(filename).toBe('panel.png');
			expect(content.equals(contentOf({ name: 'panel.png' }))).toBe(true);

			return late;
		});

		await test.step('Deleting a message deletes its files', async () => {
			const { files } = await storedMessage(alice, 'here they are');
			const deleted = files!.map(({ fileId }) => fileId);

			expect((await requestFile(room.roomId, deleted[0], await bob.roomMemberToken())).status).toBe(200);

			await deleteFromMenu(alice.page, 'here they are');
			await confirmDeletion(alice.page);

			for (const reader of [alice, bob, ana, carol]) {
				await expect(reader.page.locator('.deleted-message span')).toHaveText([DELETED_BY_AUTHOR]);
				await expect(fileCard(reader.page, 'slides.pdf')).toHaveCount(0);
			}

			for (const fileId of deleted) {
				expect((await requestFile(room.roomId, fileId, await bob.roomMemberToken())).status).toBe(404);
			}
		});

		await expect(deleteDialog(alice.page)).toHaveCount(0);
	});

	test('should keep a draft per chat, count the files of both against ten and drop the moderators ones when the moderator is demoted', async ({
		browser
	}) => {
		const room = await createChatRoom();
		const [ana, marcos] = await Promise.all([
			join(browser, room.roomId, 'ana', MODERATOR),
			join(browser, room.roomId, 'marcos', SPEAKER)
		]);

		await openParticipantsPanel(ana.page);
		await makeParticipantModerator(ana.page, await getParticipantIdByName(ana.page, 'marcos'));

		await test.step('Six files in the chat with everyone', async () => {
			await attachFiles(marcos.page, names(6, 'all'));

			await expect(uploadedCount(marcos.page)).toHaveCount(6);
		});

		await test.step('Dragging a file over the moderators chat', async () => {
			await openModeratorsChat(marcos.page);
			await dragOverChat(marcos.page);

			await expect(dropOverlay(marcos.page)).toContainText('Drop to share with the moderators');

			await attachFiles(marcos.page, names(1, 'mod'), 'drop');

			await expect(draftFiles(marcos.page)).toHaveCount(1);
			await expectDraftFile(marcos.page, 'mod1.txt', 'uploaded');
		});

		await test.step('Five files in the moderators chat, the fifth over the ten', async () => {
			await attachFiles(marcos.page, names(4, 'more'));

			await expectDraftFile(marcos.page, 'more1.txt', 'uploaded');
			await expectDraftFile(marcos.page, 'more3.txt', 'uploaded');
			await expectDraftFile(marcos.page, 'more4.txt', 'failed', "Couldn't upload");
			await expect(draftFile(marcos.page, 'more4.txt').locator('.attachment-retry')).toBeVisible();
			await expect(draftFile(marcos.page, 'more4.txt').locator('.attachment-remove')).toBeVisible();
			await expect(marcos.page.locator('#send-btn')).toBeDisabled();
		});

		await test.step('The chat with everyone keeps its own six', async () => {
			await openChatOf(marcos.page, 'all');

			await expect(draftFiles(marcos.page)).toHaveCount(6);
			await expect(draftFile(marcos.page, 'mod1.txt')).toHaveCount(0);

			await openModeratorsChat(marcos.page);
		});

		await test.step('Demoted with files attached in the moderators chat', async () => {
			await removeParticipantModerator(ana.page, await getParticipantIdByName(ana.page, 'marcos'));

			await expect(marcos.page.locator('#chat-list')).toHaveCount(0);
			await expect(attachButton(marcos.page)).toBeVisible();
			await expect(draftFiles(marcos.page)).toHaveCount(6);

			await attachFiles(marcos.page, [{ name: 'after.txt' }]);

			await expectDraftFile(marcos.page, 'after.txt', 'uploaded');
		});
	});

	test('should offer no files to who cannot share, drop the draft of who stops being able to and start afresh after a reload', async ({
		browser
	}) => {
		const room = await createChatRoom();
		const [eve, dora] = await Promise.all([
			join(browser, room.roomId, 'eve', SPEAKER),
			join(browser, room.roomId, 'dora', SPEAKER, { fileShare: false })
		]);

		await test.step('A participant without fileShare', async () => {
			await attachFiles(eve.page, [{ name: 'plan.pdf' }]);
			await expectDraftFile(eve.page, 'plan.pdf', 'uploaded');
			await chatInput(eve.page).fill('the plan');
			await eve.page.locator('#send-btn').click();
			await expect(fileCard(dora.page, 'plan.pdf')).toBeVisible();

			await expect(attachButton(dora.page)).toHaveCount(0);

			await attachFiles(dora.page, [{ name: 'mine.pdf' }], 'drop');
			await attachFiles(dora.page, [{ name: 'mine.pdf' }], 'paste');
			await settle(dora.page);

			await expect(draftFiles(dora.page)).toHaveCount(0);

			const { content } = await downloadFromCard(dora.page, 'plan.pdf');

			expect(content.equals(contentOf({ name: 'plan.pdf' }))).toBe(true);
		});

		await test.step('fileShare revoked during the meeting', async () => {
			await attachFiles(eve.page, [{ name: 'slides.pdf' }]);
			await expectDraftFile(eve.page, 'slides.pdf', 'uploaded');
			await chatInput(eve.page).fill('still here');

			await updateRoomMemberPermissions(room.roomId, eve.member.memberId, {
				customPermissions: { fileShare: false }
			});

			await expect(attachButton(eve.page)).toHaveCount(0);
			await expect(draftFiles(eve.page)).toHaveCount(0);
			await expect(chatInput(eve.page)).toHaveValue('still here');
		});

		await test.step('Ten files attached, then the page reloaded', async () => {
			const frank = await join(browser, room.roomId, 'frank', SPEAKER);

			await attachFiles(frank.page, names(MAX_FILES, 'before'));
			await expect(uploadedCount(frank.page)).toHaveCount(MAX_FILES);

			await reopenPrejoin(frank.page, frank.member.accessUrl);
			await clickJoinMeeting(frank.page);
			await toggleChatPanel(frank.page);

			await expect(draftFiles(frank.page)).toHaveCount(0);

			await attachFiles(frank.page, [{ name: 'after.txt' }]);

			await expectDraftFile(frank.page, 'after.txt', 'uploaded');
		});
	});

	test('should offer no files in a room that does not share them', async ({ browser }) => {
		const room = await createChatRoom({ config: { file: { enabled: false } } });
		const ana = await join(browser, room.roomId, 'ana', MODERATOR);

		await expect(ana.page.locator('#chat-input')).toBeVisible();
		await expect(attachButton(ana.page)).toHaveCount(0);

		await attachFiles(ana.page, [{ name: 'plan.pdf' }], 'drop');
		await settle(ana.page);

		await expect(draftFiles(ana.page)).toHaveCount(0);
	});

	test('should delete the files of a room that does not save its chat with their message, and say when one is gone', async ({
		browser
	}) => {
		const room = await createChatRoom({ config: { chat: { enabled: true, persist: false } } });
		const [alice, bob, ana] = await Promise.all([
			join(browser, room.roomId, 'alice', SPEAKER),
			join(browser, room.roomId, 'bob', SPEAKER),
			join(browser, room.roomId, 'ana', MODERATOR)
		]);

		/** Sends a message with one file and gives the id of the message and the one of its file. */
		const sendFile = async (sender: Joined, name: string, text: string) => {
			await attachFiles(sender.page, [{ name }]);
			await expectDraftFile(sender.page, name, 'uploaded');
			await chatInput(sender.page).fill(text);

			const [request, response] = await Promise.all([
				sender.page.waitForRequest((candidate) => candidate.url().endsWith('/files/send')),
				sender.page.waitForResponse((candidate) => candidate.url().endsWith('/files/send')),
				sender.page.locator('#send-btn').click()
			]);

			return {
				messageId: (request.postDataJSON() as { messageId: string }).messageId,
				fileId: ((await response.json()) as { files: { fileId: string }[] }).files[0].fileId
			};
		};

		await test.step('The panel says the files are removed when the meeting ends', async () => {
			await expect(bob.page.locator('#chat-container .storage-notice')).toContainText(
				'Messages and files are removed when the meeting ends'
			);
		});

		await test.step('A file that is no longer there', async () => {
			const { messageId } = await sendFile(alice, 'plan.pdf', 'the plan');
			await expect(fileCard(bob.page, 'plan.pdf')).toBeVisible();

			expect((await deleteFilesOfMessage(room.roomId, messageId, await alice.roomMemberToken())).status).toBe(
				204
			);

			await fileCard(bob.page, 'plan.pdf').locator('.file-download').click();

			await expect(fileCard(bob.page, 'plan.pdf')).toContainText('This file is no longer available');
		});

		await test.step('Deleted by a moderator', async () => {
			const { fileId } = await sendFile(bob, 'spam.pdf', 'spam');
			await expect(fileCard(ana.page, 'spam.pdf')).toBeVisible();

			expect((await requestFile(room.roomId, fileId, await ana.roomMemberToken())).status).toBe(200);

			await deleteFromMenu(ana.page, 'spam');
			await confirmDeletion(ana.page);

			await expect(bob.page.locator('.deleted-message span')).toHaveText([DELETED_BY_MODERATOR]);
			await expect(fileCard(bob.page, 'spam.pdf')).toHaveCount(0);
			expect((await requestFile(room.roomId, fileId, await ana.roomMemberToken())).status).toBe(404);
		});

		await test.step('Deleted while the server cannot be reached', async () => {
			await sendFile(alice, 'later.pdf', 'later');
			await expect(fileCard(bob.page, 'later.pdf')).toBeVisible();

			await alice.page.route(FILE_DELETIONS, (route) => route.abort('connectionreset'));
			await deleteFromMenu(alice.page, 'later');
			await confirmDeletion(alice.page);

			for (const reader of [alice, bob, ana]) {
				await expect(fileCard(reader.page, 'later.pdf')).toHaveCount(0);
				await expect(reader.page.locator('.deleted-message span')).toHaveText([
					DELETED_BY_MODERATOR,
					DELETED_BY_AUTHOR
				]);
			}
		});
	});

	/** Attaches the files, sends them in a message and gives the id of the message and the ones of its files. */
	test('should show the preview of images and PDF and open the files of a message in a viewer of the one who opens it', async ({
		browser
	}) => {
		test.setTimeout(180_000);

		const room = await createChatRoom();
		const [alice, bob] = await Promise.all([
			join(browser, room.roomId, 'alice', SPEAKER),
			join(browser, room.roomId, 'bob', SPEAKER)
		]);
		const reached: string[] = [];
		const boxOf = async (locator: Locator) => (await locator.boundingBox())!;
		const remoteTile = (page: Page) => page.locator('.remote-participant').first();
		let columnWidth = 0;
		const notes = [
			'# Release notes',
			'<script>window.__pwned = 1</script>',
			'<img src="x" onerror="window.__pwned = 1">',
			'![logo](https://example.com/logo.png)',
			'<div style="background:url(https://example.com/t.png)">styled text</div>',
			'<style>body { display: none }</style>',
			'[OpenVidu](https://openvidu.io) and [bad link](javascript:window.__pwned=1)'
		].join('\n\n');

		await bob.page.context().route('**/*', (route) => {
			const { hostname } = new URL(route.request().url());

			if (hostname === 'example.com' || hostname === 'openvidu.io') {
				reached.push(hostname);

				return route.fulfill({ body: '<html><body>stub</body></html>', contentType: 'text/html' });
			}

			return route.fallback();
		});

		await test.step('Everyone sees the preview of an image and of a PDF, and the card of a Markdown file', async () => {
			await sendFiles(
				alice.page,
				[pdfOf('slides.pdf', 3), { name: 'panel.png', head: pngOf(), size: 0 }, textFile('notes.md', notes)],
				'the files'
			);

			for (const reader of [alice, bob]) {
				await expectPreviewDrawn(reader.page, 'panel.png');
				await expectPreviewDrawn(reader.page, 'slides.pdf');
				await expect(filePreview(reader.page, 'slides.pdf').locator('.preview-footer')).toHaveText(
					/^PDF\s*slides\.pdf\s*\d+(\.\d)? (B|KB)$/
				);
				await expect(filePreview(reader.page, 'panel.png').locator('.preview-footer')).toHaveCount(0);
				await expect(fileCard(reader.page, 'notes.md').locator('.file-open')).toBeVisible();
			}

			const width = await filePreview(bob.page, 'panel.png')
				.locator('img')
				.evaluate((image: HTMLImageElement) => image.naturalWidth);

			expect(width).toBe(480);
		});

		await test.step('Opening the image shows it over the meeting, for bob alone, who goes on in the meeting', async () => {
			await filePreview(bob.page, 'panel.png').click();

			await expect(viewer(bob.page)).toBeVisible();
			await expect(viewerName(bob.page)).toHaveText('panel.png');
			await expect(bob.page.locator('ov-file-viewer .viewer-position')).toHaveText('2 of 3');
			await expect(viewer(alice.page)).toHaveCount(0);

			await chatInput(bob.page).fill('looking at it');
			await chatInput(bob.page).press('Enter');
			await expect(alice.page.locator('#chat-container .chat-message p')).toHaveText([
				'the files',
				'looking at it'
			]);
			await expect(bob.page.locator('.local_participant').first()).toBeVisible();
		});

		await test.step('The videos of the meeting stay in a column on its left, which the viewer does not cover', async () => {
			const viewerBox = () => boxOf(bob.page.locator('ov-file-viewer .viewer'));

			const leftOfViewer = async (tile: Locator) => {
				const { x, width } = await boxOf(tile);

				return x + width <= (await viewerBox()).x + 1;
			};

			const ownTile = bob.page.locator('.local_participant').first();

			await expect.poll(() => leftOfViewer(remoteTile(bob.page))).toBe(true);
			await expect.poll(() => leftOfViewer(ownTile)).toBe(true);
			await expect(ownTile).not.toHaveClass(/OV_floating/);
			await expect(ownTile.locator('#float-btn')).toHaveCount(0);

			const remote = await boxOf(remoteTile(bob.page));

			expect(remote.width).toBeGreaterThan(100);
			expect((await viewerBox()).width).toBeGreaterThanOrEqual(480);
			columnWidth = (await viewerBox()).x - remote.x;
		});

		await test.step('Zooming grows the image', async () => {
			const dismiss = bob.page.getByRole('button', { name: 'Dismiss' });

			if (await dismiss.isVisible()) await dismiss.click();

			await bob.page.locator('ov-image-viewer [aria-label="Zoom in"]').click();

			await expect(bob.page.locator('ov-image-viewer img')).toHaveCSS('transform', /matrix\(1\.25/);
		});

		await test.step('The right arrow shows the Markdown without running or asking for anything', async () => {
			await bob.page.locator('ov-file-viewer .viewer').focus();
			await bob.page.keyboard.press('ArrowRight');

			await expect(viewerName(bob.page)).toHaveText('notes.md');
			await expect(bob.page.locator('ov-file-viewer .viewer-position')).toHaveText('3 of 3');
			await expect(bob.page.locator('ov-markdown-viewer h1')).toHaveText('Release notes');
			await expect(bob.page.locator('ov-markdown-viewer')).toContainText('logo');
			await expect(bob.page.locator('ov-markdown-viewer')).toContainText('styled text');
			await expect(bob.page.locator('ov-markdown-viewer').locator('script, style, img')).toHaveCount(0);
			await expect(bob.page.locator('ov-markdown-viewer a[href^="javascript"]')).toHaveCount(0);
			await expect(bob.page.locator('ov-markdown-viewer')).toContainText('bad link');
			await expect(bob.page.locator('#chat-container')).toBeVisible();

			expect(await bob.page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
			expect(reached).toEqual([]);
		});

		await test.step('A link opens in another tab and the meeting stays where it is', async () => {
			const popup = bob.page.context().waitForEvent('page');

			await bob.page.locator('ov-markdown-viewer a', { hasText: 'OpenVidu' }).click();

			expect((await popup).url()).toBe('https://openvidu.io/');
			await expect(viewerName(bob.page)).toHaveText('notes.md');

			await (await popup).close();
		});

		await test.step('Turning pages of the PDF changes nobody else', async () => {
			await bob.page.locator('ov-file-viewer .viewer').focus();
			await bob.page.keyboard.press('ArrowLeft');
			await bob.page.keyboard.press('ArrowLeft');

			await expect(viewerName(bob.page)).toHaveText('slides.pdf');
			await expect(bob.page.locator('ov-pdf-viewer .page-position')).toHaveText('Page 1 of 3');

			await bob.page.locator('ov-pdf-viewer [aria-label="Next page"]').click();
			await bob.page.locator('ov-pdf-viewer [aria-label="Next page"]').click();

			await expect(bob.page.locator('ov-pdf-viewer .page-position')).toHaveText('Page 3 of 3');
			await expect(bob.page.locator('ov-pdf-viewer canvas')).toBeVisible();
			await expect(viewer(alice.page)).toHaveCount(0);
		});

		await test.step('Escape closes it', async () => {
			await bob.page.locator('ov-file-viewer .viewer').focus();
			await bob.page.keyboard.press('Escape');

			await expect(viewer(bob.page)).toHaveCount(0);
		});

		await test.step('The videos take the whole area again and the own video floats where it was', async () => {
			await expect.poll(async () => (await boxOf(remoteTile(bob.page))).width).toBeGreaterThan(columnWidth * 2);
			await expect(bob.page.locator('.local_participant').first()).toHaveClass(/OV_floating/);
		});

		await test.step('A message that is deleted takes the viewer with it', async () => {
			await filePreview(bob.page, 'slides.pdf').click();
			await expect(viewer(bob.page)).toBeVisible();

			await deleteFromMenu(alice.page, 'the files');
			await confirmDeletion(alice.page);

			await expect(viewer(bob.page)).toHaveCount(0);
		});
	});

	test('should list the files shared in the chat, filter them, open and download them from the list and keep it up to date', async ({
		browser
	}) => {
		test.setTimeout(240_000);

		const room = await createChatRoom();
		const [alice, bob, ana] = await Promise.all([
			join(browser, room.roomId, 'alice', SPEAKER),
			join(browser, room.roomId, 'bob', SPEAKER),
			join(browser, room.roomId, 'ana', MODERATOR)
		]);
		const contract: TestFile = { name: 'contrato.docx', size: 312 * 1024 };
		const texts = Array.from({ length: 24 }, (_, index) => `message-${index + 1}`);
		const roadmap = ['hoja-de-ruta.pdf', 'entrevistas.zip', 'contrato.docx', 'notas.md', 'boceto.png', 'demo.webm'];

		await test.step('Alice shares six files and the chat moves on by 24 messages', async () => {
			await sendFiles(
				alice.page,
				[
					pdfOf('hoja-de-ruta.pdf', 3),
					{ name: 'entrevistas.zip', startsAs: 'docx' },
					contract,
					textFile('notas.md', '# Notes'),
					{ name: 'boceto.png', head: pngOf(300, 200), size: 0 },
					videoFile('demo.webm')
				],
				'the roadmap'
			);

			for (const text of texts.slice(0, 12)) await sendChatMessage(bob.page, text);

			for (const text of texts.slice(12)) await sendChatMessage(ana.page, text);

			await waitForChatStored(room.roomId, alice.roomMemberToken, ['the roadmap', ...texts]);
		});

		const carol = await join(browser, room.roomId, 'carol', SPEAKER);

		await test.step('Carol opens the list and finds the files of a message her chat has not loaded', async () => {
			await expect(carol.page.locator('#chat-container .chat-message p')).toHaveCount(20);
			await expect(fileCard(carol.page, 'hoja-de-ruta.pdf')).toHaveCount(0);

			await openFileList(carol.page);

			await expect(carol.page.locator('#chat-container .panel-title')).toHaveText('Shared files');
			await expect(listedNames(carol.page)).toHaveText(roadmap);
			await expect(listedFile(carol.page, 'contrato.docx').locator('.file-chip')).toHaveText('DOCX');
			await expect(listedFile(carol.page, 'contrato.docx').locator('.file-details')).toHaveText(
				/^alice · \d{2}:\d{2} · 312 KB$/
			);
			await expect(fileList(carol.page).locator('.files-foot')).toContainText('Kept while their message is kept');
		});

		await test.step('The filters show each type, and a file of no type only under All', async () => {
			await listFilter(carol.page, 'Documents').click();
			await expect(listedNames(carol.page)).toHaveText(['hoja-de-ruta.pdf', 'contrato.docx', 'notas.md']);

			await listFilter(carol.page, 'Images').click();
			await expect(listedNames(carol.page)).toHaveText(['boceto.png']);

			await listFilter(carol.page, 'Multimedia').click();
			await expect(listedNames(carol.page)).toHaveText(['demo.webm']);

			await listFilter(carol.page, 'All').click();
			await expect(listedNames(carol.page)).toHaveText(roadmap);
		});

		await test.step('A PDF opens in the viewer alone and closing it shows the list again', async () => {
			await listedFile(carol.page, 'hoja-de-ruta.pdf').locator('.file-main').click();

			await expect(viewerName(carol.page)).toHaveText('hoja-de-ruta.pdf');
			await expect
				.poll(async () => {
					const tile = (await carol.page.locator('.remote-participant').first().boundingBox())!;

					return tile.x + tile.width <= (await viewer(carol.page).boundingBox())!.x + 1;
				})
				.toBe(true);
			await expect(carol.page.locator('ov-file-viewer .viewer-position')).toHaveCount(0);
			await expect(carol.page.locator('ov-file-viewer [aria-label="Next file"]')).toHaveCount(0);
			await expect(viewer(alice.page)).toHaveCount(0);

			await carol.page.locator('ov-file-viewer .viewer').focus();
			await carol.page.keyboard.press('Escape');

			await expect(viewer(carol.page)).toHaveCount(0);
			await expect(listedNames(carol.page)).toHaveText(roadmap);
		});

		await test.step('A document the viewer cannot show opens nothing, and its button downloads it', async () => {
			await expect(listedFile(carol.page, 'contrato.docx').locator('.file-main')).toBeDisabled();

			const { filename, content } = await downloadFromList(carol.page, 'contrato.docx');

			expect(filename).toBe('contrato.docx');
			expect(content.equals(contentOf(contract))).toBe(true);
			await expect(viewer(carol.page)).toHaveCount(0);
		});

		await test.step('A file sent while the list is open appears at its top', async () => {
			await sendFiles(bob.page, [{ name: 'panel.png', head: pngOf(300, 200), size: 0 }], 'a new file');

			await expect(listedNames(carol.page)).toHaveText(['panel.png', ...roadmap]);
		});

		await test.step('The message not loaded is deleted while its file is open: the viewer closes and its files leave', async () => {
			await listedFile(carol.page, 'hoja-de-ruta.pdf').locator('.file-main').click();
			await expect(viewerName(carol.page)).toHaveText('hoja-de-ruta.pdf');

			await deleteFromMenu(alice.page, 'the roadmap');
			await confirmDeletion(alice.page);

			await expect(viewer(carol.page)).toHaveCount(0);
			await expect(listedNames(carol.page)).toHaveText(['panel.png']);
		});

		await test.step('The moderators chat has its own list, and the chat with everyone does not hold it', async () => {
			await openModeratorsChat(ana.page);
			await sendFiles(ana.page, [textFile('secreto.md', '# Secret')], 'for the moderators');
			await openFileList(ana.page);

			await expect(listedNames(ana.page)).toHaveText(['secreto.md']);
			await expect(ana.page.locator('#chat-container .chat-subtitle')).toHaveText('Moderators only');

			await ana.page.locator('#chat-container .panel-back-button').click();
			await openChatOf(ana.page, 'all');
			await openFileList(ana.page);

			await expect(listedNames(ana.page)).toHaveText(['panel.png']);
		});

		await test.step('A message deleted while the list is open takes its file out', async () => {
			await deleteFromMenu(bob.page, 'a new file');
			await confirmDeletion(bob.page);

			await expect(listedNames(carol.page)).toHaveCount(0);
			await expect(fileList(carol.page).locator('.empty-title')).toHaveText('No files have been shared');
		});
	});

	test('should show a file the integrator deletes as deleted to everyone, take it out of the list and the viewer, and show it so to who joins or comes back later', async ({
		browser
	}) => {
		test.setTimeout(180_000);

		const room = await createChatRoom();
		const [alice, bob, carol, ana] = await Promise.all([
			join(browser, room.roomId, 'alice', SPEAKER),
			join(browser, room.roomId, 'bob', SPEAKER),
			join(browser, room.roomId, 'carol', SPEAKER),
			join(browser, room.roomId, 'ana', MODERATOR)
		]);
		const [plan] = await sendFiles(
			alice.page,
			[pdfOf('plan.pdf', 2), textFile('notes.md', '# Notes')],
			'for today'
		);
		await waitForChatStored(room.roomId, alice.roomMemberToken, ['for today']);
		await expect(shownFileNames(carol.page)).toHaveText(['notes.md']);
		await filePreview(bob.page, 'plan.pdf').click();
		await expect(viewerName(bob.page)).toHaveText('plan.pdf');
		await openFileList(ana.page);
		await expect(listedNames(ana.page)).toHaveText(['plan.pdf', 'notes.md']);
		const outage = await cutNetwork(carol.page);
		await outage.clientResuming;

		await test.step('The viewer closes, the message says so and the list loses it', async () => {
			await deleteChatFile(room.roomId, plan.fileId);

			await expect(viewer(bob.page)).toHaveCount(0);
			await expect(deletedCards(bob.page)).toHaveText(['File deleted']);
			await expect(shownFileNames(bob.page)).toHaveText(['notes.md']);
			await expect(bob.page.locator('#chat-container .chat-message p')).toHaveText(['for today']);
			await expect(bob.page.locator('#chat-container .edited-mark')).toHaveCount(0);
			await expect(listedNames(ana.page)).toHaveText(['notes.md']);
		});

		await test.step('Who reconnects finds it deleted', async () => {
			expect(await outage.restore()).toBe('reconnect');

			await expect(deletedCards(carol.page)).toHaveText(['File deleted']);
		});

		await test.step('Who joins later finds it deleted and does not find it in the list', async () => {
			const dave = await join(browser, room.roomId, 'dave', SPEAKER);

			await expect(deletedCards(dave.page)).toHaveText(['File deleted']);
			await openFileList(dave.page);
			await expect(listedNames(dave.page)).toHaveText(['notes.md']);
		});

		await test.step('A file of the moderators chat deleted', async () => {
			await ana.page.locator('#chat-container .panel-back-button').click();
			await openModeratorsChat(ana.page);
			const [secret] = await sendFiles(ana.page, [textFile('secreto.md', '# Secret')], 'for the moderators');
			await waitForChatStored(room.roomId, ana.roomMemberToken, ['for the moderators'], 'moderators');

			await deleteChatFile(room.roomId, secret.fileId);

			await expect(deletedCards(ana.page)).toHaveText(['File deleted']);
		});
	});

	test('should take the whole screen of a phone and go back to the chat with its arrow', async ({ browser }) => {
		const room = await createChatRoom();
		const PHONE = { width: 390, height: 844 };
		const [alice, bob] = await Promise.all([
			join(browser, room.roomId, 'alice', SPEAKER),
			join(browser, room.roomId, 'bob', SPEAKER)
		]);

		await sendFiles(alice.page, [pdfOf('plan.pdf', 3)], 'the plan');
		await bob.page.setViewportSize(PHONE);
		await filePreview(bob.page, 'plan.pdf').click();

		await expect(viewer(bob.page)).toBeVisible();
		await expect(bob.page.locator('ov-pdf-viewer canvas')).toBeVisible();
		await expect.poll(() => viewer(bob.page).boundingBox()).toEqual({ x: 0, y: 0, ...PHONE });

		await viewer(bob.page).locator('.back').click();

		await expect(viewer(bob.page)).toHaveCount(0);
		await expect(bob.page.locator('#chat-container')).toBeVisible();
	});

	test('should show the captions band under the viewer and the column, and cover the videos where the area is too narrow', async ({
		browser
	}) => {
		test.setTimeout(120_000);

		const room = await createChatRoom({ config: { captions: { enabled: true } } });
		const [alice, bob] = await Promise.all([
			join(browser, room.roomId, 'alice', SPEAKER),
			join(browser, room.roomId, 'bob', SPEAKER, undefined, undefined, mockCaptionsBackend)
		]);
		const boxOf = async (locator: Locator) => (await locator.boundingBox())!;
		const remoteTile = bob.page.locator('.remote-participant').first();

		await sendFiles(alice.page, [pdfOf('plan.pdf', 3)], 'the plan');
		await enableCaptions(bob.page);

		await test.step('The band runs under the column and the viewer, which do not cover it', async () => {
			await filePreview(bob.page, 'plan.pdf').click();
			await expect(viewer(bob.page)).toBeVisible();
			await expect
				.poll(async () => (await boxOf(remoteTile)).x + (await boxOf(remoteTile)).width)
				.toBeLessThanOrEqual((await boxOf(viewer(bob.page))).x + 1);

			const band = await boxOf(bob.page.locator('.captions-container'));
			const shown = await boxOf(viewer(bob.page));
			const tile = await boxOf(remoteTile);

			expect(band.x).toBeLessThanOrEqual(tile.x + 1);
			expect(band.x + band.width).toBeGreaterThanOrEqual(shown.x + shown.width - 1);
			expect(shown.y + shown.height).toBeLessThanOrEqual(band.y + 1);
			expect(tile.y + tile.height).toBeLessThanOrEqual(band.y + 1);
		});

		await test.step('Where the area leaves the viewer under 480 px beside the column, it covers the videos', async () => {
			await bob.page.setViewportSize({ width: 900, height: 700 });

			await expect.poll(async () => (await boxOf(viewer(bob.page))).x).toBe(0);
			await expect(remoteTile).toBeAttached();
		});
	});

	test('should say a Markdown file nested deeper than the viewer can follow cannot be shown and offer its download', async ({
		browser
	}) => {
		const room = await createChatRoom();
		const [alice, bob] = await Promise.all([
			join(browser, room.roomId, 'alice', SPEAKER),
			join(browser, room.roomId, 'bob', SPEAKER)
		]);

		await sendFiles(alice.page, [textFile('nested.md', `${'> '.repeat(5000)}text`)], 'nested');
		await fileCard(bob.page, 'nested.md').locator('.file-open').click();

		await expect(viewer(bob.page).locator('.viewer-problem')).toContainText('This file cannot be shown');
		await expect(viewer(bob.page).locator('.problem-download')).toBeVisible();
	});

	test('should show at most 1,000 rows of a long CSV with a notice and its download, and the HTML of a Markdown file as text', async ({
		browser
	}) => {
		const room = await createChatRoom();
		const [alice, bob] = await Promise.all([
			join(browser, room.roomId, 'alice', SPEAKER),
			join(browser, room.roomId, 'bob', SPEAKER)
		]);
		const rows = Array.from({ length: 1500 }, (_, index) => `row${index + 1},${index + 1}`);

		await sendFiles(
			alice.page,
			[textFile('log.csv', ['name,n', ...rows].join('\n')), textFile('notes.md', '# Heading\n\n<div>raw</div>')],
			'two files'
		);

		await fileCard(bob.page, 'log.csv').locator('.file-open').click();

		const table = viewer(bob.page).locator('ov-csv-viewer');

		await expect(table.locator('tbody tr')).toHaveCount(1000);
		await expect(table.locator('tbody tr').last()).toContainText('row1000');
		await expect(table.locator('.truncated')).toContainText(
			'Showing the first 1,000 rows. Download the file to see them all'
		);

		const [download] = await Promise.all([
			bob.page.waitForEvent('download'),
			table.locator('.truncated button').dispatchEvent('click')
		]);

		expect(download.suggestedFilename()).toBe('log.csv');

		await viewer(bob.page).locator('.close').click();
		await fileCard(bob.page, 'notes.md').locator('.file-open').click();

		const markdown = viewer(bob.page).locator('ov-markdown-viewer');

		await expect(markdown.locator('h1')).toHaveText('Heading');
		await expect(markdown).toContainText('<div>raw</div>');
		await expect(markdown.locator('div')).toHaveCount(1);
	});

	test('should scroll the table of a wide CSV with the arrow of the keyboard when there is no other file to move to', async ({
		browser
	}) => {
		const room = await createChatRoom();
		const [alice, bob] = await Promise.all([
			join(browser, room.roomId, 'alice', SPEAKER),
			join(browser, room.roomId, 'bob', SPEAKER)
		]);
		const columns = Array.from({ length: 60 }, (_, index) => `column-number-${index + 1}`);

		await sendFiles(alice.page, [textFile('sales.csv', `${columns.join(',')}\n${columns.join(',')}`)], 'wide');
		await fileCard(bob.page, 'sales.csv').locator('.file-open').click();

		const table = viewer(bob.page).locator('ov-csv-viewer');

		await expect(table).toBeFocused();
		await expect(table.locator('table')).toBeVisible();
		expect(await table.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
		await expect(table).toHaveJSProperty('scrollLeft', 0);

		await bob.page.keyboard.press('ArrowRight');

		await expect.poll(() => table.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
		await expect(viewerName(bob.page)).toHaveText('sales.csv');
	});

	test('should play a video in the message fetching the parts it plays', async ({ browser }) => {
		const room = await createChatRoom();
		const [alice, bob] = await Promise.all([
			join(browser, room.roomId, 'alice', SPEAKER),
			join(browser, room.roomId, 'bob', SPEAKER)
		]);
		const requests = trackFileRequests(bob.page);

		await sendFiles(alice.page, [videoFile()], 'a clip');

		const player = bob.page.locator('#chat-container video.file-player');

		await expect(player).toBeVisible();
		await expect(player)
			.toHaveJSProperty('readyState', 4, { timeout: 15_000 })
			.catch(() => undefined);
		await player.evaluate((element: HTMLVideoElement) => {
			element.currentTime = element.duration / 2;
		});
		await expect.poll(() => player.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(5);
		await expect(player).toHaveJSProperty('seeking', false);

		expect(requests.length).toBeGreaterThan(0);
		expect(requests.every((request) => request.range && request.status === 206)).toBe(true);
	});

	test('should show the first page of a PDF of 40 MB before the whole file has downloaded', async ({ browser }) => {
		test.setTimeout(240_000);

		const room = await createChatRoom();
		const [alice, bob] = await Promise.all([
			join(browser, room.roomId, 'alice', SPEAKER),
			join(browser, room.roomId, 'bob', SPEAKER)
		]);
		const requests = trackFileRequests(bob.page);

		await sendFiles(alice.page, [pdfOf('manual.pdf', 5, 40 * MB)], 'the manual');
		await filePreview(bob.page, 'manual.pdf').click();

		await expect(bob.page.locator('ov-pdf-viewer canvas')).toBeVisible({ timeout: 30_000 });
		await expect(bob.page.locator('ov-pdf-viewer .page-position')).toHaveText('Page 1 of 5');

		const ranged = requests.filter((request) => request.range);

		expect(ranged.length).toBeGreaterThan(0);
		expect(ranged.every((request) => request.status === 206)).toBe(true);
		expect(ranged.reduce((total, request) => total + request.bytes, 0)).toBeLessThan(10 * MB);
		await expect
			.poll(() => requests.filter((request) => !request.range).every((request) => request.cancelled))
			.toBe(true);
	});

	test('should keep serving the files already shared in a room that stops sharing more', async ({ browser }) => {
		const room = await createChatRoom({
			config: { chat: { enabled: true, history: MeetChatHistory.ALL_MEETINGS } }
		});
		const alice = await join(browser, room.roomId, 'alice', SPEAKER);

		await attachFiles(alice.page, [{ name: 'plan.pdf' }]);
		await expectDraftFile(alice.page, 'plan.pdf', 'uploaded');
		await chatInput(alice.page).fill('the plan');
		await alice.page.locator('#send-btn').click();
		await waitForChatStored(room.roomId, alice.roomMemberToken, ['the plan']);

		await alice.page.close();
		await endMeeting(room.roomId);
		await waitForNoActiveMeeting(room.roomId);
		await updateRoomConfig(room.roomId, { file: { enabled: false } });

		const bob = await join(browser, room.roomId, 'bob', SPEAKER);

		await expect(fileCard(bob.page, 'plan.pdf')).toBeVisible();
		await expect(attachButton(bob.page)).toHaveCount(0);

		const { content } = await downloadFromCard(bob.page, 'plan.pdf');

		expect(content.equals(contentOf({ name: 'plan.pdf' }))).toBe(true);
	});

	test.describe('in an encrypted meeting', () => {
		const KEY = 'shared-files-key-123';
		const createEncryptedRoom = () =>
			createChatRoom({ config: { e2ee: { enabled: true }, file: { enabled: true } } });
		const joinWithKey = (browser: Browser, roomId: string, name: string, inUrl = false, key = KEY) =>
			join(browser, roomId, name, SPEAKER, undefined, { key, inUrl });

		test('should show the image to who has the key, hand the file back as it was sent and keep the server and who has another key or comes later from seeing it', async ({
			browser
		}) => {
			const room = await createEncryptedRoom();
			const alice = await joinWithKey(browser, room.roomId, 'alice', true);
			const bob = await joinWithKey(browser, room.roomId, 'bob');
			const carol = await joinWithKey(browser, room.roomId, 'carol', false, 'another-key-456');
			const image: TestFile = { name: 'panel.png', size: 0, head: pngOf(300, 200) };
			const contract: TestFile = { name: 'contract.docx', size: 3000 };
			let sent: { fileId: string; name: string }[] = [];

			await test.step('Alice attaches and sends an image and a document', async () => {
				await expect(attachButton(alice.page)).toBeVisible();

				sent = await sendFiles(alice.page, [image, contract], 'here they are');
			});

			await test.step('Bob sees the preview of the image and opens it in the viewer', async () => {
				await expect(bob.page.locator('#chat-container .chat-message p')).toHaveText(['here they are']);
				await expectPreviewDrawn(bob.page, 'panel.png');

				await filePreview(bob.page, 'panel.png').click();

				await expect(viewerName(bob.page)).toHaveText('panel.png');
				await expect(viewer(bob.page).locator('img')).toHaveJSProperty('complete', true);

				await bob.page.keyboard.press('Escape');
			});

			await test.step('Bob downloads the document equal to the one attached, while the server returns other bytes', async () => {
				const { filename, content } = await downloadFromCard(bob.page, 'contract.docx');
				const stored = await requestFile(room.roomId, sent[1].fileId, await bob.roomMemberToken());
				const storedBytes = Buffer.from(await stored.arrayBuffer());

				expect(filename).toBe('contract.docx');
				expect(content.equals(contentOf(contract))).toBe(true);
				expect(stored.status).toBe(200);
				expect(stored.headers.get('content-type')).toBe('application/octet-stream');
				expect(storedBytes.length).toBeGreaterThan(contentOf(contract).length);
				expect(storedBytes.subarray(0, 4).toString('latin1')).toBe('OVMF');
				expect(storedBytes.includes(contentOf(contract).subarray(0, 4))).toBe(false);
			});

			await test.step('Carol, who has another key, sees no message and no file', async () => {
				await expect(carol.page.locator('#chat-container .chat-message')).toHaveCount(0);
				await expect(shownFileNames(carol.page)).toHaveCount(0);
				await expect(carol.page.locator('#chat-container ov-chat-file')).toHaveCount(0);
			});

			await test.step('Dave, who joins later, sees none either, as the meeting does not keep them', async () => {
				const dave = await joinWithKey(browser, room.roomId, 'dave');

				await expect(dave.page.locator('#chat-container .chat-message')).toHaveCount(0);
				await expect(shownFileNames(dave.page)).toHaveCount(0);
			});

			await test.step('Bob finds both files in the list and saves the document decrypted from it', async () => {
				await openFileList(bob.page);

				await expect(listedNames(bob.page)).toHaveText(['panel.png', 'contract.docx']);
				await expect(fileList(bob.page).locator('.files-foot')).toContainText('Deleted when the meeting ends');

				const { filename, content } = await downloadFromList(bob.page, 'contract.docx');

				expect(filename).toBe('contract.docx');
				expect(content.equals(contentOf(contract))).toBe(true);
			});

			await test.step('Carol, who has another key, has no file in her list either', async () => {
				await openFileList(carol.page);

				await expect(fileList(carol.page).locator('.empty-title')).toHaveText('No files have been shared');
			});
		});

		test('should show the first page of a PDF of 40 MB asking the server only for the parts it needs', async ({
			browser
		}) => {
			test.setTimeout(240_000);

			const room = await createEncryptedRoom();
			const [alice, bob] = await Promise.all([
				joinWithKey(browser, room.roomId, 'alice', true),
				joinWithKey(browser, room.roomId, 'bob')
			]);
			const requests = trackFileRequests(bob.page);

			await sendFiles(alice.page, [pdfOf('manual.pdf', 5, 40 * MB)], 'the manual');
			await filePreview(bob.page, 'manual.pdf').click();

			await expect(bob.page.locator('ov-pdf-viewer canvas')).toBeVisible({ timeout: 30_000 });
			await expect(bob.page.locator('ov-pdf-viewer .page-position')).toHaveText('Page 1 of 5');

			const ranged = requests.filter((request) => request.range);

			expect(ranged.length).toBeGreaterThan(0);
			expect(requests.every((request) => request.range)).toBe(true);
			expect(ranged.every((request) => request.status === 206)).toBe(true);
			expect(ranged.reduce((total, request) => total + request.bytes, 0)).toBeLessThan(10 * MB);
		});

		test('should download nothing of a video until it is played, and then play it', async ({ browser }) => {
			const room = await createEncryptedRoom();
			const [alice, bob] = await Promise.all([
				joinWithKey(browser, room.roomId, 'alice', true),
				joinWithKey(browser, room.roomId, 'bob')
			]);
			const requests = trackFileRequests(bob.page);

			await sendFiles(alice.page, [videoFile()], 'a clip');

			const player = bob.page.locator('#chat-container ov-chat-file video');
			const play = bob.page.locator('#chat-container ov-chat-file .file-play');

			await expect(play).toBeVisible();
			await expect(player).not.toHaveAttribute('src', /./);
			await bob.page.waitForTimeout(1_000);

			expect(requests).toEqual([]);

			await play.click();

			await expect(player).toHaveAttribute('src', /^blob:/, { timeout: 30_000 });
			await expect
				.poll(() => player.evaluate((element: HTMLVideoElement) => element.readyState), { timeout: 15_000 })
				.toBeGreaterThanOrEqual(2);
			await expect
				.poll(() => player.evaluate((element: HTMLVideoElement) => element.currentTime))
				.toBeGreaterThan(0);

			expect(requests.length).toBeGreaterThan(0);
		});
	});
});
