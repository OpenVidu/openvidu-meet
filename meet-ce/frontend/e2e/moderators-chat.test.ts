import { MeetChatHistory, MeetRoomMemberRole, type MeetRoomOptions } from '@openvidu-meet/typings';
import { expect, test, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import {
	chatAlerts,
	chatBackButton,
	chatRowOf,
	chatRowPreview,
	chatInput,
	deleteMessageWithText,
	DELETED_BY_AUTHOR,
	editMessageTo,
	expectChatMessageNotification,
	expectChatMessageTexts,
	expectChatWriteDisabled,
	expectEdited,
	expectDeletedLines,
	expectMeetingDividers,
	expectNoChat,
	expectNoChatMessageNotification,
	expectNoTyping,
	expectNoUnreadChatMessages,
	expectQuoteOf,
	expectReactionCount,
	expectSystemChatMessage,
	expectTyping,
	expectUnreadChatMessages,
	insertMention,
	mentionNotice,
	mentionNoticeReply,
	mentionOptionNames,
	openChatFromNotification,
	openChatListFromAnyScreen,
	openChatOf,
	openMentionFromNotice,
	openModeratorsChat,
	participantIdentityOf,
	reactToMessage,
	receivedDataChannelText,
	recordChatAlerts,
	recordDataChannelMessages,
	sendChatMessage,
	sendFromModifiedClient,
	sendMention,
	systemMessageNotification,
	toggleChatPanel,
	trackChatHistoryRequests,
	trackLiveKitConnection,
	trackRoomMemberToken,
	typeInChat,
	waitForChatHistoryResponse,
	waitForChatStored
} from './helpers/chat.helper';
import {
	createRoom,
	createRoomMember,
	deleteRooms,
	endMeeting,
	sendChatSystemMessage,
	updateRoomMemberPermissions,
	waitForNoActiveMeeting
} from './helpers/meet-api.helper';
import { openMeeting } from './helpers/meeting-navigation.helper';
import { toggleParticipantsPanel } from './helpers/panels.helper';
import {
	disconnectAllBrowserFakeParticipants,
	getParticipantIdByName,
	makeParticipantModerator,
	removeParticipantModerator
} from './helpers/participant-management.helper';
import { waitForRemoteStream } from './helpers/stream.helper';

const MODERATOR = MeetRoomMemberRole.MODERATOR;
const SPEAKER = MeetRoomMemberRole.SPEAKER;
const MODERATORS_ONLY = 'Moderators only';
const FORGED_TOPIC = 'chat.moderators.message';

test.describe('Moderators chat E2E Tests', () => {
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

	type Joined = Awaited<ReturnType<typeof join>>;

	/**
	 * Opens the meeting of a new member of the room in a browser of its own, recording what the media server delivers
	 * to it and, on request, what would tell its participant that a message arrived.
	 */
	const join = async (
		browser: Browser,
		roomId: string,
		name: string,
		role: MeetRoomMemberRole,
		options: { alerts?: boolean; context?: BrowserContextOptions; customPermissions?: { chatWrite: boolean } } = {}
	) => {
		const member = await createRoomMember(roomId, {
			name,
			baseRole: role,
			customPermissions: options.customPermissions
		});
		const page = await browser.newPage(options.context);
		pages.push(page);
		const liveKit = trackLiveKitConnection(page);
		const roomMemberToken = trackRoomMemberToken(page);
		await recordDataChannelMessages(page);

		if (options.alerts) await recordChatAlerts(page);

		await openMeeting(page, member.accessUrl, { name });

		return { page, member, liveKit, roomMemberToken };
	};

	const joinAll = async (browser: Browser, roomId: string, participants: [string, MeetRoomMemberRole][]) => {
		const joined: Joined[] = await Promise.all(
			participants.map(([name, role]) => join(browser, roomId, name, role, { alerts: true }))
		);

		await Promise.all(joined.map(({ page }) => waitForRemoteStream(page, joined.length - 1)));

		return joined;
	};

	/** The notice of a change of role or permissions, which a later one stacks under while the first is still on screen. */
	const roleNotice = (page: Page, title: string) =>
		page
			.locator('.notice-layer.corner .ov-notification[data-kind="message"]')
			.filter({ has: page.locator('.notification-title', { hasText: title }) });

	const expectRoleNotice = async (page: Page, title: string, detail: string) => {
		await expect(roleNotice(page, title)).toBeVisible();
		await expect(roleNotice(page, title).locator('.notification-message')).toHaveText(detail);
	};

	const openParticipantsPanel = async (page: Page) => {
		if (!(await page.locator('ov-participants-panel').isVisible())) await toggleParticipantsPanel(page);
	};

	const promote = async (moderator: Page, name: string) => {
		await openParticipantsPanel(moderator);
		await makeParticipantModerator(moderator, await getParticipantIdByName(moderator, name));
	};

	const demote = async (moderator: Page, name: string) => {
		await openParticipantsPanel(moderator);
		await removeParticipantModerator(moderator, await getParticipantIdByName(moderator, name));
	};

	test('should keep the moderators chat between the moderators, with its list, unread counts, mentions, notices and message changes', async ({
		browser
	}) => {
		const room = await createChatRoom();
		const [ana, marcos, lucia] = await joinAll(browser, room.roomId, [
			['ana', MODERATOR],
			['marcos', MODERATOR],
			['lucia', SPEAKER]
		]);

		await test.step('Opening the panel as a speaker', async () => {
			await lucia.page.locator('#chat-panel-btn').click();

			await expect(chatInput(lucia.page)).toBeVisible();
			await expect(lucia.page.locator('#chat-list')).toHaveCount(0);
			await expect(chatBackButton(lucia.page)).toHaveCount(0);
			await expect(lucia.page.locator('#chat-container .panel-title')).toHaveText('Chat');
			await toggleChatPanel(lucia.page, 'close');
		});

		await test.step('Room that saves its chat', async () => {
			await ana.page.locator('#chat-panel-btn').click();
			await expect(ana.page.locator('#chat-list')).toBeVisible();
			await expect(chatRowOf(ana.page, 'moderators').locator('.moderators-label')).toHaveText(MODERATORS_ONLY);
			await chatRowOf(ana.page, 'moderators').click();

			const container = ana.page.locator('#chat-container');
			await expect(container.locator('.panel-title')).toHaveText('Moderators');
			await expect(container.locator('.chat-subtitle')).toHaveText(MODERATORS_ONLY);
			await expect(container.locator('.chat-icon[data-channel="moderators"]')).toBeVisible();
			await expect(container.locator('.storage-notice')).toContainText(
				'Only moderators read this chat. Messages will be saved'
			);
		});

		await test.step('Message with the panel closed', async () => {
			await sendChatMessage(ana.page, 'ping');

			await expectChatMessageNotification(marcos.page);
			await expect(
				marcos.page.locator('.ov-notification[data-kind="chat-message"] .notification-label')
			).toContainText(MODERATORS_ONLY);
			await openChatFromNotification(marcos.page);
			await expect(marcos.page.locator('#chat-container .panel-title')).toHaveText('Moderators');
			await expectChatMessageTexts(marcos.page, ['ping']);
			await toggleChatPanel(marcos.page, 'close');
		});

		await test.step('Mentioning in the moderators chat', async () => {
			await typeInChat(ana.page, '@');
			await expect(mentionOptionNames(ana.page)).toHaveText(['@meeting', 'marcos']);
			await insertMention(ana.page, '', 'meeting');
			await chatInput(ana.page).pressSequentially(' two minutes left');
			await ana.page.locator('#send-btn').click();

			await expect(mentionNotice(marcos.page)).toBeVisible();
			await expect(mentionNotice(marcos.page).locator('.notification-label')).toContainText(MODERATORS_ONLY);
			await expectChatMessageTexts(ana.page, ['ping', '@meeting two minutes left']);
		});

		await test.step('Replying from a mention notice', async () => {
			await mentionNoticeReply(marcos.page).fill('on my way');
			await mentionNoticeReply(marcos.page).press('Enter');

			await expectChatMessageTexts(ana.page, ['ping', '@meeting two minutes left', 'on my way']);
			await expectQuoteOf(ana.page, 'on my way', 'ana', '@meeting two minutes left');
		});

		await test.step('Message between moderators, and one for everyone', async () => {
			await openChatOf(ana.page, 'all');
			await sendChatMessage(ana.page, 'hello everyone');
			await expect(lucia.page.locator('.ov-notification[data-kind="chat-message"]')).toBeVisible();

			await openChatOf(ana.page, 'moderators');
			await sendMention(ana.page, '', 'marcos', 'check the list');
			await expect(mentionNotice(marcos.page)).toContainText('check the list');
		});

		await test.step('Opening the list with a mention notice on screen, as a moderator', async () => {
			await expectUnreadChatMessages(marcos.page, 2);
			await marcos.page.locator('#chat-panel-btn').click();

			await expect(mentionNotice(marcos.page)).toHaveCount(0);
			const all = chatRowOf(marcos.page, 'all');
			const moderators = chatRowOf(marcos.page, 'moderators');
			await expect(all.locator('.chat-title')).toHaveText('Everyone');
			await expect(all.locator('.chat-preview')).toHaveText('ana: hello everyone');
			await expect(all.locator('.chat-time')).toHaveText(/^\d{2}:\d{2}$/);
			await expect(all.locator('.unread-count')).toHaveText('1');
			await expect(all.locator('.mention-mark')).toHaveCount(0);
			await expect(moderators.locator('.chat-title')).toHaveText('Moderators');
			await expect(moderators.locator('.chat-preview')).toHaveText('ana: @marcos check the list');
			await expect(moderators.locator('.chat-time')).toHaveText(/^\d{2}:\d{2}$/);
			await expect(moderators.locator('.unread-count')).toHaveText('1');
			await expect(moderators.locator('.mention-mark')).toBeVisible();
		});

		await test.step('Inside a chat', async () => {
			await chatRowOf(marcos.page, 'moderators').click();

			await expect(marcos.page.locator('#chat-container .panel-title')).toHaveText('Moderators');
			await expect(marcos.page.locator('#chat-container .chat-subtitle')).toHaveText(MODERATORS_ONLY);
			await expect(marcos.page.locator('#chat-container .unread-elsewhere')).toHaveText('1');
			await expectChatMessageTexts(marcos.page, [
				'ping',
				'@meeting two minutes left',
				'on my way',
				'@marcos check the list'
			]);

			await chatBackButton(marcos.page).click();
			await expect(chatRowOf(marcos.page, 'moderators').locator('.unread-count')).toHaveCount(0);
			await expect(chatRowOf(marcos.page, 'moderators').locator('.mention-mark')).toHaveCount(0);
			await expect(chatRowOf(marcos.page, 'all').locator('.unread-count')).toHaveText('1');
			await expectUnreadChatMessages(marcos.page, 1);
		});

		await test.step('A message arrives with the list open', async () => {
			const before = await chatAlerts(marcos.page);
			await sendChatMessage(ana.page, 'ready');

			await expect(chatRowOf(marcos.page, 'moderators').locator('.chat-preview')).toHaveText('ana: ready');
			await expect(chatRowOf(marcos.page, 'moderators').locator('.unread-count')).toHaveText('1');
			expect(await chatAlerts(marcos.page)).toMatchObject({ notices: before.notices, sounds: before.sounds });
		});

		await test.step('Message in the other chat', async () => {
			await chatRowOf(marcos.page, 'all').click();
			const before = await chatAlerts(marcos.page);
			await sendChatMessage(ana.page, 'another');

			await expect(marcos.page.locator('#chat-container .unread-elsewhere')).toHaveText('2');
			expect(await chatAlerts(marcos.page)).toMatchObject({ notices: before.notices, sounds: before.sounds });
		});

		await test.step('Mention in the other chat', async () => {
			await sendMention(ana.page, '', 'marcos', 'urgent');

			await expect(mentionNotice(marcos.page).locator('.notification-label')).toContainText(MODERATORS_ONLY);
			await openMentionFromNotice(marcos.page);
			await expect(marcos.page.locator('#chat-container .panel-title')).toHaveText('Moderators');
		});

		await test.step('Reaction, edit and deletion', async () => {
			await sendChatMessage(ana.page, 'at ten');
			await expectChatMessageTexts(marcos.page, [
				'ping',
				'@meeting two minutes left',
				'on my way',
				'@marcos check the list',
				'ready',
				'another',
				'@marcos urgent',
				'at ten'
			]);

			await reactToMessage(marcos.page, 'at ten', 'thumbs_up');
			await expectReactionCount(ana.page, 'at ten', 'thumbs_up', 1);

			await editMessageTo(ana.page, 'at ten', 'at eleven');
			await expectEdited(marcos.page, 'at eleven');
			await expectReactionCount(marcos.page, 'at eleven', 'thumbs_up', 1);

			await deleteMessageWithText(ana.page, 'at eleven');
			await expectDeletedLines(marcos.page, [DELETED_BY_AUTHOR]);
		});

		await test.step('The speaker receives nothing of it', async () => {
			await openChatOf(ana.page, 'all');
			await sendChatMessage(ana.page, 'bye');
			await toggleChatPanel(lucia.page);

			await expectChatMessageTexts(lucia.page, ['hello everyone', 'bye']);
			const received = await receivedDataChannelText(lucia.page);

			for (const text of ['two minutes left', 'on my way', 'check the list', 'at ten', 'at eleven']) {
				expect(received).not.toContain(text);
			}

			expect(received).toContain('chat.all');
			expect(received).not.toContain('chat.moderators');
		});
	});

	test('should say what the moderators chat holds in a room that does not save its chat, notify a system message for the moderators and share only what is sent after a promotion', async ({
		browser
	}) => {
		const room = await createChatRoom({ config: { chat: { enabled: true, persist: false } } });
		const [ana, lucia] = await joinAll(browser, room.roomId, [
			['ana', MODERATOR],
			['lucia', SPEAKER]
		]);
		const notice = 'Two people are waiting';

		await test.step('Room that does not save its chat', async () => {
			await openModeratorsChat(ana.page);

			const container = ana.page.locator('#chat-container');
			await expect(container.locator('.storage-notice')).toContainText(
				'Only moderators read this chat. Messages and files are deleted when the meeting ends'
			);
			await expect(container.locator('.empty-title')).toHaveText('No messages yet');
			await expect(container.locator('.empty-hint')).toHaveText('Only the moderators of this meeting write here');
		});

		await test.step('Opening the panel again', async () => {
			await ana.page.locator('#chat-container .panel-close-button').click();
			await expect(ana.page.locator('#chat-container')).toHaveCount(0);
			await ana.page.locator('#chat-panel-btn').click();

			await expect(ana.page.locator('#chat-list')).toBeVisible();
			await toggleChatPanel(ana.page, 'close');
		});

		await test.step('System message for the moderators', async () => {
			await sendChatSystemMessage(room.roomId, notice, 'moderators');

			await expect(systemMessageNotification(ana.page)).toBeVisible();
			await expect(systemMessageNotification(ana.page).locator('.notification-label')).toContainText(
				MODERATORS_ONLY
			);
			await openChatFromNotification(ana.page);
			await expect(ana.page.locator('#chat-container .panel-title')).toHaveText('Moderators');
			await expectSystemChatMessage(ana.page, notice);
		});

		await test.step('Rows without a participant message', async () => {
			await chatBackButton(ana.page).click();

			await expect(chatRowOf(ana.page, 'all').locator('.chat-preview')).toHaveText('No messages yet');
			await expect(chatRowOf(ana.page, 'moderators').locator('.chat-preview')).toHaveText(notice);
		});

		await test.step('Promoted in a room that does not save its chat', async () => {
			await openChatOf(ana.page, 'moderators');
			await sendChatMessage(ana.page, 'hello');
			await expectChatMessageTexts(ana.page, ['hello']);
			await promote(ana.page, 'lucia');
			await expect(roleNotice(lucia.page, 'You have been promoted to moderator')).toBeVisible();

			await openModeratorsChat(ana.page);
			await sendChatMessage(ana.page, 'welcome');
			await openModeratorsChat(lucia.page);

			await expectChatMessageTexts(lucia.page, ['welcome']);
			await expect(lucia.page.locator('#chat-container .system-message')).toHaveCount(0);
		});
	});

	test('should show the moderators chat read-only to a moderator without chatWrite and tell a speaker promoted into it', async ({
		browser
	}) => {
		const room = await createChatRoom({ roles: { moderator: { permissions: { chatWrite: false } } } });
		const ana = await join(browser, room.roomId, 'ana', MODERATOR, { alerts: true });
		const lucia = await join(browser, room.roomId, 'lucia', SPEAKER, { customPermissions: { chatWrite: false } });
		await waitForRemoteStream(ana.page, 1);
		const notice = 'Two people are waiting';
		await sendChatSystemMessage(room.roomId, notice, 'moderators');

		await test.step('Moderator without chatWrite', async () => {
			await expect(systemMessageNotification(ana.page)).toBeVisible();
			await openModeratorsChat(ana.page);

			await expectSystemChatMessage(ana.page, notice);
			await expectChatWriteDisabled(ana.page);
		});

		await test.step('Promoted without chatWrite', async () => {
			await promote(ana.page, 'lucia');

			await expectRoleNotice(
				lucia.page,
				'You have been promoted to moderator',
				'You can now read the moderators chat'
			);
		});
	});

	test('should offer a member short of a moderator permission only the chat with everyone', async ({ browser }) => {
		const room = await createChatRoom();
		const ana = await join(browser, room.roomId, 'ana', MODERATOR);
		const carl = await join(browser, room.roomId, 'carl', MODERATOR, { customPermissions: { chatWrite: false } });
		await waitForRemoteStream(ana.page, 1);

		await openModeratorsChat(ana.page);
		await sendChatMessage(ana.page, 'only for moderators');
		await openChatOf(ana.page, 'all');
		await sendChatMessage(ana.page, 'for everyone');
		await carl.page.locator('#chat-panel-btn').click();

		await expect(carl.page.locator('#chat-list')).toHaveCount(0);
		await expect(chatBackButton(carl.page)).toHaveCount(0);
		await expect(carl.page.locator('#chat-container .panel-title')).toHaveText('Chat');
		await expectChatMessageTexts(carl.page, ['for everyone']);
		expect(await receivedDataChannelText(carl.page)).not.toContain('only for moderators');
	});

	test('should give a moderator without chatRead no chat button and nothing of either chat', async ({ browser }) => {
		const room = await createChatRoom({ roles: { moderator: { permissions: { chatRead: false } } } });
		const [ana, lucia, rita] = await joinAll(browser, room.roomId, [
			['ana', MODERATOR],
			['lucia', SPEAKER],
			['rita', SPEAKER]
		]);

		await sendChatSystemMessage(room.roomId, 'for the moderators', 'moderators');
		await toggleChatPanel(lucia.page);
		await sendChatMessage(lucia.page, 'for everyone');
		await toggleChatPanel(rita.page);
		await expectChatMessageTexts(rita.page, ['for everyone']);

		await expectNoChat(ana.page);
		await expectNoChatMessageNotification(ana.page);
		const received = await receivedDataChannelText(ana.page);
		expect(received).not.toContain('for everyone');
		expect(received).not.toContain('for the moderators');
	});

	test('should offer no chat to a moderator of a room whose chat is disabled', async ({ browser }) => {
		const room = await createChatRoom({ config: { chat: { enabled: false } } });
		const ana = await join(browser, room.roomId, 'ana', MODERATOR);

		await expectNoChat(ana.page);
		await expect(ana.page.locator('#chat-container')).toHaveCount(0);
	});

	test('should go back from the moderators chat to the list and from the list to the meeting on a phone', async ({
		browser
	}) => {
		const room = await createChatRoom();
		const ana = await join(browser, room.roomId, 'ana', MODERATOR, {
			context: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
		});
		await openChatListFromAnyScreen(ana.page);
		await chatRowOf(ana.page, 'moderators').click();
		await expect(ana.page.locator('#chat-container .chat-icon[data-channel="moderators"]')).toBeVisible();
		await expect(ana.page.locator('#chat-container .panel-close-button')).toHaveCount(0);

		await chatBackButton(ana.page).click();
		await expect(ana.page.locator('#chat-list')).toBeVisible();

		await chatBackButton(ana.page).click();
		await expect(ana.page.locator('#chat-container')).toHaveCount(0);
		await expect(ana.page.locator('#layout-container')).toBeVisible();
	});

	test('should show the moderators their earlier messages and nobody else', async ({ browser }) => {
		const room = await createChatRoom({
			config: { chat: { enabled: true, persist: true, history: MeetChatHistory.ALL_MEETINGS } }
		});
		const first = await join(browser, room.roomId, 'first', MODERATOR);
		await openModeratorsChat(first.page);
		await sendChatMessage(first.page, 'old');
		await waitForChatStored(room.roomId, first.roomMemberToken, ['old'], 'moderators');
		await endMeeting(room.roomId);
		await waitForNoActiveMeeting(room.roomId);

		const moderator = await join(browser, room.roomId, 'ana', MODERATOR);
		const speakerPage = await browser.newPage();
		pages.push(speakerPage);
		const speakerRequests = trackChatHistoryRequests(speakerPage);
		const speakerHistory = waitForChatHistoryResponse(speakerPage);
		const speakerMember = await createRoomMember(room.roomId, { name: 'lucia', baseRole: SPEAKER });
		await openMeeting(speakerPage, speakerMember.accessUrl, { name: 'lucia' });
		await speakerHistory;

		await openModeratorsChat(moderator.page);
		await expectChatMessageTexts(moderator.page, ['old']);
		await expectMeetingDividers(moderator.page, ['Today']);

		await toggleChatPanel(speakerPage);
		await expectChatMessageTexts(speakerPage, []);
		await expect(speakerPage.locator('#chat-container .meeting-divider')).toHaveCount(0);
		expect(speakerRequests()).toBe(1);
	});

	test('should deliver the moderators chat to no speaker, whoever a modified client writes as', async ({
		browser
	}) => {
		const room = await createChatRoom();
		const [ana, lucia, rita] = await joinAll(browser, room.roomId, [
			['ana', MODERATOR],
			['lucia', SPEAKER],
			['rita', SPEAKER]
		]);

		await test.step('Speaker writes with a modified client', async () => {
			await sendFromModifiedClient(browser, await lucia.liveKit(), FORGED_TOPIC, 'forged by a speaker');
			await sendFromModifiedClient(browser, await lucia.liveKit(), 'chat.all.message', 'marker one');

			await expect.poll(() => receivedDataChannelText(ana.page)).toContain('marker one');
			expect(await receivedDataChannelText(ana.page)).not.toContain('forged by a speaker');
		});

		await test.step('Moderator writes to a speaker with a modified client', async () => {
			const destinationIdentities = [participantIdentityOf(await rita.liveKit())];
			await sendFromModifiedClient(browser, await ana.liveKit(), FORGED_TOPIC, 'sent to a speaker', {
				destinationIdentities
			});
			await sendFromModifiedClient(browser, await ana.liveKit(), 'chat.all.message', 'marker two', {
				destinationIdentities
			});

			await expect.poll(() => receivedDataChannelText(rita.page)).toContain('marker two');
			expect(await receivedDataChannelText(rita.page)).not.toContain('sent to a speaker');
		});
	});

	test('should show a moderator typing in the moderators chat to the other moderator, in the conversation and in the list, and to no speaker', async ({
		browser
	}) => {
		const room = await createChatRoom();
		const [ana, marcos, lucia] = await joinAll(browser, room.roomId, [
			['ana', MODERATOR],
			['marcos', MODERATOR],
			['lucia', SPEAKER]
		]);
		await lucia.page.locator('#chat-panel-btn').click();
		await openChatListFromAnyScreen(marcos.page);

		await test.step('In the list and in the conversation, of the moderators chat only', async () => {
			await openModeratorsChat(ana.page);
			await typeInChat(ana.page, 'for the moderators');

			await expect(chatRowPreview(marcos.page, 'moderators')).toHaveText('ana is typing');
			await expect(chatRowPreview(marcos.page, 'all')).toHaveText('No messages yet');
			await openChatOf(marcos.page, 'moderators');
			await expectTyping(marcos.page, 'ana is typing');
			await expectNoTyping(ana.page);
		});

		await test.step('Nothing reaches the speaker', async () => {
			await expectNoTyping(lucia.page);
			await lucia.page.waitForTimeout(3_000);
			expect(await receivedDataChannelText(lucia.page)).not.toContain('chat.moderators.typing');
		});

		await test.step('It goes away with the chat, and the chat with everyone has its own', async () => {
			await openChatOf(ana.page, 'all');
			await expectNoTyping(marcos.page, 2_000);

			await typeInChat(ana.page, 'for everyone');
			await expectTyping(lucia.page, 'ana is typing');
			await expectNoTyping(marcos.page);
			await chatBackButton(marcos.page).click();
			await expect(chatRowPreview(marcos.page, 'all')).toHaveText('ana is typing');
			await expect(chatRowPreview(marcos.page, 'moderators')).not.toHaveText('ana is typing');
			expect(await receivedDataChannelText(lucia.page)).toContain('chat.all.typing');
		});
	});

	test('should tell a speaker promoted or demoted what happened to the moderators chat, with the panel open or closed', async ({
		browser
	}) => {
		const room = await createChatRoom();
		const [ana, lucia] = await joinAll(browser, room.roomId, [
			['ana', MODERATOR],
			['lucia', SPEAKER]
		]);
		await openModeratorsChat(ana.page);
		await sendChatMessage(ana.page, 'hello');
		await waitForChatStored(room.roomId, ana.roomMemberToken, ['hello'], 'moderators');

		await test.step('Promoted with the panel open', async () => {
			await lucia.page.locator('#chat-panel-btn').click();
			await expect(chatInput(lucia.page)).toBeVisible();
			await expect(chatBackButton(lucia.page)).toHaveCount(0);

			await promote(ana.page, 'lucia');

			await expectRoleNotice(
				lucia.page,
				'You have been promoted to moderator',
				'You can now read and write in the moderators chat'
			);
			await expect(chatBackButton(lucia.page)).toBeVisible();
			await chatBackButton(lucia.page).click();
			await expect(chatRowOf(lucia.page, 'moderators').locator('.chat-preview')).toHaveText('ana: hello');
			await expect(chatRowOf(lucia.page, 'moderators').locator('.unread-count')).toHaveCount(0);
			await expect(chatRowOf(lucia.page, 'moderators').locator('.mention-mark')).toHaveCount(0);
			await expectNoUnreadChatMessages(lucia.page);
			expect(await chatAlerts(lucia.page)).toMatchObject({ notices: 0, sounds: 0 });
		});

		await test.step('Demoted while reading the moderators chat', async () => {
			await openChatOf(lucia.page, 'moderators');
			await expectChatMessageTexts(lucia.page, ['hello']);

			await demote(ana.page, 'lucia');

			await expectRoleNotice(
				lucia.page,
				'Your moderator role has been removed',
				'The moderators chat is closed for you'
			);
			await expect(chatInput(lucia.page)).toBeVisible();
			await expect(lucia.page.locator('#chat-list')).toHaveCount(0);
			await expect(chatBackButton(lucia.page)).toHaveCount(0);
			await expect(lucia.page.locator('#chat-container .panel-title')).toHaveText('Chat');
			await expectChatMessageTexts(lucia.page, []);
			await expectNoUnreadChatMessages(lucia.page);
			await toggleChatPanel(lucia.page, 'close');
		});

		await test.step('Demoted with a mention notice on screen', async () => {
			await openChatListFromAnyScreen(ana.page);
			await openChatOf(ana.page, 'all');
			await sendChatMessage(ana.page, 'in the open');
			await promote(ana.page, 'lucia');
			await openModeratorsChat(ana.page);
			await sendMention(ana.page, '', 'lucia', 'look at this');

			await expect(mentionNotice(lucia.page).locator('.notification-label')).toContainText(MODERATORS_ONLY);
			await expectUnreadChatMessages(lucia.page, 2);

			await demote(ana.page, 'lucia');

			await expect(mentionNotice(lucia.page)).toHaveCount(0);
			await expectUnreadChatMessages(lucia.page, 1);
		});

		await test.step('Member given the moderator role', async () => {
			await updateRoomMemberPermissions(room.roomId, lucia.member.memberId, { baseRole: MODERATOR });

			await expectRoleNotice(
				lucia.page,
				'Your permissions have been updated',
				'You can now read and write in the moderators chat'
			);
			await openChatListFromAnyScreen(lucia.page);
			await expect(lucia.page.locator('#chat-list')).toBeVisible();
		});
	});
});
