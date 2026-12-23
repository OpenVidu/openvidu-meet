import {
	chatMessageIdOf,
	MeetChatHistory,
	MeetChatStreamAttribute,
	MeetRoomMemberRole,
	MeetRoomThemeMode
} from '@openvidu-meet/typings';
import { expect, test, type Browser, type Page, type WebSocketRoute } from '@playwright/test';
import { createReadyUser } from './helpers/auth.helper';
import {
	chatAlerts,
	charactersCounter,
	emojiButton,
	emojiOf,
	emojiPicker,
	expectChatAvailable,
	expectChatLinkCount,
	expectChatLinkHrefContains,
	expectChatMessageCount,
	expectChatMessageFromAt,
	expectChatMessageNotification,
	hasTouchScreen,
	insertMention,
	mentionedMessage,
	mentionMark,
	mentionNotice,
	mentionNoticeReply,
	mentionOptionNames,
	mentionOptions,
	mentionSpans,
	openChatFromAnyScreen,
	openEmojiPicker,
	openMentionFromNotice,
	pickEmoji,
	sendMention,
	typeInChat,
	expectChatMessageTextAt,
	expectChatMessageTexts,
	expectFirstMessageSender,
	expectNoChatMessageNotification,
	expectNoTyping,
	expectSystemChatMessage,
	expectTyping,
	expectUnreadChatMessages,
	expectFormerMemberLabelAt,
	expectChatAtEnd,
	expectMeetingDividers,
	expectNoChat,
	expectNoUnreadChatMessages,
	expectOwnChatMessageAt,
	CHAT_SAVING_CONNECTION,
	CLIPBOARD_PERMISSIONS,
	chatActionBar,
	chatInput,
	chatMenuItems,
	editedMark,
	editingBanner,
	expectEdited,
	expectNotEdited,
	startEditingFromMenu,
	submitInputWithEnter,
	chatRow,
	confirmDeletion,
	DELETED_BY_AUTHOR,
	DELETED_BY_MODERATOR,
	DELETED_BY_SYSTEM,
	deleteDialog,
	deleteFromMenu,
	deleteMessage,
	deleteMessageWithText,
	editMessageTo,
	expectQuoteNote,
	expectQuoteOf,
	messageRow,
	replyQuote,
	replyingBanner,
	startReplyingFromBar,
	startReplyingFromMenu,
	deletedRows,
	expectDeletedLines,
	expectActionsOffered,
	expectNoReactions,
	expectReactionCount,
	openMessageMenu,
	reactToMessage,
	reactionChip,
	readClipboard,
	participantIdentityOf,
	sendFromModifiedClient,
	trackLiveKitConnection,
	ignoreChatSavedConfirmations,
	trackChatSavedConfirmation,
	openChatFromNotification,
	receivedDataChannelMessageCount,
	receivedDataChannelText,
	recordChatAlerts,
	recordDataChannelMessages,
	sendChatMessage,
	newChatMessagesButton,
	scrollChatToTop,
	systemMessageNotification,
	toggleChatPanel,
	trackChatHistoryRequests,
	trackRoomMemberToken,
	typingNotice,
	waitForChatHistoryResponse,
	waitForChatStored
} from './helpers/chat.helper';
import {
	createRoom,
	createRoomAndGetAnonymousAccessUrl,
	createRoomMember,
	deleteChatMessage,
	deleteRoomMember,
	deleteRooms,
	deleteUsers,
	endMeeting,
	getChatHistory,
	MEET_BASE_URL,
	sendChatSystemMessage,
	updateRoomConfig,
	updateRoomMemberPermissions,
	updateRoomsAppearance,
	waitForNoActiveMeeting
} from './helpers/meet-api.helper';
import {
	clickJoinMeeting,
	leaveMeeting,
	openMeeting,
	openPrejoin,
	reopenPrejoin
} from './helpers/meeting-navigation.helper';
import { toggleParticipantsPanel } from './helpers/panels.helper';
import {
	cutNetwork,
	disconnectAllBrowserFakeParticipants,
	getParticipantIdByName,
	joinParticipants,
	makeParticipantModerator,
	tapSignalling
} from './helpers/participant-management.helper';
import { waitForRemoteStream } from './helpers/stream.helper';

test.describe('Chat E2E Tests', () => {
	const createdRoomIds: string[] = [];

	let roomId: string;
	let accessUrl: string;

	test.beforeEach(async () => {
		const { room, accessUrl: url } = await createRoomAndGetAnonymousAccessUrl();
		roomId = room.roomId;
		accessUrl = url;
		createdRoomIds.push(roomId);
	});

	test.afterAll(async () => {
		await Promise.all([disconnectAllBrowserFakeParticipants(), deleteRooms(createdRoomIds)]);
	});

	/** A room whose chat lives only as long as each meeting. */
	const createUnsavedRoom = async () => {
		const { room, accessUrl: url } = await createRoomAndGetAnonymousAccessUrl({
			config: { chat: { enabled: true, persist: false } }
		});
		createdRoomIds.push(room.roomId);
		return { roomId: room.roomId, accessUrl: url };
	};

	test('should send messages', async ({ page }) => {
		await openMeeting(page, accessUrl);
		await toggleChatPanel(page);

		let message = 'Test message';
		await sendChatMessage(page, message);
		await expectChatMessageCount(page, 1);
		await expectChatMessageTextAt(page, 0, message);

		message = 'Test message 2';
		await sendChatMessage(page, message);
		await expectChatMessageCount(page, 2);
		await expectChatMessageTextAt(page, 1, message);
	});

	test('should keep unread chat badge hidden at startup when there are no messages', async ({ page }) => {
		await openMeeting(page, accessUrl);

		const unreadBadge = page.locator('#chat-panel-btn .mat-badge-content:visible');
		await expect(unreadBadge).toHaveCount(0);

		await toggleChatPanel(page);
		await expectChatMessageCount(page, 0);
	});

	test.describe('Reading while messages arrive', () => {
		const senderName = 'sender';
		const receiverName = 'receiver';

		/** A receiver with the chat open, holding enough messages that its list scrolls. */
		const joinWithLongChat = async (browser: Browser) => {
			const joined = await joinParticipants(browser, {
				roomId,
				accessUrl,
				participants: [
					{ name: receiverName, headless: false },
					{ name: senderName, headless: true }
				]
			});
			const senderPage = joined.byName[senderName];
			const receiverPage = joined.byName[receiverName];

			await Promise.all([toggleChatPanel(receiverPage), toggleChatPanel(senderPage)]);

			for (let i = 0; i < 45; i++) {
				await sendChatMessage(senderPage, `seed-message-${i}`);
			}

			await expectChatMessageCount(receiverPage, 45);
			await expectChatAtEnd(receiverPage);

			return { senderPage, receiverPage, removeAllParticipants: joined.removeAllParticipants };
		};

		test('should follow new messages at the end of the list and not offer the button', async ({ browser }) => {
			const { senderPage, receiverPage, removeAllParticipants } = await joinWithLongChat(browser);

			try {
				await sendChatMessage(senderPage, 'newest-message');

				await expectChatMessageCount(receiverPage, 46);
				await expectChatAtEnd(receiverPage);
				await expect(newChatMessagesButton(receiverPage)).toHaveCount(0);
			} finally {
				await removeAllParticipants();
			}
		});

		test('should keep the list where a participant scrolled up, count the new messages and show them from a button', async ({
			browser
		}) => {
			const { senderPage, receiverPage, removeAllParticipants } = await joinWithLongChat(browser);

			try {
				await scrollChatToTop(receiverPage);
				await sendChatMessage(senderPage, 'newest-message-1');
				await sendChatMessage(senderPage, 'newest-message-2');

				await expect(newChatMessagesButton(receiverPage)).toHaveText(/2 new messages/);
				expect(await receiverPage.locator('.messages-container').evaluate((list) => list.scrollTop)).toBe(0);

				await newChatMessagesButton(receiverPage).click();

				await expectChatAtEnd(receiverPage);
				await expect(newChatMessagesButton(receiverPage)).toHaveCount(0);
				await expect(receiverPage.getByText('newest-message-2', { exact: true })).toBeInViewport();
			} finally {
				await removeAllParticipants();
			}
		});

		test('should scroll to the message a participant sends while scrolled up', async ({ browser }) => {
			const { receiverPage, removeAllParticipants } = await joinWithLongChat(browser);

			try {
				await scrollChatToTop(receiverPage);
				await sendChatMessage(receiverPage, 'hello');

				await expectChatAtEnd(receiverPage);
				await expect(receiverPage.getByText('hello', { exact: true })).toBeInViewport();
				await expect(newChatMessagesButton(receiverPage)).toHaveCount(0);
			} finally {
				await removeAllParticipants();
			}
		});
	});

	test('should send an URL message and render it as link', async ({ page }) => {
		await openMeeting(page, accessUrl);
		await toggleChatPanel(page);
		await sendChatMessage(page, 'demos.openvidu.io');
		await expectChatLinkCount(page, 1);
		await expectChatLinkHrefContains(page, 0, 'demos\\.openvidu\\.io');
	});

	test('should notify a message received with the chat panel closed, open the chat from it and show none to a late joiner', async ({
		browser
	}) => {
		const senderName = `sender`;
		const receiverName = `receiver`;
		const unsaved = await createUnsavedRoom();
		const { byName, addParticipant, removeAllParticipants } = await joinParticipants(browser, {
			roomId: unsaved.roomId,
			accessUrl: unsaved.accessUrl,
			participants: [
				{ name: receiverName, headless: false },
				{ name: senderName, headless: true }
			]
		});

		const senderPage = byName[senderName];
		const receiverPage = byName[receiverName];

		try {
			const message = 'message while chat is closed';
			await toggleChatPanel(senderPage);
			await sendChatMessage(senderPage, message);

			await expectChatMessageNotification(receiverPage);

			await openChatFromNotification(receiverPage);
			await expectChatMessageCount(receiverPage, 1);
			await expectChatMessageTextAt(receiverPage, 0, message);
			await expectFirstMessageSender(receiverPage, senderName);

			const latePage = await addParticipant({ name: 'late' });
			await toggleChatPanel(latePage);
			await sendChatMessage(senderPage, 'message after the late join');
			await expectChatMessageCount(latePage, 1);
			await expectChatMessageTextAt(latePage, 0, 'message after the late join');
		} finally {
			await removeAllParticipants();
		}
	});

	test('should preserve message order when sending multiple messages quickly', async ({ page }) => {
		await openMeeting(page, accessUrl);
		await toggleChatPanel(page);

		await sendChatMessage(page, 'message-1');
		await sendChatMessage(page, 'message-2');
		await sendChatMessage(page, 'message-3');

		await expectChatMessageCount(page, 3);
		await expectChatMessageTextAt(page, 0, 'message-1');
		await expectChatMessageTextAt(page, 1, 'message-2');
		await expectChatMessageTextAt(page, 2, 'message-3');
	});

	test('should deliver messages only to the participants holding chatRead', async ({ browser }) => {
		const [sender, reader, nonReader] = await Promise.all([
			createRoomMember(roomId, { name: 'sender', baseRole: MeetRoomMemberRole.MODERATOR }),
			createRoomMember(roomId, { name: 'reader', baseRole: MeetRoomMemberRole.SPEAKER }),
			createRoomMember(roomId, {
				name: 'non-reader',
				baseRole: MeetRoomMemberRole.SPEAKER,
				customPermissions: { chatRead: false }
			})
		]);

		const pages: Page[] = [];

		const openMeetingPage = async (accessUrl: string, recordData = false): Promise<Page> => {
			const page = await browser.newPage();
			pages.push(page);

			if (recordData) {
				await recordDataChannelMessages(page);
			}

			await openMeeting(page, accessUrl);
			return page;
		};

		try {
			const readerPage = await openMeetingPage(reader.accessUrl, true);
			const nonReaderPage = await openMeetingPage(nonReader.accessUrl, true);
			const senderPage = await openMeetingPage(sender.accessUrl);
			await waitForRemoteStream(senderPage, 2);

			const message = 'only for chat readers';
			await toggleChatPanel(senderPage);
			await sendChatMessage(senderPage, message);

			await expect.poll(() => receivedDataChannelText(readerPage)).toContain(message);
			// The media server fans a packet out to its recipients at once, so a copy would be here by now
			await nonReaderPage.waitForTimeout(1_000);
			expect(await receivedDataChannelText(nonReaderPage)).not.toContain(message);
		} finally {
			await Promise.all(pages.map((page) => page.close()));
		}
	});

	test.describe('System messages', () => {
		const pages: Page[] = [];
		const notice = 'The session ends in 5 minutes';

		test.afterEach(async () => {
			await Promise.all(pages.splice(0).map((page) => page.close().catch(() => undefined)));
		});

		/** Opens the meeting in a browser of its own, so a test can have a second participant. */
		const join = async (browser: Browser, name: string, options: { alerts?: boolean } = {}) => {
			const page = await browser.newPage();
			pages.push(page);
			const roomMemberToken = trackRoomMemberToken(page);

			if (options.alerts) await recordChatAlerts(page);

			await openMeeting(page, accessUrl, { name });

			return { page, roomMemberToken };
		};

		test('should show a system message as a centred notice with its time and no sender name', async ({ page }) => {
			await openMeeting(page, accessUrl);
			await toggleChatPanel(page);

			await sendChatSystemMessage(roomId, 'Recording will start shortly');

			await expectSystemChatMessage(page, 'Recording will start shortly');
			await expectChatMessageCount(page, 0);
		});

		test('should notify a system message in the bottom-right corner of the meeting, count it as unread and open the chat from the notification', async ({
			page
		}) => {
			await openMeeting(page, accessUrl);

			await sendChatSystemMessage(roomId, notice);

			const notification = systemMessageNotification(page);
			await expect(notification).toBeVisible();
			await expect(notification.locator('.notification-title')).toHaveText('Notice');
			await expect(notification.locator('.notification-message')).toHaveText(notice);
			await expectUnreadChatMessages(page, 1);

			const [stage, toolbar, box] = await Promise.all([
				page.locator('#meeting-stage').boundingBox(),
				page.locator('#toolbar-container').boundingBox(),
				notification.boundingBox()
			]);
			expect(stage!.x + stage!.width - (box!.x + box!.width)).toBeLessThanOrEqual(32);
			expect(box!.y + box!.height).toBeLessThanOrEqual(toolbar!.y);
			expect(box!.y).toBeGreaterThan(stage!.y + stage!.height / 2);

			await openChatFromNotification(page);

			await expectSystemChatMessage(page, notice);
		});

		test('should preview a system message of 500 characters in two lines ending in an ellipsis', async ({
			page
		}) => {
			const long = `${'Lorem ipsum dolor sit amet '.repeat(18)}end`.slice(0, 500);
			await openMeeting(page, accessUrl);

			await sendChatSystemMessage(roomId, long);

			const message = systemMessageNotification(page).locator('.notification-message');
			await expect(message).toBeVisible();
			const { lines, clamped, truncated } = await message.evaluate((element) => {
				const style = getComputedStyle(element);

				return {
					lines: Math.round(element.clientHeight / parseFloat(style.lineHeight)),
					clamped: style.getPropertyValue('-webkit-line-clamp'),
					truncated: element.scrollHeight > element.clientHeight
				};
			});
			expect(clamped).toBe('2');
			expect(lines).toBe(2);
			expect(truncated).toBe(true);
		});

		test('should raise no notification for a system message while the chat panel is open', async ({ page }) => {
			await openMeeting(page, accessUrl);
			await toggleChatPanel(page);

			await sendChatSystemMessage(roomId, notice);

			await expectSystemChatMessage(page, notice);
			await expectNoChatMessageNotification(page);
		});

		test('should keep the list where a participant scrolled up when a system message arrives and offer it from a button', async ({
			page
		}) => {
			await openMeeting(page, accessUrl);
			await toggleChatPanel(page);

			for (let i = 0; i < 45; i++) {
				await sendChatMessage(page, `seed-message-${i}`);
			}

			await expectChatMessageCount(page, 45);
			await scrollChatToTop(page);

			await sendChatSystemMessage(roomId, notice);

			await expect(newChatMessagesButton(page)).toHaveText(/1 new message/);
			expect(await page.locator('.messages-container').evaluate((list) => list.scrollTop)).toBe(0);
		});

		test('should show a system message of the history as the same notice in its place and raise no notification for it', async ({
			browser
		}) => {
			const alice = await join(browser, 'alice');
			await toggleChatPanel(alice.page);
			await sendChatMessage(alice.page, 'before');
			await waitForChatStored(roomId, alice.roomMemberToken, ['before']);
			await sendChatSystemMessage(roomId, notice);
			await expectSystemChatMessage(alice.page, notice);
			await sendChatMessage(alice.page, 'after');
			await expectChatMessageCount(alice.page, 2);

			await waitForChatStored(roomId, alice.roomMemberToken, ['before', notice, 'after']);

			const bob = await join(browser, 'bob', { alerts: true });

			await expectNoChatMessageNotification(bob.page);
			expect(await chatAlerts(bob.page)).toEqual({ notices: 0, sounds: 0, unread: 0 });

			await toggleChatPanel(bob.page);

			await expectSystemChatMessage(bob.page, notice);
			await expect(
				bob.page.locator('.messages-container > ov-chat-message-actions :is(.message, .system-message)')
			).toHaveClass([/^message /, /^system-message$/, /^message /]);
		});
	});

	test.describe('Chat delivered by the media server', () => {
		const pages: Page[] = [];
		const notice = 'The session ends in 5 minutes';

		test.afterEach(async () => {
			await Promise.all(pages.splice(0).map((page) => page.close().catch(() => undefined)));
		});

		/** Opens the meeting of a member in a browser of its own, recording what the media server delivers to it. */
		const join = async (browser: Browser, url: string, name: string) => {
			const page = await browser.newPage();
			pages.push(page);
			const liveKit = trackLiveKitConnection(page);
			await recordDataChannelMessages(page);
			await openMeeting(page, url, { name });

			return { page, liveKit };
		};

		/** A moderator and a speaker without chatRead, in the meeting. */
		const joinModeratorAndNonReader = async (browser: Browser) => {
			const [moderator, speaker] = await Promise.all([
				createRoomMember(roomId, { name: 'moderator', baseRole: MeetRoomMemberRole.MODERATOR }),
				createRoomMember(roomId, {
					name: 'speaker',
					baseRole: MeetRoomMemberRole.SPEAKER,
					customPermissions: { chatRead: false }
				})
			]);

			return {
				speakerMember: speaker,
				moderator: await join(browser, moderator.accessUrl, 'moderator'),
				speaker: await join(browser, speaker.accessUrl, 'speaker')
			};
		};

		test('should deliver to nobody without chatRead a message a modified client addresses to them', async ({
			browser
		}) => {
			const reader = await createRoomMember(roomId, { name: 'reader', baseRole: MeetRoomMemberRole.SPEAKER });
			const { moderator, speaker: nonReader } = await joinModeratorAndNonReader(browser);
			const readerJoined = await join(browser, reader.accessUrl, 'reader');
			await waitForRemoteStream(moderator.page, 2);
			const message = 'addressed to everyone';

			await sendFromModifiedClient(browser, await moderator.liveKit(), 'chat.all.message', message, {
				destinationIdentities: [
					participantIdentityOf(await readerJoined.liveKit()),
					participantIdentityOf(await nonReader.liveKit())
				]
			});

			await expect.poll(() => receivedDataChannelText(readerJoined.page)).toContain(message);
			// The media server fans a packet out to its recipients at once, so a copy would be here by now
			await nonReader.page.waitForTimeout(1_000);
			expect(await receivedDataChannelText(nonReader.page)).not.toContain(message);
		});

		test('should deliver the messages sent after a participant is granted chatRead, without rejoining', async ({
			browser
		}) => {
			const { speakerMember, moderator, speaker } = await joinModeratorAndNonReader(browser);
			await waitForRemoteStream(moderator.page, 1);
			await expectNoChat(speaker.page);

			await updateRoomMemberPermissions(roomId, speakerMember.memberId, {
				customPermissions: { chatRead: true }
			});
			await expectChatAvailable(speaker.page);
			await toggleChatPanel(moderator.page);
			await sendChatMessage(moderator.page, 'now you can read');

			await toggleChatPanel(speaker.page);
			await expectChatMessageTexts(speaker.page, ['now you can read']);
		});

		test('should deliver a system message to the participants with chatRead only', async ({ browser }) => {
			const { moderator, speaker } = await joinModeratorAndNonReader(browser);
			await waitForRemoteStream(moderator.page, 1);
			await toggleChatPanel(moderator.page);

			await sendChatSystemMessage(roomId, notice);

			await expectSystemChatMessage(moderator.page, notice);
			await expect.poll(() => receivedDataChannelText(moderator.page)).toContain(notice);
			// The media server fans a packet out to its recipients at once, so a copy would be here by now
			await speaker.page.waitForTimeout(1_000);
			expect(await receivedDataChannelText(speaker.page)).not.toContain(notice);
		});
	});

	test.describe('Saved chat', () => {
		const pages: Page[] = [];

		test.afterEach(async () => {
			await Promise.all(pages.splice(0).map((page) => page.close().catch(() => undefined)));
		});

		type Joined = {
			page: Page;
			roomMemberToken: () => Promise<string>;
			historyLoaded?: ReturnType<typeof waitForChatHistoryResponse>;
		};

		/**
		 * Opens the meeting in a browser of its own, following the room member token it uses so a test can read what
		 * the server stored as that participant.
		 */
		const join = async (
			browser: Browser,
			url: string,
			name: string,
			options: {
				alerts?: boolean;
				history?: boolean;
				before?: (page: Page) => Promise<unknown>;
				e2eeKey?: string;
			} = {}
		): Promise<Joined> => {
			const page = await browser.newPage();
			pages.push(page);
			const roomMemberToken = trackRoomMemberToken(page);

			if (options.alerts) await recordChatAlerts(page);

			await options.before?.(page);
			const historyLoaded = options.history ? waitForChatHistoryResponse(page) : undefined;
			await openMeeting(page, url, { name, e2eeKey: options.e2eeKey });

			return { page, roomMemberToken, historyLoaded };
		};

		/** Two participants in the meeting who can send each other messages. */
		const joinPair = async (
			browser: Browser,
			url: string,
			names: [string, string],
			before?: (page: Page) => Promise<unknown>
		) => {
			const first = await join(browser, url, names[0], { before });
			const second = await join(browser, url, names[1], { before });
			await Promise.all([waitForRemoteStream(first.page, 1), waitForRemoteStream(second.page, 1)]);
			await Promise.all([toggleChatPanel(first.page), toggleChatPanel(second.page)]);

			return [first, second] as const;
		};

		test('should say in the panel of a room that does not save its chat that messages and files are removed when the meeting ends, and in the one of a room that does that they will be saved', async ({
			browser
		}) => {
			const unsaved = await createUnsavedRoom();
			const saving = await join(browser, accessUrl, 'saving');
			const notSaving = await join(browser, unsaved.accessUrl, 'not-saving');

			await Promise.all([toggleChatPanel(saving.page), toggleChatPanel(notSaving.page)]);

			await expect(notSaving.page.locator('#chat-container .storage-notice')).toContainText(
				'Messages and files are removed when the meeting ends'
			);
			await expect(saving.page.locator('#chat-container .storage-notice')).toContainText(
				'Messages in this room will be saved'
			);
		});

		test('should say there are no messages yet, and who will see what is written, in the panel of a room that saves its chat', async ({
			browser
		}) => {
			const alice = await join(browser, accessUrl, 'alice', { history: true });
			await alice.historyLoaded;
			await toggleChatPanel(alice.page);

			await expect(alice.page.locator('#chat-container .empty-title')).toHaveText('No messages yet');
			await expect(alice.page.locator('#chat-container .empty-hint')).toHaveText(
				'What is written here will be seen by people who join later'
			);
		});

		test('should not offer an empty panel to a room that does not save its chat', async ({ browser }) => {
			const unsaved = await createUnsavedRoom();
			const alice = await join(browser, unsaved.accessUrl, 'alice');
			await toggleChatPanel(alice.page);

			await expect(alice.page.locator('#chat-container .empty-state')).toHaveCount(0);
		});

		test('should show the back arrow, in place of the close button, of a chat that takes the width of a phone', async ({
			browser
		}) => {
			const alice = await join(browser, accessUrl, 'alice');
			await alice.page.setViewportSize({ width: 390, height: 844 });
			await alice.page.locator('.fab-menu-trigger').click();
			await alice.page.locator('.panel-menu-item', { hasText: 'chat' }).click();

			const panel = alice.page.locator('#chat-container');
			await expect(panel.locator('.panel-back-button')).toBeVisible();
			await expect(panel.locator('.panel-close-button')).toBeHidden();
			expect((await panel.boundingBox())!.width).toBeGreaterThanOrEqual(390 - 16 - 1);

			await panel.locator('.panel-back-button').click();

			await expect(panel).toHaveCount(0);
			await expect(alice.page.locator('#layout-container')).toBeVisible();
		});

		test('should show a late joiner the messages sent before they entered', async ({ browser }) => {
			const [alice, bob] = await joinPair(browser, accessUrl, ['alice', 'bob']);

			await sendChatMessage(alice.page, 'hello');
			await expectChatMessageTexts(bob.page, ['hello']);
			await sendChatMessage(bob.page, 'hi alice');
			await expectChatMessageTexts(alice.page, ['hello', 'hi alice']);
			await waitForChatStored(roomId, alice.roomMemberToken, ['hello', 'hi alice']);

			const carol = await join(browser, accessUrl, 'carol');
			await toggleChatPanel(carol.page);

			await expectChatMessageTexts(carol.page, ['hello', 'hi alice']);
			await expectChatMessageFromAt(carol.page, 0, 'alice', true);
			await expectChatMessageFromAt(carol.page, 1, 'bob', true);
		});

		test('should save the chat of a room whose saving was turned on while a participant waited to join', async ({
			browser
		}) => {
			const unsaved = await createUnsavedRoom();
			const page = await browser.newPage();
			pages.push(page);
			const roomMemberToken = trackRoomMemberToken(page);

			await openPrejoin(page, unsaved.accessUrl, { name: 'waiting' });
			await updateRoomConfig(unsaved.roomId, { chat: { enabled: true, persist: true } });
			await clickJoinMeeting(page);
			await expect(page.locator('#layout-container')).toBeVisible();
			await toggleChatPanel(page);
			await sendChatMessage(page, 'hello');

			await waitForChatStored(unsaved.roomId, roomMemberToken, ['hello']);
		});

		test('should not show the messages of an earlier meeting in the next one', async ({ browser }) => {
			const alice = await join(browser, accessUrl, 'alice');
			await toggleChatPanel(alice.page);
			await sendChatMessage(alice.page, 'hello');
			await waitForChatStored(roomId, alice.roomMemberToken, ['hello']);

			await endMeeting(roomId);
			await waitForNoActiveMeeting(roomId);

			const bob = await join(browser, accessUrl, 'bob', { history: true });
			await bob.historyLoaded;
			await toggleChatPanel(bob.page);

			await expectChatMessageTexts(bob.page, []);
		});

		test('should load earlier messages, 20 at a time, as the participant scrolls up', async ({ browser }) => {
			test.setTimeout(120_000);
			const texts = Array.from({ length: 30 }, (_, i) => `message-${i + 1}`);
			const alice = await join(browser, accessUrl, 'alice');
			const bob = await join(browser, accessUrl, 'bob');
			await Promise.all([toggleChatPanel(alice.page), toggleChatPanel(bob.page)]);

			for (const text of texts.slice(0, 15)) {
				await sendChatMessage(alice.page, text);
			}

			await waitForChatStored(roomId, alice.roomMemberToken, texts.slice(0, 15));

			for (const text of texts.slice(15)) {
				await sendChatMessage(bob.page, text);
			}

			await waitForChatStored(roomId, bob.roomMemberToken, texts);

			const carol = await join(browser, accessUrl, 'carol', { history: true });
			await carol.historyLoaded;
			await toggleChatPanel(carol.page);
			await expectChatMessageTexts(carol.page, texts.slice(10));

			const anchor = carol.page.getByText('message-11', { exact: true });
			const distanceFromTop = () =>
				anchor.evaluate((element) => {
					const container = element.closest('.messages-container')!;
					return element.getBoundingClientRect().top - container.getBoundingClientRect().top;
				});
			let releasePage!: () => void;
			const pageHeld = new Promise<void>((resolve) => (releasePage = resolve));
			await carol.page.route(/\/chat\/messages\?.*nextPageToken/, async (route) => {
				await pageHeld;
				await route.continue();
			});
			await scrollChatToTop(carol.page);
			await expect(carol.page.locator('#chat-container .loading-earlier')).toHaveText('Loading earlier messages');
			const before = await distanceFromTop();

			releasePage();
			await expectChatMessageTexts(carol.page, texts);
			await expect(carol.page.locator('#chat-container .loading-earlier')).toHaveCount(0);
			await expect.poll(async () => Math.abs((await distanceFromTop()) - before)).toBeLessThanOrEqual(2);
		});

		test('should show the live messages and no error when the history cannot be loaded', async ({ browser }) => {
			let attempts = 0;
			const alice = await join(browser, accessUrl, 'alice');
			const carol = await join(browser, accessUrl, 'carol', {
				before: (page) =>
					page.route(/\/chat\/messages\?/, (route) => {
						attempts++;
						return route.fulfill({
							status: 503,
							contentType: 'application/json',
							body: JSON.stringify({ error: 'Unavailable', message: 'The history cannot be read' })
						});
					})
			});
			await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(carol.page, 1)]);
			await Promise.all([toggleChatPanel(alice.page), toggleChatPanel(carol.page)]);

			await sendChatMessage(alice.page, 'hello');

			await expectChatMessageTexts(carol.page, ['hello']);
			expect(attempts).toBeGreaterThan(0);
			await expect(
				carol.page.locator('.error-page, .disconnected-container, .ov-notification[data-kind="error"]')
			).toHaveCount(0);
		});

		test('should show the messages again when the participant reloads the page during the meeting', async ({
			browser
		}) => {
			const [alice, bob] = await joinPair(browser, accessUrl, ['alice', 'bob']);
			await sendChatMessage(alice.page, 'hello');
			await expectChatMessageTexts(bob.page, ['hello']);
			await sendChatMessage(bob.page, 'hi alice');
			await waitForChatStored(roomId, alice.roomMemberToken, ['hello', 'hi alice']);

			const loaded = waitForChatHistoryResponse(alice.page);
			await reopenPrejoin(alice.page, accessUrl);
			await clickJoinMeeting(alice.page);
			await loaded;
			await toggleChatPanel(alice.page);

			await expectChatMessageTexts(alice.page, ['hello', 'hi alice']);
		});

		test('should show a message sent while the connection was lost once it resumes, without a notice', async ({
			browser
		}) => {
			test.setTimeout(120_000);
			const viewer = await join(browser, accessUrl, 'viewer', { alerts: true });
			const alice = await join(browser, accessUrl, 'alice');
			await Promise.all([waitForRemoteStream(viewer.page, 1), waitForRemoteStream(alice.page, 1)]);
			await toggleChatPanel(alice.page);

			const outage = await cutNetwork(viewer.page);
			await outage.clientResuming;
			await sendChatMessage(alice.page, 'missed you');
			await waitForChatStored(roomId, alice.roomMemberToken, ['missed you']);

			const reloaded = waitForChatHistoryResponse(viewer.page);
			expect(await outage.restore()).toBe('reconnect');
			await reloaded;
			await toggleChatPanel(viewer.page);

			await expectChatMessageTexts(viewer.page, ['missed you']);
			expect(await chatAlerts(viewer.page)).toEqual({ notices: 0, sounds: 0, unread: 0 });
		});

		test('should show a message sent while the connection was lost once it is back after a full reconnect, without a notice', async ({
			browser
		}) => {
			let signalling!: Awaited<ReturnType<typeof tapSignalling>>;
			const viewer = await join(browser, accessUrl, 'viewer', {
				alerts: true,
				before: async (page) => {
					signalling = await tapSignalling(page);
				}
			});
			const alice = await join(browser, accessUrl, 'alice');
			await Promise.all([waitForRemoteStream(viewer.page, 1), waitForRemoteStream(alice.page, 1)]);
			await toggleChatPanel(alice.page);

			const reloaded = waitForChatHistoryResponse(viewer.page);
			await signalling.requestFullReconnect();
			await sendChatMessage(alice.page, 'missed you');
			await waitForChatStored(roomId, alice.roomMemberToken, ['missed you']);
			signalling.completeReconnect();
			await reloaded;
			await toggleChatPanel(viewer.page);

			await expectChatMessageTexts(viewer.page, ['missed you']);
			expect(await chatAlerts(viewer.page)).toEqual({ notices: 0, sounds: 0, unread: 0 });
		});

		test('should show the messages sent before a participant was granted chatRead once they are', async ({
			browser
		}) => {
			const reader = await createRoomMember(roomId, {
				name: 'reader',
				baseRole: MeetRoomMemberRole.SPEAKER,
				customPermissions: { chatRead: false }
			});
			const alice = await join(browser, accessUrl, 'alice');
			const readerJoined = await join(browser, reader.accessUrl, 'reader');
			await expectNoChat(readerJoined.page);
			await toggleChatPanel(alice.page);
			await sendChatMessage(alice.page, 'hello');
			await waitForChatStored(roomId, alice.roomMemberToken, ['hello']);

			await updateRoomMemberPermissions(roomId, reader.memberId, { customPermissions: { chatRead: true } });
			await expectChatAvailable(readerJoined.page);
			await toggleChatPanel(readerJoined.page);

			await expectChatMessageTexts(readerJoined.page, ['hello']);
		});

		test('should show the messages sent before a participant was promoted to a role with chatRead once they are', async ({
			browser
		}) => {
			const chatRoom = await createRoom({
				roles: { speaker: { permissions: { chatRead: false, chatWrite: false } } }
			});
			createdRoomIds.push(chatRoom.roomId);
			const [promoter, promoted] = await Promise.all([
				createRoomMember(chatRoom.roomId, { name: 'Promoter', baseRole: MeetRoomMemberRole.MODERATOR }),
				createRoomMember(chatRoom.roomId, { name: 'Promoted', baseRole: MeetRoomMemberRole.SPEAKER })
			]);
			const promoterPage = await join(browser, promoter.accessUrl, 'Promoter');
			const promotedPage = await join(browser, promoted.accessUrl, 'Promoted');
			await expectNoChat(promotedPage.page);
			await toggleChatPanel(promoterPage.page);
			await sendChatMessage(promoterPage.page, 'hello');
			await waitForChatStored(chatRoom.roomId, promoterPage.roomMemberToken, ['hello']);

			await toggleParticipantsPanel(promoterPage.page);
			await makeParticipantModerator(
				promoterPage.page,
				await getParticipantIdByName(promoterPage.page, 'Promoted')
			);
			await expectChatAvailable(promotedPage.page);
			await toggleChatPanel(promotedPage.page);

			await expectChatMessageTexts(promotedPage.page, ['hello']);
		});

		test('should raise no notice, sound or unread count for the history of a meeting a participant joins', async ({
			browser
		}) => {
			const alice = await join(browser, accessUrl, 'alice');
			await toggleChatPanel(alice.page);
			const texts = ['one', 'two', 'three'];

			for (const text of texts) {
				await sendChatMessage(alice.page, text);
			}

			await waitForChatStored(roomId, alice.roomMemberToken, texts);

			const bob = await join(browser, accessUrl, 'bob', { alerts: true, history: true });
			await bob.historyLoaded;
			await toggleChatPanel(bob.page);
			await expectChatMessageTexts(bob.page, texts);
			expect(await chatAlerts(bob.page)).toEqual({ notices: 0, sounds: 0, unread: 0 });

			await toggleChatPanel(bob.page, 'close');
			await waitForRemoteStream(alice.page, 1);
			await sendChatMessage(alice.page, 'live');
			await expectChatMessageNotification(bob.page);
			expect(await chatAlerts(bob.page)).toMatchObject({ notices: 1, sounds: 1 });
		});

		test('should show an anonymous participant their own saved messages as their own after they reload', async ({
			browser
		}) => {
			const [alice, bob] = await joinPair(browser, accessUrl, ['alice', 'bob']);
			await sendChatMessage(alice.page, 'hello');
			await expectChatMessageTexts(bob.page, ['hello']);
			await waitForChatStored(roomId, alice.roomMemberToken, ['hello']);

			const loaded = waitForChatHistoryResponse(alice.page);
			await reopenPrejoin(alice.page, accessUrl);
			await clickJoinMeeting(alice.page);
			await loaded;
			await toggleChatPanel(alice.page);

			await expectChatMessageTexts(alice.page, ['hello']);
			await expectOwnChatMessageAt(alice.page, 0);
		});

		test('should show an anonymous participant their saved messages as those of another participant when they join again from another browser', async ({
			browser
		}) => {
			const [dave, bob] = await joinPair(browser, accessUrl, ['dave', 'bob']);
			await sendChatMessage(dave.page, 'hello');
			await expectChatMessageTexts(bob.page, ['hello']);
			await waitForChatStored(roomId, bob.roomMemberToken, ['hello']);
			await dave.page.close();

			const again = await join(browser, accessUrl, 'dave', { history: true });
			await again.historyLoaded;
			await toggleChatPanel(again.page);

			await expectChatMessageTexts(again.page, ['hello']);
			await expectChatMessageFromAt(again.page, 0, 'dave', true);
		});

		test('should not show an anonymous participant as their own the saved messages another participant sent from another tab of the same browser', async ({
			browser
		}) => {
			const context = await browser.newContext();
			const davePage = await context.newPage();
			pages.push(davePage);
			const daveToken = trackRoomMemberToken(davePage);
			await openMeeting(davePage, accessUrl, { name: 'dave' });
			await toggleChatPanel(davePage);
			await sendChatMessage(davePage, 'hello');
			await waitForChatStored(roomId, daveToken, ['hello']);

			const erinPage = await context.newPage();
			pages.push(erinPage);
			const historyLoaded = waitForChatHistoryResponse(erinPage);
			await openMeeting(erinPage, accessUrl, { name: 'erin' });
			await historyLoaded;
			await toggleChatPanel(erinPage);

			await expectChatMessageTexts(erinPage, ['hello']);
			await expectChatMessageFromAt(erinPage, 0, 'dave', true);
		});

		test('should label the messages of an anonymous participant in a room that does not save its chat', async ({
			browser
		}) => {
			const unsaved = await createUnsavedRoom();
			const [sara, bob] = await joinPair(browser, unsaved.accessUrl, ['sara', 'bob']);

			await sendChatMessage(sara.page, 'hi');

			await expectChatMessageTexts(bob.page, ['hi']);
			await expectChatMessageFromAt(bob.page, 0, 'sara', true);
		});

		test('should keep the messages of a member removed from the room during the meeting', async ({ browser }) => {
			const diego = await createRoomMember(roomId, { name: 'diego', baseRole: MeetRoomMemberRole.SPEAKER });
			const bob = await join(browser, accessUrl, 'bob');
			const diegoPage = await join(browser, diego.accessUrl, 'diego');
			await Promise.all([waitForRemoteStream(bob.page, 1), waitForRemoteStream(diegoPage.page, 1)]);
			await toggleChatPanel(diegoPage.page);
			await sendChatMessage(diegoPage.page, 'see you');
			await waitForChatStored(roomId, bob.roomMemberToken, ['see you']);

			await deleteRoomMember(roomId, diego.memberId);

			const carol = await join(browser, accessUrl, 'carol', { history: true });
			await carol.historyLoaded;
			await toggleChatPanel(carol.page);

			await expectChatMessageTexts(carol.page, ['see you']);
			await expectChatMessageFromAt(carol.page, 0, 'diego', false);
			await expectFormerMemberLabelAt(carol.page, 0, true);
		});

		test.describe('What people who join see', () => {
			const createHistoryRoom = async (history: MeetChatHistory) => {
				const { room, accessUrl: url } = await createRoomAndGetAnonymousAccessUrl({
					config: { chat: { enabled: true, persist: true, history } }
				});
				createdRoomIds.push(room.roomId);

				return { roomId: room.roomId, accessUrl: url };
			};

			const startNextMeeting = async (room: { roomId: string }) => {
				await endMeeting(room.roomId);
				await waitForNoActiveMeeting(room.roomId);
			};

			/** The history setting only decides what a joiner reads, so a reader of the next meeting reads the stored messages with it on. */
			const waitForNoneRoomChatStored = async (
				browser: Browser,
				room: { roomId: string; accessUrl: string },
				texts: string[]
			) => {
				await startNextMeeting(room);
				await updateRoomConfig(room.roomId, {
					chat: { enabled: true, persist: true, history: MeetChatHistory.ALL_MEETINGS }
				});
				const reader = await join(browser, room.accessUrl, 'reader');
				await waitForChatStored(room.roomId, reader.roomMemberToken, texts);
			};

			test('should show a participant who joins no earlier messages, and say that messages will be saved', async ({
				browser
			}) => {
				const room = await createHistoryRoom(MeetChatHistory.NONE);
				const [alice, bob] = await joinPair(browser, room.accessUrl, ['alice', 'bob']);
				await sendChatMessage(alice.page, 'hello');
				await expectChatMessageTexts(bob.page, ['hello']);

				let historyRequests!: () => number;
				const carol = await join(browser, room.accessUrl, 'carol', {
					before: async (page) => {
						historyRequests = trackChatHistoryRequests(page);
					}
				});
				await Promise.all([waitForRemoteStream(alice.page, 2), waitForRemoteStream(carol.page, 2)]);
				await toggleChatPanel(carol.page);
				await sendChatMessage(alice.page, 'after');

				await expectChatMessageTexts(carol.page, ['after']);
				await expect(carol.page.locator('#chat-container .storage-notice')).toContainText(
					'Messages in this room will be saved'
				);
				expect(historyRequests()).toBe(0);
			});

			test('should say there are no messages yet and nothing about who will see what is written, with none', async ({
				browser
			}) => {
				const room = await createHistoryRoom(MeetChatHistory.NONE);
				const alice = await join(browser, room.accessUrl, 'alice');
				await toggleChatPanel(alice.page);

				await expect(alice.page.locator('#chat-container .empty-title')).toHaveText('No messages yet');
				await expect(alice.page.locator('#chat-container .empty-hint')).toHaveCount(0);
			});

			test('should load no history and show a message sent during a connection loss at most once, with none', async ({
				browser
			}) => {
				test.setTimeout(120_000);
				const room = await createHistoryRoom(MeetChatHistory.NONE);
				let historyRequests!: () => number;
				const viewer = await join(browser, room.accessUrl, 'viewer', {
					before: async (page) => {
						historyRequests = trackChatHistoryRequests(page);
					}
				});
				const alice = await join(browser, room.accessUrl, 'alice');
				await Promise.all([waitForRemoteStream(viewer.page, 1), waitForRemoteStream(alice.page, 1)]);
				await Promise.all([toggleChatPanel(viewer.page), toggleChatPanel(alice.page)]);

				const outage = await cutNetwork(viewer.page);
				await outage.clientResuming;
				await sendChatMessage(alice.page, 'missed you');
				expect(await outage.restore()).toBe('reconnect');
				await waitForRemoteStream(viewer.page, 1);
				await sendChatMessage(alice.page, 'after');

				await expect(viewer.page.locator('.chat-message p', { hasText: 'after' })).toBeVisible();
				const texts = await viewer.page.locator('.chat-message p').allTextContents();
				expect(texts.filter((text) => text === 'missed you').length).toBeLessThanOrEqual(1);
				expect(historyRequests()).toBe(0);
				await waitForNoneRoomChatStored(browser, room, ['missed you', 'after']);
			});

			test('should not show a participant who reloads the page their own earlier messages, with none', async ({
				browser
			}) => {
				const room = await createHistoryRoom(MeetChatHistory.NONE);
				const hasSaved: (() => Promise<void>)[] = [];
				const [alice, bob] = await joinPair(
					browser,
					room.accessUrl,
					['alice', 'bob'],
					async (page) => void hasSaved.push(await trackChatSavedConfirmation(page))
				);
				await sendChatMessage(alice.page, 'hello');
				await expectChatMessageTexts(bob.page, ['hello']);
				await hasSaved[0]();

				const historyRequests = trackChatHistoryRequests(alice.page);
				await reopenPrejoin(alice.page, room.accessUrl);
				await clickJoinMeeting(alice.page);
				await toggleChatPanel(alice.page);
				await waitForRemoteStream(alice.page, 1);
				await sendChatMessage(bob.page, 'after');

				await expectChatMessageTexts(alice.page, ['after']);
				expect(historyRequests()).toBe(0);
				await hasSaved[1]();
				await waitForNoneRoomChatStored(browser, room, ['hello', 'after']);
			});

			test('should show a participant granted chatRead no earlier messages, with none', async ({ browser }) => {
				const room = await createHistoryRoom(MeetChatHistory.NONE);
				const reader = await createRoomMember(room.roomId, {
					name: 'reader',
					baseRole: MeetRoomMemberRole.SPEAKER,
					customPermissions: { chatRead: false }
				});
				const alice = await join(browser, room.accessUrl, 'alice');
				let historyRequests!: () => number;
				const readerJoined = await join(browser, reader.accessUrl, 'reader', {
					before: async (page) => {
						historyRequests = trackChatHistoryRequests(page);
					}
				});
				await expectNoChat(readerJoined.page);
				await toggleChatPanel(alice.page);
				await sendChatMessage(alice.page, 'hello');

				await updateRoomMemberPermissions(room.roomId, reader.memberId, {
					customPermissions: { chatRead: true }
				});
				await expectChatAvailable(readerJoined.page);
				await toggleChatPanel(readerJoined.page);

				await expectChatMessageTexts(readerJoined.page, []);
				expect(historyRequests()).toBe(0);
			});

			for (const [history, expected] of [
				[MeetChatHistory.NONE, ['live']],
				[MeetChatHistory.CURRENT_MEETING, ['pending', 'live']]
			] as const) {
				test(`should show a participant who joins while a message is being saved ${expected.length === 1 ? 'nothing of it' : 'it'}, with ${history}`, async ({
					browser
				}) => {
					const room = await createHistoryRoom(history);
					const alice = await join(browser, room.accessUrl, 'alice', {
						before: ignoreChatSavedConfirmations
					});
					await toggleChatPanel(alice.page);
					await sendChatMessage(alice.page, 'pending');

					const carol = await join(browser, room.accessUrl, 'carol');
					await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(carol.page, 1)]);
					await toggleChatPanel(carol.page);
					await sendChatMessage(alice.page, 'live');

					await expectChatMessageTexts(carol.page, [...expected]);
				});
			}

			test("should show the messages of an earlier meeting above the current meeting's, each under a divider", async ({
				browser
			}) => {
				const room = await createHistoryRoom(MeetChatHistory.ALL_MEETINGS);
				const alice = await join(browser, room.accessUrl, 'alice');
				await toggleChatPanel(alice.page);
				await sendChatMessage(alice.page, 'hello');
				await waitForChatStored(room.roomId, alice.roomMemberToken, ['hello']);
				await startNextMeeting(room);

				const bob = await join(browser, room.accessUrl, 'bob', { history: true });
				await bob.historyLoaded;
				await toggleChatPanel(bob.page);
				await sendChatMessage(bob.page, 'hi');
				await waitForChatStored(room.roomId, bob.roomMemberToken, ['hello', 'hi']);

				const carol = await join(browser, room.accessUrl, 'carol', { history: true });
				await carol.historyLoaded;
				await toggleChatPanel(carol.page);

				await expectChatMessageTexts(carol.page, ['hello', 'hi']);
				await expectMeetingDividers(carol.page, [/^Today \u00b7 \d{2}:\d{2}$/, /^Today \u00b7 \d{2}:\d{2}$/]);
			});

			test('should put the date of an earlier meeting over its messages and "Today" over the current meeting\'s', async ({
				browser
			}) => {
				const room = await createHistoryRoom(MeetChatHistory.ALL_MEETINGS);
				const alice = await join(browser, room.accessUrl, 'alice');
				await toggleChatPanel(alice.page);
				await sendChatMessage(alice.page, 'hello');
				await waitForChatStored(room.roomId, alice.roomMemberToken, ['hello']);
				await startNextMeeting(room);
				const bob = await join(browser, room.accessUrl, 'bob', { history: true });
				await bob.historyLoaded;
				await toggleChatPanel(bob.page);
				await sendChatMessage(bob.page, 'hi');
				await waitForChatStored(room.roomId, bob.roomMemberToken, ['hello', 'hi']);

				const fiveDaysAgo = new Date();
				fiveDaysAgo.setDate(fiveDaysAgo.getDate() - 5);
				const date = await bob.page.evaluate(
					(start) =>
						new Intl.DateTimeFormat('en', {
							day: 'numeric',
							month: 'short',
							...(new Date(start).getFullYear() !== new Date().getFullYear() && { year: 'numeric' })
						}).format(start),
					fiveDaysAgo.getTime()
				);
				const carol = await join(browser, room.accessUrl, 'carol', {
					history: true,
					before: (page) =>
						page.route(/\/chat\/messages\?/, async (route) => {
							const response = await route.fetch();
							const body = await response.json();

							for (const item of body.items) {
								if (item.text === 'hello') item.meetingStartDate = fiveDaysAgo.getTime();
							}

							await route.fulfill({ response, json: body });
						})
				});
				await carol.historyLoaded;
				await toggleChatPanel(carol.page);

				await expectChatMessageTexts(carol.page, ['hello', 'hi']);
				await expectMeetingDividers(carol.page, [`Meeting of ${date}`, 'Today']);
			});

			test('should show the messages of a member removed from the room after an earlier meeting as those of a former member', async ({
				browser
			}) => {
				const room = await createHistoryRoom(MeetChatHistory.ALL_MEETINGS);
				const diego = await createRoomMember(room.roomId, {
					name: 'diego',
					baseRole: MeetRoomMemberRole.SPEAKER
				});
				const diegoPage = await join(browser, diego.accessUrl, 'diego');
				await toggleChatPanel(diegoPage.page);
				await sendChatMessage(diegoPage.page, 'figures soon');
				await waitForChatStored(room.roomId, diegoPage.roomMemberToken, ['figures soon']);
				await startNextMeeting(room);
				await deleteRoomMember(room.roomId, diego.memberId);

				const carol = await join(browser, room.accessUrl, 'carol', { history: true });
				await carol.historyLoaded;
				await toggleChatPanel(carol.page);

				await expectChatMessageTexts(carol.page, ['figures soon']);
				await expectChatMessageFromAt(carol.page, 0, 'diego', false);
				await expectFormerMemberLabelAt(carol.page, 0, true);
			});

			test('should show a member who joins a later meeting their own messages of the earlier one as their own', async ({
				browser
			}) => {
				const room = await createHistoryRoom(MeetChatHistory.ALL_MEETINGS);
				const bob = await createRoomMember(room.roomId, { name: 'bob', baseRole: MeetRoomMemberRole.SPEAKER });
				const first = await join(browser, bob.accessUrl, 'bob');
				await toggleChatPanel(first.page);
				await sendChatMessage(first.page, 'hello');
				await waitForChatStored(room.roomId, first.roomMemberToken, ['hello']);
				await startNextMeeting(room);

				const again = await join(browser, bob.accessUrl, 'bob', { history: true });
				await again.historyLoaded;
				await toggleChatPanel(again.page);

				await expectChatMessageTexts(again.page, ['hello']);
				await expectOwnChatMessageAt(again.page, 0);
			});
		});

		test('should show a late joiner of an encrypted room no earlier messages and say that messages are not saved', async ({
			browser
		}) => {
			const e2eeKey = 'chat-history-key';
			const encrypted = await createRoomAndGetAnonymousAccessUrl({ config: { e2ee: { enabled: true } } });
			createdRoomIds.push(encrypted.room.roomId);
			const alice = await join(browser, encrypted.accessUrl, 'alice', { e2eeKey });
			const bob = await join(browser, encrypted.accessUrl, 'bob', { e2eeKey });
			await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(bob.page, 1)]);
			await Promise.all([toggleChatPanel(alice.page), toggleChatPanel(bob.page)]);
			await sendChatMessage(alice.page, 'secret');
			await expectChatMessageTexts(bob.page, ['secret']);

			const carol = await join(browser, encrypted.accessUrl, 'carol', { e2eeKey });
			await toggleChatPanel(carol.page);
			await expect(carol.page.locator('#chat-container .encrypted-notice')).toContainText(
				'They are not saved when it ends'
			);
			await sendChatMessage(alice.page, 'after');

			await expectChatMessageTexts(carol.page, ['after']);
		});

		/** Moves the page clock on in small steps, so the client's waits and retries run without waiting for them. */
		const pollWhileAdvancing = <T>(page: Page, read: () => T | Promise<T>) =>
			expect.poll(
				async () => {
					await page.clock.runFor(1_000);
					return read();
				},
				{ intervals: [100] }
			);

		test.describe('Message dates', () => {
			const clockTime = (date: Date) => date.toTimeString().slice(0, 5);

			test('should show no participant a message dated in the future when its sender clock is ahead', async ({
				browser
			}) => {
				const aheadByTenMinutes = Date.now() + 10 * 60_000;
				const alice = await join(browser, accessUrl, 'alice', {
					before: (page) => page.clock.install({ time: aheadByTenMinutes })
				});
				const bob = await join(browser, accessUrl, 'bob');
				await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(bob.page, 1)]);
				await Promise.all([toggleChatPanel(alice.page), toggleChatPanel(bob.page)]);

				const before = clockTime(new Date());
				await sendChatMessage(alice.page, 'hello');
				await expectChatMessageTexts(bob.page, ['hello']);
				const after = clockTime(new Date());

				for (const { page } of [alice, bob]) {
					await expect(page.locator('.message-time').first()).toHaveText(
						new RegExp(`(${[...new Set([before, after])].join('|')})`)
					);
				}
			});
		});

		test.describe('Saving connection opened at the first message', () => {
			/** Routes the saving connections of a page through `handle`, which gets each one with its number, and counts them. */
			const routeSavingConnections = async (
				page: Page,
				handle: (connection: WebSocketRoute, attempt: number) => void = (connection) =>
					void connection.connectToServer()
			) => {
				let attempts = 0;
				await page.routeWebSocket(CHAT_SAVING_CONNECTION, (connection) => handle(connection, ++attempts));

				return () => attempts;
			};

			/** Joins Alice on a page clock, her saving connections routed through `handle`, and Bob, who reads. */
			const joinAliceOnPageClock = async (
				browser: Browser,
				handle: (connection: WebSocketRoute, attempt: number) => void
			) => {
				let connections!: () => number;
				const alice = await join(browser, accessUrl, 'alice', {
					before: async (page) => {
						await page.clock.install();
						connections = await routeSavingConnections(page, handle);
					}
				});
				const bob = await join(browser, accessUrl, 'bob');
				await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(bob.page, 1)]);
				await Promise.all([toggleChatPanel(alice.page), toggleChatPanel(bob.page)]);

				return { alice, bob, connections };
			};

			const storedTexts = async (participant: Joined) =>
				(await getChatHistory(roomId, await participant.roomMemberToken())).map(({ text }) => text).reverse();

			test('should open no saving connection for a participant who only reads, and one at the first message of the one who writes, kept for the next ones', async ({
				browser
			}) => {
				let aliceConnections!: () => number;
				let bobConnections!: () => number;
				const alice = await join(browser, accessUrl, 'alice', {
					before: async (page) => void (aliceConnections = await routeSavingConnections(page))
				});
				const bob = await join(browser, accessUrl, 'bob', {
					before: async (page) => void (bobConnections = await routeSavingConnections(page))
				});
				await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(bob.page, 1)]);
				await Promise.all([toggleChatPanel(alice.page), toggleChatPanel(bob.page)]);
				expect([aliceConnections(), bobConnections()]).toEqual([0, 0]);

				await sendChatMessage(alice.page, 'first');
				await expectChatMessageTexts(bob.page, ['first']);
				await waitForChatStored(roomId, alice.roomMemberToken, ['first']);
				await sendChatMessage(alice.page, 'second');
				await waitForChatStored(roomId, alice.roomMemberToken, ['first', 'second']);

				expect([aliceConnections(), bobConnections()]).toEqual([1, 0]);
			});

			test('should open the saving connection at the first deletion of a moderator who has sent nothing, and store it', async ({
				browser
			}) => {
				let bobConnections!: () => number;
				const alice = await join(browser, accessUrl, 'alice');
				const bob = await join(browser, accessUrl, 'bob', {
					before: async (page) => void (bobConnections = await routeSavingConnections(page))
				});
				await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(bob.page, 1)]);
				await Promise.all([toggleChatPanel(alice.page), toggleChatPanel(bob.page)]);
				await sendChatMessage(alice.page, 'spam');
				await expectChatMessageTexts(bob.page, ['spam']);
				await waitForChatStored(roomId, alice.roomMemberToken, ['spam']);
				expect(bobConnections()).toBe(0);

				await deleteMessage(bob.page, 'spam');

				await expect.poll(() => bobConnections()).toBe(1);
				await expect
					.poll(async () => (await getChatHistory(roomId, await bob.roomMemberToken())).map((m) => m.text))
					.toEqual(['']);
			});

			test('should open the saving connection at the first reaction of a participant who has sent nothing', async ({
				browser
			}) => {
				const alice = await join(browser, accessUrl, 'alice');
				let bobConnections!: () => number;
				const bob = await join(browser, accessUrl, 'bob', {
					before: async (page) => void (bobConnections = await routeSavingConnections(page))
				});
				await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(bob.page, 1)]);
				await Promise.all([toggleChatPanel(alice.page), toggleChatPanel(bob.page)]);

				await sendChatMessage(alice.page, 'ready?');
				await waitForChatStored(roomId, alice.roomMemberToken, ['ready?']);
				await expectChatMessageTexts(bob.page, ['ready?']);
				expect(bobConnections()).toBe(0);

				await reactToMessage(bob.page, 'ready?', 'thumbs_up');

				await expect
					.poll(async () =>
						(await getChatHistory(roomId, await alice.roomMemberToken())).map(({ reactions }) => reactions)
					)
					.toEqual([
						[{ reaction: 'thumbs_up', participants: [expect.objectContaining({ participantName: 'bob' })] }]
					]);
				expect(bobConnections()).toBe(1);
			});

			test('should open the saving connection at the first edit of a participant who has sent nothing in the meeting', async ({
				browser
			}) => {
				const { room } = await createRoomAndGetAnonymousAccessUrl({
					config: { chat: { enabled: true, persist: true, history: MeetChatHistory.ALL_MEETINGS } }
				});
				createdRoomIds.push(room.roomId);
				const member = await createRoomMember(room.roomId, {
					name: 'bob',
					baseRole: MeetRoomMemberRole.SPEAKER
				});
				const first = await join(browser, member.accessUrl, 'bob');
				await toggleChatPanel(first.page);
				await sendChatMessage(first.page, 'figures soon');
				await waitForChatStored(room.roomId, first.roomMemberToken, ['figures soon']);
				await endMeeting(room.roomId);
				await waitForNoActiveMeeting(room.roomId);
				let bobConnections!: () => number;
				const bob = await join(browser, member.accessUrl, 'bob', {
					history: true,
					before: async (page) => void (bobConnections = await routeSavingConnections(page))
				});
				await bob.historyLoaded;
				await toggleChatPanel(bob.page);
				await expectChatMessageTexts(bob.page, ['figures soon']);
				expect(bobConnections()).toBe(0);

				await startEditingFromMenu(bob.page, 'figures soon');
				await submitInputWithEnter(bob.page, 'figures on Monday');

				await waitForChatStored(room.roomId, bob.roomMemberToken, ['figures on Monday']);
				expect(bobConnections()).toBe(1);
			});

			test('should open another connection and store the message once when the first one opens and never answers', async ({
				browser
			}) => {
				const { alice, connections } = await joinAliceOnPageClock(browser, (connection, attempt) => {
					if (attempt > 1) void connection.connectToServer();
				});

				await sendChatMessage(alice.page, 'hello');

				await pollWhileAdvancing(alice.page, () => storedTexts(alice)).toEqual(['hello']);
				expect(connections()).toBe(2);
			});

			test('should open another connection and store the message once when the first one never confirms it', async ({
				browser
			}) => {
				const { alice, connections } = await joinAliceOnPageClock(browser, (connection, attempt) => {
					connection.connectToServer();

					if (attempt === 1) connection.onMessage(() => undefined);
				});

				await sendChatMessage(alice.page, 'are you there');

				await pollWhileAdvancing(alice.page, () => storedTexts(alice)).toEqual(['are you there']);
				expect(connections()).toBe(2);
			});
		});

		test.describe('Saving connection that cannot open', () => {
			/** A participant whose network refuses the saving connection until the test lets it through. */
			const joinBehindBlockedNetwork = async (browser: Browser) => {
				let blocked = true;
				const warnings: string[] = [];
				const alice = await join(browser, accessUrl, 'alice', {
					before: async (page) => {
						await page.clock.install();
						page.on('console', (message) => {
							if (message.type() === 'warning') warnings.push(message.text());
						});
						await page.routeWebSocket(CHAT_SAVING_CONNECTION, (connection) => {
							if (blocked) void connection.close({ code: 1011 });
							else connection.connectToServer();
						});
					}
				});
				const bob = await join(browser, accessUrl, 'bob');
				await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(bob.page, 1)]);
				await Promise.all([toggleChatPanel(alice.page), toggleChatPanel(bob.page)]);

				return { alice, bob, warnings, unblock: () => (blocked = false) };
			};

			test('should show the message to the others at once and warn in the console, saving nothing, when the network blocks the connection', async ({
				browser
			}) => {
				const { alice, bob, warnings } = await joinBehindBlockedNetwork(browser);

				await sendChatMessage(alice.page, 'hello');

				await expectChatMessageTexts(bob.page, ['hello']);
				await pollWhileAdvancing(
					alice.page,
					() => warnings.filter((text) => text.includes('/internal-api/v1/ws')).length
				).toBe(1);
				await expect(alice.page.locator('.ov-notification')).toHaveCount(0);
				expect(await getChatHistory(roomId, await alice.roomMemberToken())).toEqual([]);
			});

			test('should store the message once when the network lets the connection open later', async ({
				browser
			}) => {
				const { alice, bob, unblock } = await joinBehindBlockedNetwork(browser);
				await sendChatMessage(alice.page, 'hello');
				await expectChatMessageTexts(bob.page, ['hello']);

				unblock();

				const token = await alice.roomMemberToken();
				await pollWhileAdvancing(alice.page, async () =>
					(await getChatHistory(roomId, token)).map(({ text }) => text)
				).toEqual(['hello']);
			});
		});

		test('should show none of the messages of one room in a meeting of another room entered in the same tab', async ({
			browser
		}) => {
			const [alice, bob] = await joinPair(browser, accessUrl, ['alice', 'bob']);
			await sendChatMessage(alice.page, 'from A');
			await expectChatMessageTexts(bob.page, ['from A']);
			await sendChatMessage(bob.page, 'to A');
			await expectChatMessageTexts(alice.page, ['from A', 'to A']);
			await waitForChatStored(roomId, alice.roomMemberToken, ['from A', 'to A']);
			await leaveMeeting(alice.page);

			const other = await createRoomAndGetAnonymousAccessUrl();
			createdRoomIds.push(other.room.roomId);
			const loaded = waitForChatHistoryResponse(alice.page);
			await openMeeting(alice.page, other.accessUrl, { name: 'alice' });
			await loaded;

			await expectNoUnreadChatMessages(alice.page);
			await toggleChatPanel(alice.page);
			await expectChatMessageTexts(alice.page, []);
		});
	});
	test.describe('Actions and reactions', () => {
		const pages: Page[] = [];

		test.afterEach(async () => {
			await Promise.all(pages.splice(0).map((page) => page.close().catch(() => undefined)));
		});

		type Joined = {
			page: Page;
			roomMemberToken: () => Promise<string>;
			liveKit: ReturnType<typeof trackLiveKitConnection>;
		};

		/** Opens the meeting in a browser of its own, with the chat panel open, and follows what the page connects with. */
		const join = async (
			browser: Browser,
			url: string,
			name: string,
			options: {
				e2eeKey?: string;
				alerts?: boolean;
				chat?: boolean;
				context?: Parameters<Browser['newPage']>[0];
				before?: (page: Page) => Promise<unknown>;
			} = {}
		): Promise<Joined> => {
			const page = await browser.newPage(options.context);
			pages.push(page);
			const roomMemberToken = trackRoomMemberToken(page);
			const liveKit = trackLiveKitConnection(page);

			if (options.alerts) await recordChatAlerts(page);

			await options.before?.(page);
			await openMeeting(page, url, { name, e2eeKey: options.e2eeKey });

			if (options.chat !== false) await toggleChatPanel(page);

			return { page, roomMemberToken, liveKit };
		};

		/** A room whose anonymous participants hold chatRead and chatWrite but not chatAdmin. */
		const createSpeakerRoom = async () => {
			const { room, accessUrl: url } = await createRoomAndGetAnonymousAccessUrl({}, 'speaker');
			createdRoomIds.push(room.roomId);
			return { roomId: room.roomId, accessUrl: url, moderatorUrl: room.access.anonymous.moderator.url };
		};

		/** Alice and Bob in the meeting, Alice having sent `ready?`, which both show. */
		const joinPairWithMessage = async (
			browser: Browser,
			url = accessUrl,
			options: Parameters<typeof join>[3] = {}
		) => {
			const alice = await join(browser, url, 'alice', options);
			const bob = await join(browser, url, 'bob', options);
			await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(bob.page, 1)]);
			await sendChatMessage(alice.page, 'ready?');
			await expectChatMessageTexts(bob.page, ['ready?']);

			return { alice, bob };
		};

		/** Waits until the server holds exactly these reactions on the message, as a participant reads the history. */
		const waitForStoredReactions = async (
			participant: Joined,
			text: string,
			expected: { reaction: string; identities: number }[]
		) => {
			const token = await participant.roomMemberToken();

			await expect
				.poll(
					async () => {
						const message = (await getChatHistory(roomId, token)).find((stored) => stored.text === text);

						return (message?.reactions ?? []).map(({ reaction, participants }) => ({
							reaction,
							identities: participants.length
						}));
					},
					{ timeout: 45_000 }
				)
				.toEqual(expected);
		};

		const hoverNames = async (page: Page, text: string, reaction: string) => {
			await reactionChip(page, text, reaction).hover();
			return page.locator('.mat-mdc-tooltip-show');
		};

		test.describe('Actions on a message', () => {
			test('should show the bar of another participant message under the pointer, with Reply, the reactions and a menu that offers Reply and Copy', async ({
				browser
			}) => {
				const speakers = await createSpeakerRoom();
				const { bob } = await joinPairWithMessage(browser, speakers.accessUrl);

				await expect(chatActionBar(bob.page, 'ready?')).toBeHidden();

				await chatRow(bob.page, 'ready?').hover();
				await expectActionsOffered(bob.page, 'ready?', true);

				await chatActionBar(bob.page, 'ready?').locator('.more-button').click();
				await expect(chatMenuItems(bob.page)).toHaveText([/Reply/, /Copy/]);
			});

			test('should copy the text of a message to the clipboard from its menu', async ({ browser }) => {
				const alice = await join(browser, accessUrl, 'alice', { context: CLIPBOARD_PERMISSIONS });
				const bob = await join(browser, accessUrl, 'bob');
				await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(bob.page, 1)]);
				await sendChatMessage(bob.page, 'see you at 5');
				await expectChatMessageTexts(alice.page, ['see you at 5']);

				await openMessageMenu(alice.page, 'see you at 5');
				await chatMenuItems(alice.page).filter({ hasText: 'Copy' }).click();

				await expect.poll(() => readClipboard(alice.page)).toBe('see you at 5');
			});

			test('should offer only Copy to a participant who cannot write in the chat', async ({ browser }) => {
				const reader = await createRoomMember(roomId, {
					name: 'reader',
					baseRole: MeetRoomMemberRole.SPEAKER,
					customPermissions: { chatWrite: false }
				});
				const alice = await join(browser, accessUrl, 'alice');
				const readerJoined = await join(browser, reader.accessUrl, 'reader');
				await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(readerJoined.page, 1)]);
				await sendChatMessage(alice.page, 'ready?');
				await expectChatMessageTexts(readerJoined.page, ['ready?']);

				await chatRow(readerJoined.page, 'ready?').hover();
				await expectActionsOffered(readerJoined.page, 'ready?', false);
				await chatActionBar(readerJoined.page, 'ready?').locator('.more-button').click();

				await expect(chatMenuItems(readerJoined.page)).toHaveCount(1);
				await expect(chatMenuItems(readerJoined.page).first()).toContainText('Copy');
			});

			test('should offer only Copy on a system message', async ({ browser }) => {
				const alice = await join(browser, accessUrl, 'alice');
				await sendChatSystemMessage(roomId, 'The session ends in 5 minutes');
				await expectSystemChatMessage(alice.page, 'The session ends in 5 minutes');

				await chatRow(alice.page, 'The session ends in 5 minutes').hover();
				await expectActionsOffered(alice.page, 'The session ends in 5 minutes', false);
				await chatActionBar(alice.page, 'The session ends in 5 minutes').locator('.more-button').click();

				await expect(chatMenuItems(alice.page)).toHaveCount(1);
				await expect(chatMenuItems(alice.page).first()).toContainText('Copy');
			});

			test('should offer no actions on the notice of a different key, to the pointer or to a long press', async ({
				browser
			}) => {
				const e2eeKey = 'actions-key';
				const encrypted = await createRoomAndGetAnonymousAccessUrl({ config: { e2ee: { enabled: true } } });
				createdRoomIds.push(encrypted.room.roomId);
				const alice = await join(browser, encrypted.accessUrl, 'alice', { e2eeKey });
				await join(browser, encrypted.accessUrl, 'carol', { e2eeKey: 'another-key' });
				const notice = alice.page.locator('#chat-container .chat-notice');
				await expect(notice).toHaveCount(1);

				await notice.hover();
				await notice.dispatchEvent('pointerdown', { pointerType: 'touch' });
				await alice.page.waitForTimeout(800);

				await expect(alice.page.locator('#chat-container .actions:visible')).toHaveCount(0);
				await expect(notice.locator('xpath=ancestor::ov-chat-message-actions')).toHaveCount(0);
			});

			test('should show the bar of a message a participant long-presses on a touch screen', async ({
				browser
			}) => {
				const { bob } = await joinPairWithMessage(browser, accessUrl, { context: { hasTouch: true } });
				const row = chatRow(bob.page, 'ready?');
				const box = (await row.boundingBox())!;
				const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
				const touch = await bob.page.context().newCDPSession(bob.page);

				await expect(chatActionBar(bob.page, 'ready?')).toBeHidden();

				await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
				await expectActionsOffered(bob.page, 'ready?', true);
				await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
				await expectActionsOffered(bob.page, 'ready?', true);
			});

			test('should close the reactions of a message with Escape and keep the chat open', async ({ browser }) => {
				const { bob } = await joinPairWithMessage(browser);

				await chatRow(bob.page, 'ready?').hover();
				await chatActionBar(bob.page, 'ready?').locator('.react-button').click();
				await expect(chatRow(bob.page, 'ready?').locator('.picker')).toBeVisible();

				await bob.page.keyboard.press('Escape');

				await expect(chatRow(bob.page, 'ready?').locator('.picker')).toHaveCount(0);
				await expect(bob.page.locator('#chat-container')).toBeVisible();
			});

			test('should make the list one Tab stop, move between its messages with the arrow keys and show the bar only to the keyboard', async ({
				browser
			}) => {
				const alice = await join(browser, accessUrl, 'alice');
				const bob = await join(browser, accessUrl, 'bob');
				await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(bob.page, 1)]);
				await sendChatMessage(bob.page, 'first');
				await sendChatMessage(bob.page, 'second');
				await expectChatMessageTexts(alice.page, ['first', 'second']);

				await alice.page.locator('#chat-input').focus();
				await alice.page.keyboard.press('Shift+Tab');
				await expect(chatRow(alice.page, 'second')).toBeFocused();
				await expect(chatActionBar(alice.page, 'second')).toBeVisible();
				await expect(chatRow(alice.page, 'first')).toHaveAttribute('tabindex', '-1');

				await alice.page.keyboard.press('ArrowUp');
				await expect(chatRow(alice.page, 'first')).toBeFocused();
				await expect(chatRow(alice.page, 'first')).toHaveAttribute('tabindex', '0');
				await expect(chatRow(alice.page, 'second')).toHaveAttribute('tabindex', '-1');

				await alice.page.keyboard.press('Tab');
				await expect(chatActionBar(alice.page, 'first').locator('.reply-button')).toBeFocused();
				await alice.page.keyboard.press('Tab');
				await expect(chatActionBar(alice.page, 'first').locator('.react-button')).toBeFocused();
				await alice.page.keyboard.press('Tab');
				await expect(chatActionBar(alice.page, 'first').locator('.more-button')).toBeFocused();
				await alice.page.keyboard.press('Tab');
				await expect(alice.page.locator('#chat-input')).toBeFocused();

				await chatRow(alice.page, 'second').click({ position: { x: 4, y: 4 } });
				await alice.page.mouse.move(0, 0);
				await expect(chatRow(alice.page, 'second')).toBeFocused();
				await expect(chatActionBar(alice.page, 'second')).toBeHidden();
			});

			test('should open the menu of a message from the keyboard and choose Copy with it', async ({ browser }) => {
				const alice = await join(browser, accessUrl, 'alice', { context: CLIPBOARD_PERMISSIONS });
				const bob = await join(browser, accessUrl, 'bob');
				await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(bob.page, 1)]);
				await sendChatMessage(bob.page, 'see you at 5');
				await expectChatMessageTexts(alice.page, ['see you at 5']);

				await alice.page.locator('#chat-input').focus();
				await alice.page.keyboard.press('Shift+Tab');
				await expect(chatRow(alice.page, 'see you at 5')).toBeFocused();
				await expect(chatActionBar(alice.page, 'see you at 5')).toBeVisible();

				await alice.page.keyboard.press('Tab');
				await expect(chatActionBar(alice.page, 'see you at 5').locator('.reply-button')).toBeFocused();
				await alice.page.keyboard.press('Tab');
				await expect(chatActionBar(alice.page, 'see you at 5').locator('.react-button')).toBeFocused();
				await alice.page.keyboard.press('Tab');
				await expect(chatActionBar(alice.page, 'see you at 5').locator('.more-button')).toBeFocused();
				await alice.page.keyboard.press('Enter');
				await expect(chatMenuItems(alice.page).first()).toBeFocused();
				await alice.page.keyboard.press('ArrowDown');
				await expect(chatMenuItems(alice.page).filter({ hasText: 'Copy' })).toBeFocused();
				await alice.page.keyboard.press('Enter');

				await expect.poll(() => readClipboard(alice.page)).toBe('see you at 5');
			});
		});

		test.describe('Reacting to a message', () => {
			test('should show a reaction with its count under the message to everyone', async ({ browser }) => {
				const { alice, bob } = await joinPairWithMessage(browser);

				await reactToMessage(bob.page, 'ready?', 'thumbs_up');

				await expectReactionCount(alice.page, 'ready?', 'thumbs_up', 1);
				await expectReactionCount(bob.page, 'ready?', 'thumbs_up', 1);
			});

			test('should add the reaction of a participant who uses one already under the message', async ({
				browser
			}) => {
				const { alice, bob } = await joinPairWithMessage(browser);
				const carol = await join(browser, accessUrl, 'carol');
				await waitForRemoteStream(carol.page, 2);
				await reactToMessage(bob.page, 'ready?', 'thumbs_up');
				await expectReactionCount(carol.page, 'ready?', 'thumbs_up', 1);

				await reactionChip(carol.page, 'ready?', 'thumbs_up').click();

				for (const { page } of [alice, bob, carol]) {
					await expectReactionCount(page, 'ready?', 'thumbs_up', 2);
				}
			});

			test('should remove the own reaction of a participant who uses it again under the message', async ({
				browser
			}) => {
				const { alice, bob } = await joinPairWithMessage(browser);
				await reactToMessage(alice.page, 'ready?', 'thumbs_up');
				await reactToMessage(bob.page, 'ready?', 'thumbs_up');
				await expectReactionCount(alice.page, 'ready?', 'thumbs_up', 2);
				await expect(reactionChip(bob.page, 'ready?', 'thumbs_up')).toHaveClass(/mine/);

				await reactionChip(bob.page, 'ready?', 'thumbs_up').click();

				await expectReactionCount(alice.page, 'ready?', 'thumbs_up', 1);
				await expectReactionCount(bob.page, 'ready?', 'thumbs_up', 1);
				await expect(reactionChip(bob.page, 'ready?', 'thumbs_up')).not.toHaveClass(/mine/);
			});

			test('should keep one reaction of each kind per participant', async ({ browser }) => {
				const { alice, bob } = await joinPairWithMessage(browser);
				await reactToMessage(bob.page, 'ready?', 'thumbs_up');

				await reactToMessage(bob.page, 'ready?', 'red_heart');

				await expectReactionCount(alice.page, 'ready?', 'thumbs_up', 1);
				await expectReactionCount(alice.page, 'ready?', 'red_heart', 1);

				await reactToMessage(bob.page, 'ready?', 'thumbs_up');

				await expectReactionCount(alice.page, 'ready?', 'thumbs_up', 0);
				await expectReactionCount(alice.page, 'ready?', 'red_heart', 1);
			});

			test('should show the reaction in a room that does not save its chat', async ({ browser }) => {
				const unsaved = await createUnsavedRoom();
				const { alice, bob } = await joinPairWithMessage(browser, unsaved.accessUrl);

				await reactToMessage(bob.page, 'ready?', 'thumbs_up');

				await expectReactionCount(alice.page, 'ready?', 'thumbs_up', 1);
			});

			test('should show the reaction of a participant without participantSendReaction in a room without meeting reactions', async ({
				browser
			}) => {
				const room = await createRoom({ config: { reactions: { enabled: false } } });
				createdRoomIds.push(room.roomId);
				const [aliceMember, bobMember] = await Promise.all([
					createRoomMember(room.roomId, { name: 'alice', baseRole: MeetRoomMemberRole.SPEAKER }),
					createRoomMember(room.roomId, {
						name: 'bob',
						baseRole: MeetRoomMemberRole.SPEAKER,
						customPermissions: { participantSendReaction: false }
					})
				]);
				const alice = await join(browser, aliceMember.accessUrl, 'alice');
				const bob = await join(browser, bobMember.accessUrl, 'bob');
				await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(bob.page, 1)]);
				await sendChatMessage(alice.page, 'ready?');
				await expectChatMessageTexts(bob.page, ['ready?']);

				await reactToMessage(bob.page, 'ready?', 'thumbs_up');

				await expectReactionCount(alice.page, 'ready?', 'thumbs_up', 1);
			});

			test('should deliver the reaction in an encrypted meeting only to the participants with the same key', async ({
				browser
			}) => {
				const e2eeKey = 'reactions-key';
				const encrypted = await createRoomAndGetAnonymousAccessUrl({ config: { e2ee: { enabled: true } } });
				createdRoomIds.push(encrypted.room.roomId);
				const carolPage = await browser.newPage();
				pages.push(carolPage);
				await recordDataChannelMessages(carolPage);
				const { alice, bob } = await joinPairWithMessage(browser, encrypted.accessUrl, { e2eeKey });
				await openMeeting(carolPage, encrypted.accessUrl, { name: 'carol', e2eeKey: 'another-key' });
				await toggleChatPanel(carolPage);

				const receivedBefore = await receivedDataChannelMessageCount(carolPage);

				await reactToMessage(bob.page, 'ready?', 'thumbs_up');

				await expectReactionCount(alice.page, 'ready?', 'thumbs_up', 1);
				await expect.poll(() => receivedDataChannelMessageCount(carolPage)).toBeGreaterThan(receivedBefore);
				await expect(carolPage.locator('#chat-container .reaction-chip')).toHaveCount(0);
			});

			test('should deliver the reaction of a participant without chatWrite to nobody', async ({ browser }) => {
				const [writerMember, readerMember] = await Promise.all([
					createRoomMember(roomId, { name: 'writer', baseRole: MeetRoomMemberRole.SPEAKER }),
					createRoomMember(roomId, {
						name: 'reader',
						baseRole: MeetRoomMemberRole.SPEAKER,
						customPermissions: { chatWrite: false }
					})
				]);
				const alicePage = await browser.newPage();
				pages.push(alicePage);
				await recordDataChannelMessages(alicePage);
				await openMeeting(alicePage, accessUrl, { name: 'alice' });
				const writer = await join(browser, writerMember.accessUrl, 'writer');
				const reader = await join(browser, readerMember.accessUrl, 'reader');
				await waitForRemoteStream(alicePage, 2);
				const reaction = (messageId: string) =>
					JSON.stringify({ messageId, sender: 'x', reaction: 'thumbs_up', remove: false });

				const reactionStreams = async () =>
					((await receivedDataChannelText(alicePage)).match(/chat\.all\.reaction/g) ?? []).length;

				await sendFromModifiedClient(
					browser,
					await writer.liveKit(),
					'chat.all.reaction',
					reaction('from-writer')
				);
				await expect.poll(reactionStreams).toBe(1);

				await sendFromModifiedClient(
					browser,
					await reader.liveKit(),
					'chat.all.reaction',
					reaction('from-reader')
				);
				await alicePage.waitForTimeout(1_000);

				expect(await reactionStreams()).toBe(1);
			});

			test('should raise no notice, sound, unread count or movement of the list for a reaction', async ({
				browser
			}) => {
				const alice = await join(browser, accessUrl, 'alice', { alerts: true, chat: false });
				const bob = await join(browser, accessUrl, 'bob');
				await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(bob.page, 1)]);
				await toggleChatPanel(alice.page);
				await sendChatMessage(alice.page, 'ready?');
				await expectChatMessageTexts(bob.page, ['ready?']);

				for (let i = 0; i < 25; i++) await sendChatSystemMessage(roomId, `filler-${i}`);

				await expect(bob.page.locator('.system-message')).toHaveCount(25);
				await toggleChatPanel(alice.page, 'close');
				const alerts = await chatAlerts(alice.page);

				await reactToMessage(bob.page, 'ready?', 'thumbs_up');
				await expectReactionCount(bob.page, 'ready?', 'thumbs_up', 1);
				await alice.page.waitForTimeout(1_000);

				expect(await chatAlerts(alice.page)).toEqual(alerts);
				await expectNoChatMessageNotification(alice.page);
				await expectNoUnreadChatMessages(alice.page);

				await toggleChatPanel(alice.page);
				await scrollChatToTop(alice.page);
				await reactToMessage(bob.page, 'ready?', 'red_heart');
				await expectReactionCount(alice.page, 'ready?', 'red_heart', 1);

				expect(await alice.page.locator('.messages-container').evaluate((list) => list.scrollTop)).toBe(0);
				await expect(newChatMessagesButton(alice.page)).toHaveCount(0);
			});
		});

		test.describe('Message ids', () => {
			for (const encrypted of [false, true]) {
				test(`should show nobody the message of a modified client whose id is another participant's, in ${encrypted ? 'an encrypted' : 'a plain'} room`, async ({
					browser
				}) => {
					const e2eeKey = encrypted ? 'message-id-key' : undefined;
					const { room, accessUrl: url } = await createRoomAndGetAnonymousAccessUrl({
						config: encrypted ? { e2ee: { enabled: true } } : { chat: { enabled: true, persist: false } }
					});
					createdRoomIds.push(room.roomId);
					const alice = await join(browser, url, 'alice', { e2eeKey });
					const bob = await join(browser, url, 'bob', { e2eeKey, before: recordDataChannelMessages });
					const mallory = await join(browser, url, 'mallory', { e2eeKey });
					await Promise.all([waitForRemoteStream(alice.page, 2), waitForRemoteStream(bob.page, 2)]);
					await sendChatMessage(alice.page, 'hello');
					await expectChatMessageTexts(bob.page, ['hello']);

					await sendFromModifiedClient(browser, await mallory.liveKit(), 'chat.all.message', 'fake', {
						streamAttributes: {
							[MeetChatStreamAttribute.MESSAGE_ID]: chatMessageIdOf(
								participantIdentityOf(await alice.liveKit()),
								crypto.randomUUID()
							)
						}
					});

					await expect.poll(() => receivedDataChannelText(bob.page)).toContain('fake');
					await sendChatMessage(alice.page, 'after');
					await expectChatMessageTexts(bob.page, ['hello', 'after']);
					await expectChatMessageTexts(alice.page, ['hello', 'after']);
				});
			}
		});

		test.describe('Editing a message', () => {
			const MOVE_ON = 'ready now';

			test('should replace the text of the message for everyone, marked as edited, and keep its place', async ({
				browser
			}) => {
				const { alice, bob } = await joinPairWithMessage(browser);
				await sendChatMessage(bob.page, 'second');
				await expectChatMessageTexts(alice.page, ['ready?', 'second']);

				await startEditingFromMenu(alice.page, 'ready?');
				await expect(chatInput(alice.page)).toHaveValue('ready?');
				await expect(editingBanner(alice.page)).toContainText('Editing message');
				await expect(alice.page.locator('.send-hint')).toContainText('Enter saves');
				await submitInputWithEnter(alice.page, MOVE_ON);

				await expect(editingBanner(alice.page)).toHaveCount(0);
				await expect(chatInput(alice.page)).toHaveValue('');
				await expectChatMessageTexts(alice.page, [MOVE_ON, 'second']);
				await expectChatMessageTexts(bob.page, [MOVE_ON, 'second']);
				await expectEdited(alice.page, MOVE_ON);
				await expectEdited(bob.page, MOVE_ON);
				await expectNotEdited(bob.page, 'second');
			});

			test('should show the time of the edit when the pointer is over "edited"', async ({ browser }) => {
				const { alice, bob } = await joinPairWithMessage(browser);

				await startEditingFromMenu(alice.page, 'ready?');
				await submitInputWithEnter(alice.page, MOVE_ON);
				await expectEdited(bob.page, MOVE_ON);
				await editedMark(bob.page, MOVE_ON).hover();

				await expect(bob.page.locator('.mat-mdc-tooltip')).toHaveText(/^Edited at \d{2}:\d{2}$/);
			});

			test('should cancel with Escape, leaving the text and the mark as they were and the input empty', async ({
				browser
			}) => {
				const { alice, bob } = await joinPairWithMessage(browser);

				await startEditingFromMenu(alice.page, 'ready?');
				await chatInput(alice.page).fill(MOVE_ON);
				await chatInput(alice.page).press('Escape');

				await expect(editingBanner(alice.page)).toHaveCount(0);
				await expect(chatInput(alice.page)).toHaveValue('');
				await expectChatMessageTexts(alice.page, ['ready?']);
				await expectNotEdited(alice.page, 'ready?');
				await alice.page.waitForTimeout(1_000);
				await expectChatMessageTexts(bob.page, ['ready?']);
				await expectNotEdited(bob.page, 'ready?');
			});

			test('should cancel with the close button of the banner', async ({ browser }) => {
				const { alice } = await joinPairWithMessage(browser);

				await startEditingFromMenu(alice.page, 'ready?');
				await editingBanner(alice.page).locator('.composer-banner-close').click();

				await expect(editingBanner(alice.page)).toHaveCount(0);
				await expect(chatInput(alice.page)).toHaveValue('');
			});

			test('should bring back the draft that was in the input when the edit is saved or cancelled', async ({
				browser
			}) => {
				const { alice } = await joinPairWithMessage(browser);
				await chatInput(alice.page).fill('are you');

				await startEditingFromMenu(alice.page, 'ready?');
				await chatInput(alice.page).press('Escape');
				await expect(chatInput(alice.page)).toHaveValue('are you');

				await startEditingFromMenu(alice.page, 'ready?');
				await submitInputWithEnter(alice.page, MOVE_ON);

				await expect(editingBanner(alice.page)).toHaveCount(0);
				await expect(chatInput(alice.page)).toHaveValue('are you');
			});

			test('should save nothing and stay editing when the text is blank', async ({ browser }) => {
				const { alice, bob } = await joinPairWithMessage(browser);

				await startEditingFromMenu(alice.page, 'ready?');
				await submitInputWithEnter(alice.page, '   ');

				await expect(editingBanner(alice.page)).toBeVisible();
				await alice.page.waitForTimeout(1_000);
				await expectChatMessageTexts(bob.page, ['ready?']);
				await expectNotEdited(bob.page, 'ready?');
			});

			test('should close the edit of an unchanged text without marking the message', async ({ browser }) => {
				const { alice, bob } = await joinPairWithMessage(browser);

				await startEditingFromMenu(alice.page, 'ready?');
				await chatInput(alice.page).press('Enter');

				await expect(editingBanner(alice.page)).toHaveCount(0);
				await expectNotEdited(alice.page, 'ready?');
				await alice.page.waitForTimeout(1_000);
				await expectNotEdited(bob.page, 'ready?');
			});

			test('should offer Reply, Edit, Copy and Delete on a message of the participant, and no Edit on the one of another', async ({
				browser
			}) => {
				const { alice, bob } = await joinPairWithMessage(browser);

				await openMessageMenu(alice.page, 'ready?');
				await expect(chatMenuItems(alice.page)).toHaveText([/Reply/, /Edit/, /Copy/, /Delete/]);
				await alice.page.keyboard.press('Escape');

				await openMessageMenu(bob.page, 'ready?');
				await expect(chatMenuItems(bob.page)).toHaveText([/Reply/, /Copy/, /Delete/]);
			});

			test('should keep the reactions of a message when it is edited', async ({ browser }) => {
				const { alice, bob } = await joinPairWithMessage(browser);
				await reactToMessage(bob.page, 'ready?', 'thumbs_up');
				await expectReactionCount(alice.page, 'ready?', 'thumbs_up', 1);

				await startEditingFromMenu(alice.page, 'ready?');
				await submitInputWithEnter(alice.page, MOVE_ON);

				await expectEdited(bob.page, MOVE_ON);
				await expectReactionCount(bob.page, MOVE_ON, 'thumbs_up', 1);
				await expectReactionCount(alice.page, MOVE_ON, 'thumbs_up', 1);
			});

			test('should raise no notice, sound, unread count or movement of the list for an edit', async ({
				browser
			}) => {
				const alice = await join(browser, accessUrl, 'alice');
				const bob = await join(browser, accessUrl, 'bob', { alerts: true });
				await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(bob.page, 1)]);
				await sendChatMessage(alice.page, 'ready?');
				await expectChatMessageTexts(bob.page, ['ready?']);

				for (let i = 0; i < 25; i++) await sendChatSystemMessage(roomId, `filler-${i}`);

				await expect(bob.page.locator('.system-message')).toHaveCount(25);
				await toggleChatPanel(bob.page, 'close');
				const alerts = await chatAlerts(bob.page);

				await startEditingFromMenu(alice.page, 'ready?');
				await submitInputWithEnter(alice.page, MOVE_ON);
				await expectEdited(alice.page, MOVE_ON);
				await bob.page.waitForTimeout(1_000);

				expect(await chatAlerts(bob.page)).toEqual(alerts);
				await expectNoChatMessageNotification(bob.page);
				await expectNoUnreadChatMessages(bob.page);

				await toggleChatPanel(bob.page);
				await scrollChatToTop(bob.page);
				await startEditingFromMenu(alice.page, MOVE_ON);
				await submitInputWithEnter(alice.page, 'ready again');
				await expectEdited(bob.page, 'ready again');

				expect(await bob.page.locator('.messages-container').evaluate((list) => list.scrollTop)).toBe(0);
				await expect(newChatMessagesButton(bob.page)).toHaveCount(0);
			});

			test('should edit a message in a room that does not save its chat, and leave it unedited for a participant whose connection was lost meanwhile', async ({
				browser
			}) => {
				test.setTimeout(120_000);
				const unsaved = await createUnsavedRoom();
				const { alice, bob } = await joinPairWithMessage(browser, unsaved.accessUrl);
				const carol = await join(browser, unsaved.accessUrl, 'carol');
				await waitForRemoteStream(carol.page, 2);
				await expectChatMessageTexts(carol.page, []);
				await sendChatMessage(alice.page, 'second');
				await expectChatMessageTexts(carol.page, ['second']);

				await startEditingFromMenu(alice.page, 'ready?');
				await submitInputWithEnter(alice.page, MOVE_ON);
				await expectEdited(bob.page, MOVE_ON);

				await startEditingFromMenu(alice.page, 'second');
				const outage = await cutNetwork(carol.page);
				await outage.clientResuming;
				await submitInputWithEnter(alice.page, 'second, edited');
				await expectEdited(bob.page, 'second, edited');
				expect(await outage.restore()).toBeDefined();

				await expectChatMessageTexts(carol.page, ['second']);
				await expectNotEdited(carol.page, 'second');
			});

			test('should deliver the edit in an encrypted meeting only to the participants with the same key', async ({
				browser
			}) => {
				const e2eeKey = 'edits-key';
				const encrypted = await createRoomAndGetAnonymousAccessUrl({ config: { e2ee: { enabled: true } } });
				createdRoomIds.push(encrypted.room.roomId);
				const carolPage = await browser.newPage();
				pages.push(carolPage);
				await recordDataChannelMessages(carolPage);
				const { alice, bob } = await joinPairWithMessage(browser, encrypted.accessUrl, { e2eeKey });
				await openMeeting(carolPage, encrypted.accessUrl, { name: 'carol', e2eeKey: 'another-key' });
				await toggleChatPanel(carolPage);
				const receivedBefore = await receivedDataChannelMessageCount(carolPage);

				await startEditingFromMenu(alice.page, 'ready?');
				await submitInputWithEnter(alice.page, MOVE_ON);

				await expectEdited(bob.page, MOVE_ON);
				await expect.poll(() => receivedDataChannelMessageCount(carolPage)).toBeGreaterThan(receivedBefore);
				await expect(carolPage.locator('#chat-container .edited-mark')).toHaveCount(0);
				await expect(carolPage.locator('#chat-container')).not.toContainText(MOVE_ON);
			});

			test('should leave the message as it was when a modified client edits one of another participant', async ({
				browser
			}) => {
				const alice = await join(browser, accessUrl, 'alice');
				const mallory = await join(browser, accessUrl, 'mallory');
				const carolPage = await browser.newPage();
				pages.push(carolPage);
				await recordDataChannelMessages(carolPage);
				await openMeeting(carolPage, accessUrl, { name: 'carol' });
				await toggleChatPanel(carolPage);
				await waitForRemoteStream(carolPage, 2);
				await sendChatMessage(alice.page, 'ready?');
				await waitForChatStored(roomId, alice.roomMemberToken, ['ready?']);
				await expectChatMessageTexts(carolPage, ['ready?']);
				const [{ messageId }] = await getChatHistory(roomId, await alice.roomMemberToken());
				const editStreams = async () =>
					((await receivedDataChannelText(carolPage)).match(/chat\.all\.edit/g) ?? []).length;

				await sendFromModifiedClient(
					browser,
					await mallory.liveKit(),
					'chat.all.edit',
					JSON.stringify({ messageId, text: 'hacked' })
				);

				await expect.poll(editStreams).toBe(1);
				await carolPage.waitForTimeout(1_000);
				await expectChatMessageTexts(carolPage, ['ready?']);
				await expectNotEdited(carolPage, 'ready?');
			});

			test('should deliver the edit of a participant without chatWrite to nobody', async ({ browser }) => {
				const [writerMember, readerMember] = await Promise.all([
					createRoomMember(roomId, { name: 'writer', baseRole: MeetRoomMemberRole.SPEAKER }),
					createRoomMember(roomId, {
						name: 'reader',
						baseRole: MeetRoomMemberRole.SPEAKER,
						customPermissions: { chatWrite: false }
					})
				]);
				const alicePage = await browser.newPage();
				pages.push(alicePage);
				await recordDataChannelMessages(alicePage);
				await openMeeting(alicePage, accessUrl, { name: 'alice' });
				const writer = await join(browser, writerMember.accessUrl, 'writer');
				const reader = await join(browser, readerMember.accessUrl, 'reader');
				await waitForRemoteStream(alicePage, 2);
				const edit = JSON.stringify({ messageId: 'any', text: 'edited' });
				const editStreams = async () =>
					((await receivedDataChannelText(alicePage)).match(/chat\.all\.edit/g) ?? []).length;

				await sendFromModifiedClient(browser, await writer.liveKit(), 'chat.all.edit', edit);
				await expect.poll(editStreams).toBe(1);

				await sendFromModifiedClient(browser, await reader.liveKit(), 'chat.all.edit', edit);
				await alicePage.waitForTimeout(1_000);

				expect(await editStreams()).toBe(1);
			});

			test('should offer no edit and open none with the up arrow on a message of an anonymous participant who joined again from another browser', async ({
				browser
			}) => {
				const speakers = await createSpeakerRoom();
				const dave = await join(browser, speakers.accessUrl, 'dave');
				const bob = await join(browser, speakers.accessUrl, 'bob');
				await Promise.all([waitForRemoteStream(dave.page, 1), waitForRemoteStream(bob.page, 1)]);
				await sendChatMessage(dave.page, 'hello');
				await expectChatMessageTexts(bob.page, ['hello']);
				await waitForChatStored(speakers.roomId, bob.roomMemberToken, ['hello']);
				await dave.page.close();

				const again = await join(browser, speakers.accessUrl, 'dave');
				await expectChatMessageTexts(again.page, ['hello']);
				await openMessageMenu(again.page, 'hello');

				await expect(chatMenuItems(again.page)).toHaveText([/Reply/, /Copy/]);
				await again.page.keyboard.press('Escape');
				await chatInput(again.page).focus();
				await chatInput(again.page).press('ArrowUp');
				await expect(editingBanner(again.page)).toHaveCount(0);
			});

			test('should offer no edit and open none with the up arrow on the messages of an anonymous participant who reloaded the page', async ({
				browser
			}) => {
				const speakers = await createSpeakerRoom();
				const { alice, bob } = await joinPairWithMessage(browser, speakers.accessUrl);
				await waitForChatStored(speakers.roomId, alice.roomMemberToken, ['ready?']);

				const loaded = waitForChatHistoryResponse(alice.page);
				await reopenPrejoin(alice.page, speakers.accessUrl);
				await clickJoinMeeting(alice.page);
				await loaded;
				await toggleChatPanel(alice.page);
				await expectOwnChatMessageAt(alice.page, 0);

				await openMessageMenu(alice.page, 'ready?');
				await expect(chatMenuItems(alice.page)).toHaveText([/Reply/, /Copy/]);
				await alice.page.keyboard.press('Escape');
				await chatInput(alice.page).focus();
				await chatInput(alice.page).press('ArrowUp');

				await expect(editingBanner(alice.page)).toHaveCount(0);
				await expect(chatInput(alice.page)).toHaveValue('');
				await expectChatMessageTexts(bob.page, ['ready?']);
			});

			test('should edit a message of an earlier meeting of a member and show it to who joins after', async ({
				browser
			}) => {
				const { room, accessUrl: roomUrl } = await createRoomAndGetAnonymousAccessUrl({
					config: { chat: { enabled: true, persist: true, history: MeetChatHistory.ALL_MEETINGS } }
				});
				createdRoomIds.push(room.roomId);
				const member = await createRoomMember(room.roomId, {
					name: 'bob',
					baseRole: MeetRoomMemberRole.SPEAKER
				});
				const first = await join(browser, member.accessUrl, 'bob');
				await sendChatMessage(first.page, 'figures soon');
				await waitForChatStored(room.roomId, first.roomMemberToken, ['figures soon']);
				await endMeeting(room.roomId);
				await waitForNoActiveMeeting(room.roomId);

				const again = await join(browser, member.accessUrl, 'bob');
				await expectChatMessageTexts(again.page, ['figures soon']);
				await expectOwnChatMessageAt(again.page, 0);

				await startEditingFromMenu(again.page, 'figures soon');
				await submitInputWithEnter(again.page, 'figures on Monday');
				await expectEdited(again.page, 'figures on Monday');
				await waitForChatStored(room.roomId, again.roomMemberToken, ['figures on Monday']);

				const carol = await join(browser, roomUrl, 'carol');
				await expectChatMessageTexts(carol.page, ['figures on Monday']);
				await expectEdited(carol.page, 'figures on Monday');
			});
		});

		test.describe('Saving edits', () => {
			test('should show a participant who joins later the stored edit, marked as edited', async ({ browser }) => {
				const { alice } = await joinPairWithMessage(browser);
				await waitForChatStored(roomId, alice.roomMemberToken, ['ready?']);
				await startEditingFromMenu(alice.page, 'ready?');
				await submitInputWithEnter(alice.page, 'ready now');
				await waitForChatStored(roomId, alice.roomMemberToken, ['ready now']);

				const carol = await join(browser, accessUrl, 'carol');

				await expectChatMessageTexts(carol.page, ['ready now']);
				await expectEdited(carol.page, 'ready now');
			});

			test('should show a participant who joins while an edit cannot be saved the edited text', async ({
				browser
			}) => {
				const alice = await join(browser, accessUrl, 'alice', {
					before: (page) =>
						page.routeWebSocket(CHAT_SAVING_CONNECTION, (connection) => {
							const server = connection.connectToServer();

							connection.onMessage((message) => {
								if (typeof message === 'string' && message.includes('chat.edit')) return;

								server.send(message);
							});
						})
				});
				const bob = await join(browser, accessUrl, 'bob');
				await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(bob.page, 1)]);
				await sendChatMessage(alice.page, 'ready?');
				await waitForChatStored(roomId, alice.roomMemberToken, ['ready?']);
				await startEditingFromMenu(alice.page, 'ready?');
				await submitInputWithEnter(alice.page, 'ready now');
				await expectEdited(bob.page, 'ready now');

				const carol = await join(browser, accessUrl, 'carol');

				await expectChatMessageTexts(carol.page, ['ready now']);
				await expectEdited(carol.page, 'ready now');
			});

			test('should show a participant whose connection was lost the edit made meanwhile, with no notice', async ({
				browser
			}) => {
				test.setTimeout(120_000);
				const carol = await join(browser, accessUrl, 'carol', { alerts: true });
				const alice = await join(browser, accessUrl, 'alice');
				await Promise.all([waitForRemoteStream(carol.page, 1), waitForRemoteStream(alice.page, 1)]);
				await sendChatMessage(alice.page, 'ready?');
				await expectChatMessageTexts(carol.page, ['ready?']);
				await waitForChatStored(roomId, alice.roomMemberToken, ['ready?']);

				const outage = await cutNetwork(carol.page);
				await outage.clientResuming;
				await startEditingFromMenu(alice.page, 'ready?');
				await submitInputWithEnter(alice.page, 'ready now');
				await waitForChatStored(roomId, alice.roomMemberToken, ['ready now']);

				const reloaded = waitForChatHistoryResponse(carol.page);
				expect(await outage.restore()).toBe('reconnect');
				await reloaded;

				await expectChatMessageTexts(carol.page, ['ready now']);
				await expectEdited(carol.page, 'ready now');
				expect(await chatAlerts(carol.page)).toEqual({ notices: 0, sounds: 0, unread: 0 });
			});
		});

		test.describe('Editing with the up arrow', () => {
			const sendOneAndTwo = async (page: Page, other: Page) => {
				await sendChatMessage(page, 'one');
				await sendChatMessage(page, 'two');
				await expectChatMessageTexts(other, ['ready?', 'one', 'two']);
			};

			test('should edit the newest own message, and the one before with each further press', async ({
				browser
			}) => {
				const { alice, bob } = await joinPairWithMessage(browser);
				await sendOneAndTwo(alice.page, bob.page);

				await chatInput(alice.page).focus();
				await chatInput(alice.page).press('ArrowUp');
				await expect(chatInput(alice.page)).toHaveValue('two');
				await expect(alice.page.locator('.send-hint')).toContainText('Enter saves');

				await chatInput(alice.page).press('ArrowUp');
				await expect(chatInput(alice.page)).toHaveValue('one');
				await chatInput(alice.page).press('ArrowUp');
				await expect(chatInput(alice.page)).toHaveValue('ready?');
				await expect(editingBanner(alice.page)).toBeVisible();
			});

			test('should save the edit opened with the up arrow', async ({ browser }) => {
				const { alice, bob } = await joinPairWithMessage(browser);
				await sendOneAndTwo(alice.page, bob.page);

				await chatInput(alice.page).focus();
				await chatInput(alice.page).press('ArrowUp');
				await submitInputWithEnter(alice.page, 'two, corrected');

				await expectEdited(bob.page, 'two, corrected');
				await expect(editingBanner(alice.page)).toHaveCount(0);
			});

			test('should only move the cursor when the input holds a draft', async ({ browser }) => {
				const { alice } = await joinPairWithMessage(browser);
				await chatInput(alice.page).fill('are you');

				await chatInput(alice.page).press('ArrowUp');

				await expect(editingBanner(alice.page)).toHaveCount(0);
				await expect(chatInput(alice.page)).toHaveValue('are you');
			});

			test('should say in the hint that the up arrow edits the last message while the empty input has the focus', async ({
				browser
			}) => {
				const { alice } = await joinPairWithMessage(browser);

				await chatInput(alice.page).focus();

				await expect(alice.page.locator('.send-hint')).toContainText('edits your last message');

				await chatInput(alice.page).fill('a');

				await expect(alice.page.locator('.send-hint')).not.toContainText('edits your last message');
			});
		});

		test.describe('Who reacted to a message', () => {
			test('should show the names of the participants who reacted when the pointer is over the reaction', async ({
				browser
			}) => {
				const { alice, bob } = await joinPairWithMessage(browser);
				const carol = await join(browser, accessUrl, 'carol');
				await waitForRemoteStream(carol.page, 2);
				await reactToMessage(alice.page, 'ready?', 'clapping_hands');
				await reactToMessage(bob.page, 'ready?', 'clapping_hands');
				await expectReactionCount(carol.page, 'ready?', 'clapping_hands', 2);

				const tooltip = await hoverNames(carol.page, 'ready?', 'clapping_hands');

				await expect(tooltip).toContainText('alice');
				await expect(tooltip).toContainText('bob');
			});

			test('should show the name of a participant who reacted and left to who joins later', async ({
				browser
			}) => {
				const { alice, bob } = await joinPairWithMessage(browser);
				await waitForChatStored(roomId, alice.roomMemberToken, ['ready?']);
				await reactToMessage(bob.page, 'ready?', 'red_heart');
				await waitForStoredReactions(alice, 'ready?', [{ reaction: 'red_heart', identities: 1 }]);
				await leaveMeeting(bob.page);

				const carol = await join(browser, accessUrl, 'carol');
				await expectReactionCount(carol.page, 'ready?', 'red_heart', 1);
				const tooltip = await hoverNames(carol.page, 'ready?', 'red_heart');

				await expect(tooltip).toContainText('bob');
			});
		});

		test.describe('Saving reactions', () => {
			test('should show a participant who joins later the reaction that was stored, and none that was removed', async ({
				browser
			}) => {
				const { alice, bob } = await joinPairWithMessage(browser);
				await waitForChatStored(roomId, alice.roomMemberToken, ['ready?']);
				await reactToMessage(bob.page, 'ready?', 'thumbs_up');
				await reactToMessage(bob.page, 'ready?', 'red_heart');
				await waitForStoredReactions(alice, 'ready?', [
					{ reaction: 'thumbs_up', identities: 1 },
					{ reaction: 'red_heart', identities: 1 }
				]);
				await reactionChip(bob.page, 'ready?', 'red_heart').click();
				await waitForStoredReactions(alice, 'ready?', [{ reaction: 'thumbs_up', identities: 1 }]);

				const carol = await join(browser, accessUrl, 'carol');

				await expectReactionCount(carol.page, 'ready?', 'thumbs_up', 1);
				await expectReactionCount(carol.page, 'ready?', 'red_heart', 0);
			});

			test('should show a participant who joins while a reaction cannot be saved the reaction of the participant who stays', async ({
				browser
			}) => {
				const alice = await join(browser, accessUrl, 'alice');
				const bob = await join(browser, accessUrl, 'bob', {
					before: (page) =>
						page.routeWebSocket(CHAT_SAVING_CONNECTION, (connection) => {
							const server = connection.connectToServer();

							connection.onMessage((message) => {
								if (typeof message === 'string' && message.includes('chat.react')) return;

								server.send(message);
							});
						})
				});
				await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(bob.page, 1)]);
				await sendChatMessage(alice.page, 'ready?');
				await waitForChatStored(roomId, alice.roomMemberToken, ['ready?']);
				await reactToMessage(bob.page, 'ready?', 'thumbs_up');
				await expectReactionCount(alice.page, 'ready?', 'thumbs_up', 1);

				const carol = await join(browser, accessUrl, 'carol');

				await expectReactionCount(carol.page, 'ready?', 'thumbs_up', 1);
				const tooltip = await hoverNames(carol.page, 'ready?', 'thumbs_up');
				await expect(tooltip).toContainText('bob');
			});

			test('should show a participant whose connection was lost the reaction made meanwhile, with no notice', async ({
				browser
			}) => {
				test.setTimeout(120_000);
				const carol = await join(browser, accessUrl, 'carol', { alerts: true });
				const alice = await join(browser, accessUrl, 'alice');
				const bob = await join(browser, accessUrl, 'bob');
				await Promise.all([
					waitForRemoteStream(carol.page, 2),
					waitForRemoteStream(alice.page, 2),
					waitForRemoteStream(bob.page, 2)
				]);
				await sendChatMessage(alice.page, 'ready?');
				await expectChatMessageTexts(carol.page, ['ready?']);
				await waitForChatStored(roomId, alice.roomMemberToken, ['ready?']);
				await expectNoReactions(carol.page, 'ready?');

				const outage = await cutNetwork(carol.page);
				await outage.clientResuming;
				await reactToMessage(bob.page, 'ready?', 'thumbs_up');
				await waitForStoredReactions(alice, 'ready?', [{ reaction: 'thumbs_up', identities: 1 }]);

				const reloaded = waitForChatHistoryResponse(carol.page);
				expect(await outage.restore()).toBe('reconnect');
				await reloaded;

				await expectReactionCount(carol.page, 'ready?', 'thumbs_up', 1);
				expect(await chatAlerts(carol.page)).toEqual({ notices: 0, sounds: 0, unread: 0 });
			});
		});

		test.describe('Deleting a message', () => {
			test('should show a message its author deletes as a line that says so, for everyone, keeping its place and its sender', async ({
				browser
			}) => {
				const { alice, bob } = await joinPairWithMessage(browser);
				await sendChatMessage(bob.page, 'second');
				await expectChatMessageTexts(alice.page, ['ready?', 'second']);

				await deleteFromMenu(alice.page, 'ready?');
				await expect(deleteDialog(alice.page)).toContainText('This cannot be undone.');
				await expect(alice.page.locator('mat-dialog-container')).toHaveCount(0);
				await confirmDeletion(alice.page);

				for (const { page } of [alice, bob]) {
					await expectDeletedLines(page, [DELETED_BY_AUTHOR]);
					await expectChatMessageTexts(page, ['second']);
					await expect(page.locator('#chat-container .message').first()).toContainText(/alice|You/);
				}
			});

			test('should delete nothing when the confirmation is cancelled', async ({ browser }) => {
				const { alice, bob } = await joinPairWithMessage(browser);

				await deleteFromMenu(alice.page, 'ready?');
				await deleteDialog(alice.page).locator('.cancel-button').click();

				await expect(deleteDialog(alice.page)).toHaveCount(0);
				await alice.page.waitForTimeout(1_000);
				await expectChatMessageTexts(alice.page, ['ready?']);
				await expectChatMessageTexts(bob.page, ['ready?']);
				await expect(deletedRows(bob.page)).toHaveCount(0);
			});

			test('should let a moderator delete the message of another participant, shown as deleted by a moderator', async ({
				browser
			}) => {
				const speakers = await createSpeakerRoom();
				const mallory = await join(browser, speakers.accessUrl, 'mallory');
				const moderator = await join(browser, speakers.moderatorUrl, 'moderator');
				await Promise.all([waitForRemoteStream(mallory.page, 1), waitForRemoteStream(moderator.page, 1)]);
				await sendChatMessage(mallory.page, 'spam');
				await expectChatMessageTexts(moderator.page, ['spam']);

				await deleteMessage(moderator.page, 'spam');

				await expectDeletedLines(moderator.page, [DELETED_BY_MODERATOR]);
				await expectDeletedLines(mallory.page, [DELETED_BY_MODERATOR]);
				await expect(mallory.page.locator('#chat-container')).not.toContainText('spam');
			});

			test('should offer a speaker Delete only on their own messages', async ({ browser }) => {
				const speakers = await createSpeakerRoom();
				const { alice, bob } = await joinPairWithMessage(browser, speakers.accessUrl);

				await openMessageMenu(bob.page, 'ready?');
				await expect(chatMenuItems(bob.page)).toHaveText([/Reply/, /Copy/]);
				await bob.page.keyboard.press('Escape');

				await openMessageMenu(alice.page, 'ready?');
				await expect(chatMenuItems(alice.page)).toHaveText([/Reply/, /Edit/, /Copy/, /Delete/]);
			});

			test('should offer only Copy to a participant with chatAdmin and chatWrite off', async ({ browser }) => {
				const member = await createRoomMember(roomId, {
					name: 'reader',
					baseRole: MeetRoomMemberRole.SPEAKER,
					customPermissions: { chatWrite: false, chatAdmin: true }
				});
				const alice = await join(browser, accessUrl, 'alice');
				const reader = await join(browser, member.accessUrl, 'reader');
				await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(reader.page, 1)]);
				await sendChatMessage(alice.page, 'ready?');
				await expectChatMessageTexts(reader.page, ['ready?']);
				await waitForChatStored(roomId, alice.roomMemberToken, ['ready?']);

				await openMessageMenu(reader.page, 'ready?');
				await expect(chatMenuItems(reader.page)).toHaveText([/Copy/]);
			});

			test('should delete a message whose sender left the meeting, shown as deleted by a moderator', async ({
				browser
			}) => {
				const speakers = await createSpeakerRoom();
				const diego = await join(browser, speakers.accessUrl, 'diego');
				const moderator = await join(browser, speakers.moderatorUrl, 'moderator');
				const carol = await join(browser, speakers.accessUrl, 'carol');
				await Promise.all([waitForRemoteStream(diego.page, 2), waitForRemoteStream(moderator.page, 2)]);
				await sendChatMessage(diego.page, 'figures soon');
				await expectChatMessageTexts(carol.page, ['figures soon']);
				await waitForChatStored(speakers.roomId, moderator.roomMemberToken, ['figures soon']);
				await leaveMeeting(diego.page);

				await deleteMessage(moderator.page, 'figures soon');

				await expectDeletedLines(carol.page, [DELETED_BY_MODERATOR]);
				await expectDeletedLines(moderator.page, [DELETED_BY_MODERATOR]);
			});

			test('should let a member delete a message of an earlier meeting, and show it deleted to who joins after', async ({
				browser
			}) => {
				const { room, accessUrl: roomUrl } = await createRoomAndGetAnonymousAccessUrl({
					config: { chat: { enabled: true, persist: true, history: MeetChatHistory.ALL_MEETINGS } }
				});
				createdRoomIds.push(room.roomId);
				const member = await createRoomMember(room.roomId, {
					name: 'bob',
					baseRole: MeetRoomMemberRole.SPEAKER
				});
				const first = await join(browser, member.accessUrl, 'bob');
				await sendChatMessage(first.page, 'old figures');
				await waitForChatStored(room.roomId, first.roomMemberToken, ['old figures']);
				await endMeeting(room.roomId);
				await waitForNoActiveMeeting(room.roomId);

				const again = await join(browser, member.accessUrl, 'bob');
				await expectChatMessageTexts(again.page, ['old figures']);
				await deleteMessage(again.page, 'old figures');
				await expectDeletedLines(again.page, [DELETED_BY_AUTHOR]);

				const carol = await join(browser, roomUrl, 'carol');
				await expectDeletedLines(carol.page, [DELETED_BY_AUTHOR]);
			});

			test('should show a participant who joins later the stored deletion, labelled with its sender', async ({
				browser
			}) => {
				const { alice } = await joinPairWithMessage(browser);
				await waitForChatStored(roomId, alice.roomMemberToken, ['ready?']);
				await deleteMessage(alice.page, 'ready?');
				await expectDeletedLines(alice.page, [DELETED_BY_AUTHOR]);
				await expect
					.poll(async () => (await getChatHistory(roomId, await alice.roomMemberToken()))[0].text)
					.toBe('');

				const carol = await join(browser, accessUrl, 'carol');

				await expectDeletedLines(carol.page, [DELETED_BY_AUTHOR]);
				await expect(deletedRows(carol.page).locator('.participant-name-container p')).toContainText('alice');
				await expect(carol.page.locator('#chat-container')).not.toContainText('ready?');
			});

			test('should show a message the integrator deletes through the REST API as deleted, labelled with its sender', async ({
				browser
			}) => {
				const { alice, bob } = await joinPairWithMessage(browser);
				await waitForChatStored(roomId, alice.roomMemberToken, ['ready?']);
				const [{ messageId }] = await getChatHistory(roomId, await alice.roomMemberToken());

				await deleteChatMessage(roomId, messageId);

				for (const { page } of [alice, bob]) {
					await expectDeletedLines(page, [DELETED_BY_SYSTEM]);
					await expect(page.locator('#chat-container')).not.toContainText('ready?');
				}

				await expect(deletedRows(bob.page).locator('.participant-name-container p')).toContainText('alice');
			});

			test('should show a moderator deletion of an earlier meeting as such to who joins the next one', async ({
				browser
			}) => {
				const { room, accessUrl: moderatorUrl } = await createRoomAndGetAnonymousAccessUrl({
					config: { chat: { enabled: true, persist: true, history: MeetChatHistory.ALL_MEETINGS } }
				});
				createdRoomIds.push(room.roomId);
				const mallory = await createRoomMember(room.roomId, {
					name: 'mallory',
					baseRole: MeetRoomMemberRole.SPEAKER
				});
				const malloryJoined = await join(browser, mallory.accessUrl, 'mallory');
				const moderator = await join(browser, moderatorUrl, 'moderator');
				await waitForRemoteStream(moderator.page, 1);
				await sendChatMessage(malloryJoined.page, 'spam');
				await expectChatMessageTexts(moderator.page, ['spam']);
				await waitForChatStored(room.roomId, moderator.roomMemberToken, ['spam']);
				await deleteMessage(moderator.page, 'spam');
				await expect
					.poll(async () => (await getChatHistory(room.roomId, await moderator.roomMemberToken()))[0].text)
					.toBe('');
				await endMeeting(room.roomId);
				await waitForNoActiveMeeting(room.roomId);

				const next = await join(browser, moderatorUrl, 'carol');

				await expectDeletedLines(next.page, [DELETED_BY_MODERATOR]);
				await expect(deletedRows(next.page).locator('.participant-name-container p')).toContainText('mallory');
			});

			test('should leave the message as it was when a modified client deletes one of another participant', async ({
				browser
			}) => {
				const speakers = await createSpeakerRoom();
				const alice = await join(browser, speakers.accessUrl, 'alice');
				const mallory = await join(browser, speakers.accessUrl, 'mallory');
				const carolPage = await browser.newPage();
				pages.push(carolPage);
				await recordDataChannelMessages(carolPage);
				await openMeeting(carolPage, speakers.accessUrl, { name: 'carol' });
				await toggleChatPanel(carolPage);
				await waitForRemoteStream(carolPage, 2);
				await sendChatMessage(alice.page, 'hello');
				await waitForChatStored(speakers.roomId, alice.roomMemberToken, ['hello']);
				await expectChatMessageTexts(carolPage, ['hello']);
				const [{ messageId, sender }] = await getChatHistory(speakers.roomId, await alice.roomMemberToken());
				const deleteStreams = async () =>
					((await receivedDataChannelText(carolPage)).match(/chat\.all\.delete/g) ?? []).length;

				await sendFromModifiedClient(
					browser,
					await mallory.liveKit(),
					'chat.all.delete',
					JSON.stringify({ messageId, sender: sender.participantIdentity })
				);

				await expect.poll(deleteStreams).toBe(1);
				await carolPage.waitForTimeout(1_000);
				await expectChatMessageTexts(carolPage, ['hello']);
				await expectChatMessageTexts(alice.page, ['hello']);
			});

			test('should offer Delete on another participant message once the member is granted chatAdmin, without rejoining', async ({
				browser
			}) => {
				const member = await createRoomMember(roomId, { name: 'sam', baseRole: MeetRoomMemberRole.SPEAKER });
				const alice = await join(browser, accessUrl, 'alice');
				const sam = await join(browser, member.accessUrl, 'sam');
				await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(sam.page, 1)]);
				await sendChatMessage(alice.page, 'ready?');
				await expectChatMessageTexts(sam.page, ['ready?']);
				await openMessageMenu(sam.page, 'ready?');
				await expect(chatMenuItems(sam.page)).toHaveText([/Reply/, /Copy/]);
				await sam.page.keyboard.press('Escape');

				await updateRoomMemberPermissions(roomId, member.memberId, { customPermissions: { chatAdmin: true } });

				await expect(async () => {
					await openMessageMenu(sam.page, 'ready?');

					try {
						await expect(chatMenuItems(sam.page)).toHaveText([/Reply/, /Copy/, /Delete/], {
							timeout: 1_000
						});
					} catch (error) {
						await sam.page.keyboard.press('Escape');
						await expect(chatMenuItems(sam.page)).toHaveCount(0);
						throw error;
					}
				}).toPass({ timeout: 30_000 });
			});

			test('should deliver the deletion in an encrypted meeting only to the participants with the same key', async ({
				browser
			}) => {
				const e2eeKey = 'deletes-key';
				const encrypted = await createRoomAndGetAnonymousAccessUrl({ config: { e2ee: { enabled: true } } });
				createdRoomIds.push(encrypted.room.roomId);
				const carolPage = await browser.newPage();
				pages.push(carolPage);
				await recordDataChannelMessages(carolPage);
				const { alice, bob } = await joinPairWithMessage(browser, encrypted.accessUrl, { e2eeKey });
				await openMeeting(carolPage, encrypted.accessUrl, { name: 'carol', e2eeKey: 'another-key' });
				await toggleChatPanel(carolPage);
				const receivedBefore = await receivedDataChannelMessageCount(carolPage);

				await deleteMessage(alice.page, 'ready?');

				await expectDeletedLines(bob.page, [DELETED_BY_AUTHOR]);
				await expect.poll(() => receivedDataChannelMessageCount(carolPage)).toBeGreaterThan(receivedBefore);
				await expect(deletedRows(carolPage)).toHaveCount(0);
			});

			test('should drop the reactions of a message when it is deleted', async ({ browser }) => {
				const { alice, bob } = await joinPairWithMessage(browser);
				await reactToMessage(bob.page, 'ready?', 'thumbs_up');
				await expectReactionCount(alice.page, 'ready?', 'thumbs_up', 1);

				await deleteMessage(alice.page, 'ready?');

				for (const { page } of [alice, bob]) {
					await expectDeletedLines(page, [DELETED_BY_AUTHOR]);
					await expect(page.locator('#chat-container .reaction-chip')).toHaveCount(0);
				}
			});

			test('should offer no actions on a deleted message, to the pointer, a long press or the keyboard', async ({
				browser
			}) => {
				const { alice, bob } = await joinPairWithMessage(browser);
				await deleteMessage(alice.page, 'ready?');
				await expectDeletedLines(bob.page, [DELETED_BY_AUTHOR]);

				await deletedRows(bob.page).hover();
				await expect(bob.page.locator('#chat-container .actions')).toHaveCount(0);

				await deletedRows(bob.page).dispatchEvent('pointerdown', { pointerType: 'touch' });
				await bob.page.waitForTimeout(800);
				await expect(bob.page.locator('#chat-container .actions')).toHaveCount(0);

				await chatInput(bob.page).focus();
				await bob.page.keyboard.press('Shift+Tab');
				await expect(deletedRows(bob.page)).toBeFocused();
				await expect(bob.page.locator('#chat-container .actions')).toHaveCount(0);
			});

			test('should close the notice of an unread message that is deleted and take it off the unread count', async ({
				browser
			}) => {
				const alice = await join(browser, accessUrl, 'alice');
				const bob = await join(browser, accessUrl, 'bob', { chat: false });
				await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(bob.page, 1)]);
				await toggleChatPanel(alice.page);
				await sendChatMessage(alice.page, 'first');
				await sendChatMessage(alice.page, 'second');
				await expectUnreadChatMessages(bob.page, 2);
				await expectChatMessageNotification(bob.page);

				await deleteMessage(alice.page, 'second');

				await expectUnreadChatMessages(bob.page, 1);
				await expectNoChatMessageNotification(bob.page);
			});

			test('should lower the count of the new-messages button, without moving the list, when one of them is deleted', async ({
				browser
			}) => {
				const sender = await join(browser, accessUrl, 'sender');
				const receiver = await join(browser, accessUrl, 'receiver');
				await Promise.all([waitForRemoteStream(sender.page, 1), waitForRemoteStream(receiver.page, 1)]);

				for (let i = 0; i < 45; i++) await sendChatMessage(sender.page, `seed-message-${i}`);

				await expectChatMessageCount(receiver.page, 45);
				await scrollChatToTop(receiver.page);
				await sendChatMessage(sender.page, 'newest-message-1');
				await sendChatMessage(sender.page, 'newest-message-2');
				await expect(newChatMessagesButton(receiver.page)).toHaveText(/2 new messages/);

				await deleteMessage(sender.page, 'newest-message-1');

				await expect(newChatMessagesButton(receiver.page)).toHaveText(/^\s*1 new message\s/);
				expect(await receiver.page.locator('.messages-container').evaluate((list) => list.scrollTop)).toBe(0);
			});

			test('should show a deleted message in a room that does not save its chat, and keep the text for who was away meanwhile', async ({
				browser
			}) => {
				test.setTimeout(120_000);
				const unsaved = await createUnsavedRoom();
				const carol = await join(browser, unsaved.accessUrl, 'carol');
				const alice = await join(browser, unsaved.accessUrl, 'alice');
				const bob = await join(browser, unsaved.accessUrl, 'bob');
				await Promise.all([waitForRemoteStream(alice.page, 2), waitForRemoteStream(carol.page, 2)]);
				await sendChatMessage(alice.page, 'wrong room');
				await expectChatMessageTexts(carol.page, ['wrong room']);
				await sendChatMessage(alice.page, 'other');
				await expectChatMessageTexts(bob.page, ['wrong room', 'other']);

				const outage = await cutNetwork(carol.page);
				await outage.clientResuming;
				await deleteMessage(alice.page, 'wrong room');
				await expectDeletedLines(bob.page, [DELETED_BY_AUTHOR]);
				expect(await outage.restore()).toBeDefined();

				await expectChatMessageTexts(carol.page, ['wrong room', 'other']);
				await expect(deletedRows(carol.page)).toHaveCount(0);
			});

			test('should close the edit of a message a moderator deletes, bringing the draft back', async ({
				browser
			}) => {
				const { alice, bob } = await joinPairWithMessage(browser);
				await chatInput(alice.page).fill('hello');
				await startEditingFromMenu(alice.page, 'ready?');

				await deleteMessage(bob.page, 'ready?');

				await expectDeletedLines(alice.page, [DELETED_BY_MODERATOR]);
				await expect(editingBanner(alice.page)).toHaveCount(0);
				await expect(chatInput(alice.page)).toHaveValue('hello');
			});

			test('should drop a reaction that reaches a participant after the deletion', async ({ browser }) => {
				const speakers = await createSpeakerRoom();
				const { alice, bob } = await joinPairWithMessage(browser, speakers.accessUrl);
				const carol = await join(browser, speakers.accessUrl, 'carol');
				await waitForChatStored(speakers.roomId, alice.roomMemberToken, ['ready?']);
				const [{ messageId, sender }] = await getChatHistory(speakers.roomId, await alice.roomMemberToken());
				await deleteMessage(alice.page, 'ready?');
				await expectDeletedLines(bob.page, [DELETED_BY_AUTHOR]);

				await sendFromModifiedClient(
					browser,
					await carol.liveKit(),
					'chat.all.reaction',
					JSON.stringify({
						messageId,
						sender: sender.participantIdentity,
						reaction: 'thumbs_up',
						remove: false
					})
				);
				await bob.page.waitForTimeout(1_000);

				await expectDeletedLines(bob.page, [DELETED_BY_AUTHOR]);
				await expect(bob.page.locator('#chat-container .reaction-chip')).toHaveCount(0);
			});

			test('should show a deleted message with no reaction to a participant whose own reaction was not confirmed when their connection came back', async ({
				browser
			}) => {
				test.setTimeout(120_000);
				const alice = await join(browser, accessUrl, 'alice');
				const bob = await join(browser, accessUrl, 'bob', {
					before: (page) =>
						page.routeWebSocket(CHAT_SAVING_CONNECTION, (connection) => {
							const server = connection.connectToServer();

							connection.onMessage((message) => {
								if (typeof message === 'string' && message.includes('chat.react')) return;

								server.send(message);
							});
						})
				});
				await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(bob.page, 1)]);
				await sendChatMessage(alice.page, 'ready?');
				await waitForChatStored(roomId, alice.roomMemberToken, ['ready?']);
				await reactToMessage(bob.page, 'ready?', 'thumbs_up');
				await expectReactionCount(alice.page, 'ready?', 'thumbs_up', 1);

				await deleteMessage(alice.page, 'ready?');
				const outage = await cutNetwork(bob.page);
				await outage.clientResuming;
				await outage.restore();

				await expectDeletedLines(bob.page, [DELETED_BY_AUTHOR]);
				await expect(bob.page.locator('#chat-container .reaction-chip')).toHaveCount(0);
			});

			test('should show a participant whose connection was lost the deletion made meanwhile, with no notice', async ({
				browser
			}) => {
				test.setTimeout(120_000);
				const carol = await join(browser, accessUrl, 'carol', { alerts: true });
				const alice = await join(browser, accessUrl, 'alice');
				await Promise.all([waitForRemoteStream(carol.page, 1), waitForRemoteStream(alice.page, 1)]);
				await sendChatMessage(alice.page, 'wrong room');
				await expectChatMessageTexts(carol.page, ['wrong room']);
				await waitForChatStored(roomId, alice.roomMemberToken, ['wrong room']);

				const outage = await cutNetwork(carol.page);
				await outage.clientResuming;
				await deleteMessage(alice.page, 'wrong room');
				await expect
					.poll(async () => (await getChatHistory(roomId, await alice.roomMemberToken()))[0].text)
					.toBe('');

				const reloaded = waitForChatHistoryResponse(carol.page);
				expect(await outage.restore()).toBe('reconnect');
				await reloaded;

				await expectDeletedLines(carol.page, [DELETED_BY_AUTHOR]);
				expect(await chatAlerts(carol.page)).toEqual({ notices: 0, sounds: 0, unread: 0 });
			});
		});

		test.describe('Replying to a message', () => {
			const QUESTION = 'shall we meet on Monday?';

			/** Alice and Bob in the meeting, Alice having sent the question, which both show. */
			const joinPairAsking = async (browser: Browser, url = accessUrl) => {
				const alice = await join(browser, url, 'alice');
				const bob = await join(browser, url, 'bob');
				await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(bob.page, 1)]);
				await sendChatMessage(alice.page, QUESTION);
				await expectChatMessageTexts(bob.page, [QUESTION]);

				return { alice, bob };
			};

			const replyFromBar = async (page: Page, original: string, text: string) => {
				await startReplyingFromBar(page, original);
				await submitInputWithEnter(page, text);
			};

			/** Sends `texts` one by one from `participant` and waits until the server holds all of `stored`. */
			const sendAndWaitStored = async (participant: Joined, texts: string[], stored: string[]) => {
				for (const text of texts) await sendChatMessage(participant.page, text);

				await waitForChatStored(roomId, participant.roomMemberToken, stored);
			};

			test('should show every participant the reply with a quote of the message it answers, and close "Replying to" once sent', async ({
				browser
			}) => {
				const { alice, bob } = await joinPairAsking(browser);

				await startReplyingFromBar(bob.page, QUESTION);
				await expect(replyingBanner(bob.page)).toContainText('Replying to alice');
				await expect(replyingBanner(bob.page)).toContainText(QUESTION);
				await submitInputWithEnter(bob.page, 'yes, at ten');

				for (const { page } of [alice, bob]) {
					await expectChatMessageTexts(page, [QUESTION, 'yes, at ten']);
					await expectQuoteOf(page, 'yes, at ten', 'alice', QUESTION);
				}

				await expect(replyingBanner(bob.page)).toHaveCount(0);
				await expect(chatInput(bob.page)).toHaveValue('');
			});

			test('should reply to a message of the participant from its menu', async ({ browser }) => {
				const { bob } = await joinPairAsking(browser);
				await sendChatMessage(bob.page, 'my note');
				await expectChatMessageTexts(bob.page, [QUESTION, 'my note']);

				await startReplyingFromMenu(bob.page, 'my note');

				await expect(replyingBanner(bob.page)).toContainText('Replying to bob');
				await expect(replyingBanner(bob.page)).toContainText('my note');
			});

			test('should send a message with no quote once the reply is cancelled with its close button or Escape', async ({
				browser
			}) => {
				const { alice, bob } = await joinPairAsking(browser);

				await startReplyingFromBar(bob.page, QUESTION);
				await replyingBanner(bob.page).locator('.composer-banner-close').click();
				await expect(replyingBanner(bob.page)).toHaveCount(0);

				await startReplyingFromBar(bob.page, QUESTION);
				await chatInput(bob.page).press('Escape');
				await expect(replyingBanner(bob.page)).toHaveCount(0);

				await submitInputWithEnter(bob.page, 'hello');

				for (const { page } of [alice, bob]) {
					await expectChatMessageTexts(page, [QUESTION, 'hello']);
					await expect(page.locator('#chat-container .reply-quote')).toHaveCount(0);
				}
			});

			test('should select a word on a double click and start no reply', async ({ browser }) => {
				const { bob } = await joinPairAsking(browser);

				await messageRow(bob.page, QUESTION)
					.locator('.chat-message p')
					.dblclick({ position: { x: 8, y: 8 } });

				expect(await bob.page.evaluate(() => getSelection()?.toString().trim())).toBe('shall');
				await expect(replyingBanner(bob.page)).toHaveCount(0);
			});

			test('should raise for the sender of the original only the notice of the new message, as for any message', async ({
				browser
			}) => {
				const alice = await join(browser, accessUrl, 'alice', { alerts: true });
				const bob = await join(browser, accessUrl, 'bob');
				await Promise.all([waitForRemoteStream(alice.page, 1), waitForRemoteStream(bob.page, 1)]);
				await sendChatMessage(alice.page, QUESTION);
				await expectChatMessageTexts(bob.page, [QUESTION]);
				await toggleChatPanel(alice.page, 'close');
				const before = await chatAlerts(alice.page);
				const expected = { notices: before.notices + 1, sounds: before.sounds + 1 };

				await replyFromBar(bob.page, QUESTION, 'yes, at ten');

				await expectChatMessageNotification(alice.page);
				await expect.poll(() => chatAlerts(alice.page)).toMatchObject(expected);
				await alice.page.waitForTimeout(1_000);
				expect(await chatAlerts(alice.page)).toMatchObject(expected);
			});

			test('should show the reply with its quote in a room that does not save its chat', async ({ browser }) => {
				const unsaved = await createUnsavedRoom();
				const { alice, bob } = await joinPairAsking(browser, unsaved.accessUrl);

				await replyFromBar(bob.page, QUESTION, 'yes, at ten');

				for (const { page } of [alice, bob]) await expectQuoteOf(page, 'yes, at ten', 'alice', QUESTION);
			});

			test('should close "Replying to" and keep the text of the input when the original is deleted meanwhile', async ({
				browser
			}) => {
				const { alice, bob } = await joinPairAsking(browser);

				await startReplyingFromBar(bob.page, QUESTION);
				await chatInput(bob.page).fill('yes');
				await deleteMessageWithText(alice.page, QUESTION);

				await expect(replyingBanner(bob.page)).toHaveCount(0);
				await expect(chatInput(bob.page)).toHaveValue('yes');
			});

			test('should show the current text of the original in the quote when its sender edits it', async ({
				browser
			}) => {
				const { alice, bob } = await joinPairAsking(browser);
				await sendChatMessage(alice.page, 'see you at 5');
				await expectChatMessageTexts(bob.page, [QUESTION, 'see you at 5']);
				await replyFromBar(bob.page, 'see you at 5', 'ok');
				await expectQuoteOf(bob.page, 'ok', 'alice', 'see you at 5');

				await editMessageTo(alice.page, 'see you at 5', 'see you at 6');

				await expectQuoteOf(bob.page, 'ok', 'alice', 'see you at 6');
				await expectQuoteOf(alice.page, 'ok', 'alice', 'see you at 6');
			});

			test('should read "Deleted message" in the quote, with no text of the original, once it is deleted', async ({
				browser
			}) => {
				const { alice, bob } = await joinPairAsking(browser);
				await replyFromBar(bob.page, QUESTION, 'yes, at ten');
				await expectQuoteOf(alice.page, 'yes, at ten', 'alice', QUESTION);

				await deleteMessageWithText(alice.page, QUESTION);

				for (const { page } of [alice, bob]) await expectQuoteNote(page, 'yes, at ten', 'Deleted message');
			});

			test('should read "Message not available" in the quote of a reply whose original was sent before the participant joined a room that does not save its chat', async ({
				browser
			}) => {
				const unsaved = await createUnsavedRoom();
				const { bob } = await joinPairAsking(browser, unsaved.accessUrl);
				const carol = await join(browser, unsaved.accessUrl, 'carol');
				await waitForRemoteStream(carol.page, 2);

				await replyFromBar(bob.page, QUESTION, 'yes, at ten');

				await expectChatMessageTexts(carol.page, ['yes, at ten']);
				await expectQuoteNote(carol.page, 'yes, at ten', 'Message not available');
				await expect(replyQuote(carol.page, 'yes, at ten')).toBeDisabled();
			});

			test('should show the sender and "Earlier message" in the quote of a reply whose original is in history not loaded yet', async ({
				browser
			}) => {
				test.setTimeout(180_000);
				const texts = Array.from({ length: 30 }, (_, i) => `message-${i + 1}`);
				const alice = await join(browser, accessUrl, 'alice');
				const dave = await join(browser, accessUrl, 'dave');
				const bob = await join(browser, accessUrl, 'bob');
				await Promise.all([waitForRemoteStream(alice.page, 2), waitForRemoteStream(bob.page, 2)]);
				await sendAndWaitStored(alice, texts.slice(0, 15), texts.slice(0, 15));
				await sendAndWaitStored(dave, texts.slice(15), texts);
				await replyFromBar(bob.page, 'message-2', 'answer');
				await waitForChatStored(roomId, bob.roomMemberToken, [...texts, 'answer']);

				const carol = await join(browser, accessUrl, 'carol');

				await expectChatMessageTexts(carol.page, [...texts.slice(11), 'answer']);
				await expect(replyQuote(carol.page, 'answer').locator('.reply-quote-name')).toHaveText('alice');
				await expect(replyQuote(carol.page, 'answer').locator('.reply-quote-note')).toHaveText(
					'Earlier message'
				);
			});

			test('should scroll to the original and highlight it for a moment when the quote is used', async ({
				browser
			}) => {
				const { bob } = await joinPairAsking(browser);
				await replyFromBar(bob.page, QUESTION, 'yes, at ten');

				for (let i = 0; i < 25; i++) await sendChatSystemMessage(roomId, `filler-${i}`);

				await expect(bob.page.locator('.system-message')).toHaveCount(25);
				await expect(messageRow(bob.page, QUESTION)).not.toBeInViewport();

				await replyQuote(bob.page, 'yes, at ten').click();

				await expect(messageRow(bob.page, QUESTION)).toBeInViewport();
				await expect(messageRow(bob.page, QUESTION)).toHaveClass(/highlighted/);
				await expect(messageRow(bob.page, QUESTION)).not.toHaveClass(/highlighted/);
			});

			test('should load earlier messages until the original of a reply is shown, scroll to it and highlight it', async ({
				browser
			}) => {
				test.setTimeout(300_000);
				const texts = Array.from({ length: 50 }, (_, i) => `message-${i + 1}`);
				const alice = await join(browser, accessUrl, 'alice');
				const dave = await join(browser, accessUrl, 'dave');
				const bob = await join(browser, accessUrl, 'bob');
				await Promise.all([waitForRemoteStream(alice.page, 2), waitForRemoteStream(bob.page, 2)]);
				await sendAndWaitStored(alice, texts.slice(0, 17), texts.slice(0, 17));
				await sendAndWaitStored(dave, texts.slice(17, 34), texts.slice(0, 34));
				await sendAndWaitStored(bob, texts.slice(34), texts);
				await replyFromBar(bob.page, 'message-2', 'answer');
				await waitForChatStored(roomId, bob.roomMemberToken, [...texts, 'answer']);

				const carol = await join(browser, accessUrl, 'carol');
				await expectChatMessageTexts(carol.page, [...texts.slice(31), 'answer']);
				await expect(messageRow(carol.page, 'message-2')).toHaveCount(0);

				await replyQuote(carol.page, 'answer').click();

				await expect(messageRow(carol.page, 'message-2')).toBeInViewport();
				await expect(messageRow(carol.page, 'message-2')).toHaveClass(/highlighted/);
			});

			test('should show a participant who joins after a reply the reply with its quote', async ({ browser }) => {
				const { alice, bob } = await joinPairAsking(browser);
				await replyFromBar(bob.page, QUESTION, 'yes, at ten');
				await waitForChatStored(roomId, alice.roomMemberToken, [QUESTION, 'yes, at ten']);

				const carol = await join(browser, accessUrl, 'carol');

				await expectChatMessageTexts(carol.page, [QUESTION, 'yes, at ten']);
				await expectQuoteOf(carol.page, 'yes, at ten', 'alice', QUESTION);
			});

			test('should show a deleted reply, to those who were there and to those who join, as the deleted line with no quote', async ({
				browser
			}) => {
				const { alice, bob } = await joinPairAsking(browser);
				await replyFromBar(bob.page, QUESTION, 'yes, at ten');
				await waitForChatStored(roomId, alice.roomMemberToken, [QUESTION, 'yes, at ten']);

				await deleteMessageWithText(bob.page, 'yes, at ten');

				await expectDeletedLines(alice.page, [DELETED_BY_AUTHOR]);
				await expect(alice.page.locator('#chat-container .reply-quote')).toHaveCount(0);

				const carol = await join(browser, accessUrl, 'carol');

				await expectDeletedLines(carol.page, [DELETED_BY_AUTHOR]);
				await expect(carol.page.locator('#chat-container .reply-quote')).toHaveCount(0);
			});
		});
	});

	test.describe('Mentions', () => {
		const pages: Page[] = [];
		const TEXT = 'can you check it,';
		const MENTION_TEXT = `${TEXT} @luis`;

		test.afterEach(async () => {
			await Promise.all(pages.splice(0).map((page) => page.close().catch(() => undefined)));
		});

		type Joined = { page: Page; roomMemberToken: () => Promise<string> };

		/** Opens the meeting in a browser of its own, with the chat panel open unless the test needs it closed. */
		const join = async (
			browser: Browser,
			url: string,
			name: string,
			options: { alerts?: boolean; chat?: boolean } = {}
		): Promise<Joined> => {
			const page = await browser.newPage();
			pages.push(page);
			const roomMemberToken = trackRoomMemberToken(page);

			if (options.alerts) await recordChatAlerts(page);

			await openMeeting(page, url, { name });

			if (options.chat !== false) await toggleChatPanel(page);

			return { page, roomMemberToken };
		};

		/** The participants named, in one meeting, each with the others' streams on screen. */
		const joinAll = async (
			browser: Browser,
			names: string[],
			options: { alerts?: boolean; chat?: boolean; url?: string } = {}
		): Promise<Record<string, Joined>> => {
			const joined: Record<string, Joined> = {};

			for (const name of names) joined[name] = await join(browser, options.url ?? accessUrl, name, options);

			await Promise.all(Object.values(joined).map(({ page }) => waitForRemoteStream(page, names.length - 1)));

			return joined;
		};

		test.describe('Mentioning with @', () => {
			test('should mention the participant chosen in the list and show it to everyone, highlighted for the mentioned only', async ({
				browser
			}) => {
				const { ana, luis, sara } = await joinAll(browser, ['ana', 'luis', 'sara']);

				await typeInChat(ana.page, `${TEXT} @lu`);
				await expect(mentionOptionNames(ana.page)).toHaveText(['luis']);
				await chatInput(ana.page).press('ArrowDown');
				await chatInput(ana.page).press('Enter');
				await expect(chatInput(ana.page)).toHaveValue(`${MENTION_TEXT} `);
				await ana.page.locator('#send-btn').click();

				for (const { page } of [ana, luis, sara]) {
					await expectChatMessageTexts(page, [MENTION_TEXT]);
					await expect(mentionSpans(page, MENTION_TEXT)).toHaveText(['@luis']);
				}

				await expect(mentionedMessage(luis.page, MENTION_TEXT)).toHaveCount(1);
				await expect(mentionedMessage(sara.page, MENTION_TEXT)).toHaveCount(0);
				await expect(mentionedMessage(ana.page, MENTION_TEXT)).toHaveCount(0);
			});

			test('should list @all first and the participants who can read the chat, but the own and the ones who cannot', async ({
				browser
			}) => {
				const pedroMember = await createRoomMember(roomId, {
					name: 'pedro',
					baseRole: MeetRoomMemberRole.SPEAKER,
					customPermissions: { chatRead: false, chatWrite: false }
				});
				const { ana } = await joinAll(browser, ['ana', 'luis']);
				await join(browser, pedroMember.accessUrl, 'pedro', { chat: false });
				await waitForRemoteStream(ana.page, 2);

				await typeInChat(ana.page, '@');

				await expect(mentionOptionNames(ana.page)).toHaveText(['@all', 'luis']);
			});

			test('should choose with the arrows, wrapping around the list', async ({ browser }) => {
				const { ana } = await joinAll(browser, ['ana', 'luis']);

				await typeInChat(ana.page, '@');
				await expect(mentionOptions(ana.page).first()).toHaveAttribute('aria-selected', 'true');

				await chatInput(ana.page).press('ArrowDown');
				await expect(mentionOptions(ana.page).nth(1)).toHaveAttribute('aria-selected', 'true');

				await chatInput(ana.page).press('ArrowDown');
				await expect(mentionOptions(ana.page).first()).toHaveAttribute('aria-selected', 'true');

				await chatInput(ana.page).press('ArrowUp');
				await chatInput(ana.page).press('Enter');
				await expect(chatInput(ana.page)).toHaveValue('@luis ');
			});

			test('should insert the participant that is clicked, and close the list with Esc', async ({ browser }) => {
				const { ana } = await joinAll(browser, ['ana', 'luis']);

				await typeInChat(ana.page, '@');
				await mentionOptions(ana.page).filter({ hasText: 'luis' }).click();
				await expect(chatInput(ana.page)).toHaveValue('@luis ');

				await typeInChat(ana.page, '@');
				await expect(mentionOptions(ana.page)).toHaveCount(2);
				await chatInput(ana.page).press('Escape');
				await expect(mentionOptions(ana.page)).toHaveCount(0);
				await expect(chatInput(ana.page)).toHaveValue('@');
			});

			test('should tell two participants whose names read the same apart by their role', async ({ browser }) => {
				const { room, accessUrl: moderatorUrl } = await createRoomAndGetAnonymousAccessUrl();
				createdRoomIds.push(room.roomId);
				const bob = await join(browser, moderatorUrl, 'bob');
				await join(browser, moderatorUrl, 'Ana López');
				await join(browser, room.access.anonymous.speaker.url, 'ana lopez');
				await waitForRemoteStream(bob.page, 2);

				await typeInChat(bob.page, '@Ana');

				await expect(mentionOptionNames(bob.page)).toHaveText(['Ana López', 'ana lopez']);
				await expect(mentionOptions(bob.page).filter({ hasText: 'Moderator' })).toHaveCount(1);
				await expect(mentionOptions(bob.page).filter({ hasText: 'Ana López' })).toContainText('Moderator');
			});

			test('should take a participant who leaves off the open list', async ({ browser }) => {
				const { ana, luis } = await joinAll(browser, ['ana', 'luis']);
				await typeInChat(ana.page, '@');
				await expect(mentionOptionNames(ana.page)).toHaveText(['@all', 'luis']);

				await leaveMeeting(luis.page);

				await expect(mentionOptionNames(ana.page)).toHaveText(['@all']);
			});

			test('should mention the whole meeting with @all', async ({ browser }) => {
				const { ana, luis } = await joinAll(browser, ['ana', 'luis']);

				await sendMention(ana.page, '', 'al', ' we start in 5 minutes');

				for (const { page } of [ana, luis]) {
					await expectChatMessageTexts(page, ['@all we start in 5 minutes']);
					await expect(mentionSpans(page, '@all we start in 5 minutes')).toHaveText(['@all']);
				}

				await expect(mentionedMessage(luis.page, '@all we start in 5 minutes')).toHaveCount(1);
			});

			test('should mention nobody once the inserted @name is deleted from the text', async ({ browser }) => {
				const { ana, luis } = await joinAll(browser, ['ana', 'luis'], { alerts: true, chat: false });
				await toggleChatPanel(ana.page);

				await insertMention(ana.page, `${TEXT} `, 'lu');
				await typeInChat(ana.page, TEXT);
				await ana.page.locator('#send-btn').click();

				await expectChatMessageNotification(luis.page);
				await expect(mentionNotice(luis.page)).toHaveCount(0);
				await expect(mentionMark(luis.page)).toHaveCount(0);
				await toggleChatPanel(luis.page);
				await expect(mentionedMessage(luis.page, TEXT)).toHaveCount(0);
			});

			test('should not mention a name the participant typed without choosing it', async ({ browser }) => {
				const { ana, luis } = await joinAll(browser, ['ana', 'luis']);

				await typeInChat(ana.page, '@luis hello');
				await ana.page.locator('#send-btn').click();

				await expectChatMessageTexts(luis.page, ['@luis hello']);
				await expect(mentionedMessage(luis.page, '@luis hello')).toHaveCount(0);
				await expect(mentionSpans(luis.page, '@luis hello')).toHaveCount(0);
			});
		});

		test.describe('How a mention shows', () => {
			test('should show the message highlighted again to a participant who reloads, with no notice', async ({
				browser
			}) => {
				const saraMember = await createRoomMember(roomId, {
					name: 'sara',
					baseRole: MeetRoomMemberRole.SPEAKER
				});
				const ana = await join(browser, accessUrl, 'ana');
				const sara = await join(browser, saraMember.accessUrl, 'sara', { alerts: true });
				await waitForRemoteStream(ana.page, 1);
				const text = '@sara can you send the proposal?';
				await sendMention(ana.page, '', 'sa', ' can you send the proposal?');
				await waitForChatStored(roomId, ana.roomMemberToken, [text]);

				await sara.page.close();
				const returned = await join(browser, saraMember.accessUrl, 'sara', { alerts: true });

				await expectChatMessageTexts(returned.page, [text]);
				await expect(mentionedMessage(returned.page, text)).toHaveCount(1);
				await expect(mentionNotice(returned.page)).toHaveCount(0);
				expect(await chatAlerts(returned.page)).toEqual({ notices: 0, sounds: 0, unread: 0 });
			});

			test('should show the highlighted @name of someone who left to a participant who joins later', async ({
				browser
			}) => {
				const { ana, dave } = await joinAll(browser, ['ana', 'dave']);
				await sendMention(ana.page, 'hello ', 'da');
				await waitForChatStored(roomId, ana.roomMemberToken, ['hello @dave']);
				await dave.page.close();

				const carol = await join(browser, accessUrl, 'carol');

				await expectChatMessageTexts(carol.page, ['hello @dave']);
				await expect(mentionSpans(carol.page, 'hello @dave')).toHaveText(['@dave']);
			});

			test('should show a deleted mention as deleted, without highlight', async ({ browser }) => {
				const { ana, sara } = await joinAll(browser, ['ana', 'sara']);
				await sendMention(ana.page, 'hello ', 'sa');
				await expect(mentionedMessage(sara.page, 'hello @sara')).toHaveCount(1);

				await deleteMessage(ana.page, 'hello @sara');

				await expectDeletedLines(sara.page, [DELETED_BY_AUTHOR]);
				await expect(sara.page.locator('#chat-container .mentioned')).toHaveCount(0);
			});

			test('should highlight the mention an edit adds, once the participant opens the chat, and raise nothing', async ({
				browser
			}) => {
				const { ana, sara } = await joinAll(browser, ['ana', 'sara'], { alerts: true, chat: false });
				await toggleChatPanel(ana.page);
				await sendChatMessage(ana.page, 'see you at 5');
				await expectChatMessageNotification(sara.page);
				await expectUnreadChatMessages(sara.page, 1);
				const before = await chatAlerts(sara.page);

				await startEditingFromMenu(ana.page, 'see you at 5');
				await insertMention(ana.page, 'see you at 5 ', 'sa');
				await chatInput(ana.page).press('Enter');
				await expectEdited(ana.page, 'see you at 5 @sara');
				await ana.page.waitForTimeout(1_000);

				await expect(mentionNotice(sara.page)).toHaveCount(0);
				await expect(mentionMark(sara.page)).toHaveCount(0);
				await expectUnreadChatMessages(sara.page, 1);
				expect(await chatAlerts(sara.page)).toMatchObject({ notices: before.notices, sounds: before.sounds });

				await toggleChatPanel(sara.page);

				await expect(mentionedMessage(sara.page, 'see you at 5 @sara')).toHaveCount(1);
			});
		});

		test.describe('The mention notice', () => {
			const SENT = 'can you send the proposal?';
			const MENTIONING = `@sara ${SENT}`;

			/** `ana` and `luis` in the meeting and `sara` with the chat closed, who records what alerts her. */
			const joinWithSaraAway = async (browser: Browser, url = accessUrl) => {
				const ana = await join(browser, accessUrl, 'ana');
				const luis = await join(browser, accessUrl, 'luis');
				const sara = await join(browser, url, 'sara', { alerts: true, chat: false });
				await Promise.all([
					waitForRemoteStream(ana.page, 2),
					waitForRemoteStream(luis.page, 2),
					waitForRemoteStream(sara.page, 2)
				]);

				return { ana, luis, sara };
			};

			const anaMentionsSara = (ana: Joined) => sendMention(ana.page, '', 'sa', ` ${SENT}`);

			test('should raise it with the text, a field to reply and the mark on the chat button, instead of the new-message notice', async ({
				browser
			}) => {
				const { ana, sara } = await joinWithSaraAway(browser);

				await anaMentionsSara(ana);

				await expect(mentionNotice(sara.page)).toBeVisible();
				await expect(mentionNotice(sara.page).locator('.notification-title')).toHaveText('ana mentioned you');
				await expect(mentionNotice(sara.page).locator('.notification-message')).toHaveText(MENTIONING);
				await expect(mentionNoticeReply(sara.page)).toBeVisible();
				await expect(mentionMark(sara.page)).toBeVisible();
				await expectUnreadChatMessages(sara.page, 1);
				await expectNoChatMessageNotification(sara.page);
				expect(await chatAlerts(sara.page)).toMatchObject({ notices: 1, sounds: 1 });
			});

			test('should raise it for every participant when the message mentions the whole meeting, and none for the sender', async ({
				browser
			}) => {
				const ana = await join(browser, accessUrl, 'ana', { alerts: true, chat: false });
				const luis = await join(browser, accessUrl, 'luis', { alerts: true, chat: false });
				const sara = await join(browser, accessUrl, 'sara', { alerts: true, chat: false });
				await Promise.all([ana, luis, sara].map(({ page }) => waitForRemoteStream(page, 2)));
				await toggleChatPanel(ana.page);

				await sendMention(ana.page, '', 'al', ' now');
				await toggleChatPanel(ana.page, 'close');

				await expect(mentionNotice(luis.page)).toBeVisible();
				await expect(mentionNotice(sara.page)).toBeVisible();
				await ana.page.waitForTimeout(1_000);
				await expect(mentionNotice(ana.page)).toHaveCount(0);
				await expect(mentionMark(ana.page)).toHaveCount(0);
			});

			test('should open the chat showing the message, and take the mark away, when the notice is used', async ({
				browser
			}) => {
				const { ana, sara } = await joinWithSaraAway(browser);
				await anaMentionsSara(ana);

				await openMentionFromNotice(sara.page);

				await expectChatMessageTexts(sara.page, [MENTIONING]);
				await expect(mentionedMessage(sara.page, MENTIONING)).toHaveCount(1);
				await expect(mentionNotice(sara.page)).toHaveCount(0);
				await expect(mentionMark(sara.page)).toHaveCount(0);
			});

			test('should reply from the notice to that message, closing it and the mark and counting that message as read', async ({
				browser
			}) => {
				const { ana, luis, sara } = await joinWithSaraAway(browser);
				await toggleChatPanel(ana.page);
				await sendChatMessage(ana.page, 'one');
				await sendChatMessage(ana.page, 'two');
				await expectUnreadChatMessages(sara.page, 2);
				await anaMentionsSara(ana);
				await expectUnreadChatMessages(sara.page, 3);

				await mentionNoticeReply(sara.page).fill('on it');
				await mentionNoticeReply(sara.page).press('Enter');

				for (const { page } of [ana, luis]) {
					await expectChatMessageTexts(page, ['one', 'two', MENTIONING, 'on it']);
					await expectQuoteOf(page, 'on it', 'ana', MENTIONING);
				}

				await expect(mentionNotice(sara.page)).toHaveCount(0);
				await expect(mentionMark(sara.page)).toHaveCount(0);
				await expectUnreadChatMessages(sara.page, 2);
			});

			test('should offer no field to reply to a participant who cannot write in the chat', async ({
				browser
			}) => {
				const reader = await createRoomMember(roomId, {
					name: 'sara',
					baseRole: MeetRoomMemberRole.SPEAKER,
					customPermissions: { chatWrite: false }
				});
				const { ana, sara } = await joinWithSaraAway(browser, reader.accessUrl);

				await anaMentionsSara(ana);

				await expect(mentionNotice(sara.page)).toBeVisible();
				await expect(mentionNoticeReply(sara.page)).toHaveCount(0);
			});

			test('should stay when a message that does not mention the participant arrives, with no other notice or sound', async ({
				browser
			}) => {
				const { ana, luis, sara } = await joinWithSaraAway(browser);
				await anaMentionsSara(ana);
				await expect(mentionNotice(sara.page)).toBeVisible();
				await toggleChatPanel(luis.page);

				await sendChatMessage(luis.page, 'plain message');

				await expectUnreadChatMessages(sara.page, 2);
				await expect(mentionNotice(sara.page)).toHaveCount(1);
				await expectNoChatMessageNotification(sara.page);
				expect(await chatAlerts(sara.page)).toMatchObject({ notices: 1, sounds: 1 });
			});

			test('should stay when a system message arrives, which only counts', async ({ browser }) => {
				const { ana, sara } = await joinWithSaraAway(browser);
				await anaMentionsSara(ana);
				await expect(mentionNotice(sara.page)).toBeVisible();

				await sendChatSystemMessage(roomId, 'The session ends in 5 minutes');

				await expectUnreadChatMessages(sara.page, 2);
				await expect(mentionNotice(sara.page)).toHaveCount(1);
				await expect(systemMessageNotification(sara.page)).toHaveCount(0);
				expect(await chatAlerts(sara.page)).toMatchObject({ notices: 1, sounds: 1 });
			});

			test('should be replaced by the notice of a newer mention', async ({ browser }) => {
				const { ana, luis, sara } = await joinWithSaraAway(browser);
				await anaMentionsSara(ana);
				await expect(mentionNotice(sara.page).locator('.notification-title')).toHaveText('ana mentioned you');
				await toggleChatPanel(luis.page);

				await sendMention(luis.page, '', 'sa', ' and you?');

				await expect(mentionNotice(sara.page)).toHaveCount(1);
				await expect(mentionNotice(sara.page).locator('.notification-title')).toHaveText('luis mentioned you');
				await expect(mentionNotice(sara.page).locator('.notification-message')).toHaveText('@sara and you?');
			});

			test('should close, with the mark, when the participant opens the chat from the toolbar', async ({
				browser
			}) => {
				const { ana, sara } = await joinWithSaraAway(browser);
				await anaMentionsSara(ana);
				await expect(mentionNotice(sara.page)).toBeVisible();

				await toggleChatPanel(sara.page);

				await expect(mentionNotice(sara.page)).toHaveCount(0);
				await expect(mentionMark(sara.page)).toHaveCount(0);
			});

			test('should close, with the mark and the count, when the message is deleted', async ({ browser }) => {
				const { ana, sara } = await joinWithSaraAway(browser);
				await toggleChatPanel(ana.page);
				await sendMention(ana.page, '', 'sa', ` ${SENT}`);
				await expectUnreadChatMessages(sara.page, 1);

				await deleteMessage(ana.page, MENTIONING);

				await expect(mentionNotice(sara.page)).toHaveCount(0);
				await expect(mentionMark(sara.page)).toHaveCount(0);
				await expectNoUnreadChatMessages(sara.page);
			});
		});

		test.describe('With the chat panel open', () => {
			test('should raise no notice and no sound for a mention, and show the message highlighted', async ({
				browser
			}) => {
				const ana = await join(browser, accessUrl, 'ana');
				const sara = await join(browser, accessUrl, 'sara', { alerts: true });
				await waitForRemoteStream(ana.page, 1);

				await sendMention(ana.page, '', 'sa', ' can you send the proposal?');

				await expectChatMessageTexts(sara.page, ['@sara can you send the proposal?']);
				await expect(mentionedMessage(sara.page, '@sara can you send the proposal?')).toHaveCount(1);
				await expect(mentionNotice(sara.page)).toHaveCount(0);
				await expect(mentionMark(sara.page)).toHaveCount(0);
				expect(await chatAlerts(sara.page)).toEqual({ notices: 0, sounds: 0, unread: 0 });
			});

			test('should say in the new-messages button that the participant was mentioned, with the count of new messages', async ({
				browser
			}) => {
				const joined = await joinParticipants(browser, {
					roomId,
					accessUrl,
					participants: [
						{ name: 'sara', headless: false },
						{ name: 'luis', headless: true },
						{ name: 'ana', headless: true }
					]
				});
				const [saraPage, luisPage, anaPage] = ['sara', 'luis', 'ana'].map((name) => joined.byName[name]);

				try {
					await Promise.all([toggleChatPanel(saraPage), toggleChatPanel(luisPage), toggleChatPanel(anaPage)]);

					for (let i = 0; i < 45; i++) await sendChatMessage(luisPage, `seed-message-${i}`);

					await expectChatMessageCount(saraPage, 45);
					await scrollChatToTop(saraPage);

					await sendMention(anaPage, '', 'sa', ' look at this');

					await expect(newChatMessagesButton(saraPage)).toContainText('You were mentioned · 1 new');
					expect(await saraPage.locator('.messages-container').evaluate((list) => list.scrollTop)).toBe(0);

					await newChatMessagesButton(saraPage).click();
					await expectChatAtEnd(saraPage);
					await scrollChatToTop(saraPage);

					await sendChatMessage(luisPage, 'plain message');
					await sendMention(anaPage, '', 'sa', ' and again');

					await expect(newChatMessagesButton(saraPage)).toContainText('You were mentioned · 2 new');
					expect(await saraPage.locator('.messages-container').evaluate((list) => list.scrollTop)).toBe(0);

					await newChatMessagesButton(saraPage).click();
					await expectChatAtEnd(saraPage);
				} finally {
					await joined.removeAllParticipants();
				}
			});
		});
	});
	test.describe('Emoji picker', () => {
		const pages: Page[] = [];
		const createdUserIds: string[] = [];
		const EMOJI_DATA = /\/assets\/emoji\/[a-z]+\.json$/;

		test.afterEach(async () => {
			await Promise.all(pages.splice(0).map((page) => page.close().catch(() => undefined)));
		});

		test.afterAll(async () => {
			await deleteUsers(createdUserIds);
		});

		type Joined = { page: Page; roomMemberToken: () => Promise<string> };

		/** Opens the meeting in a browser of its own, with the chat panel open unless the test needs it closed. */
		const join = async (
			browser: Browser,
			url: string,
			name: string,
			options: {
				context?: Parameters<Browser['newPage']>[0];
				before?: (page: Page) => Promise<unknown>;
				chat?: boolean;
			} = {}
		): Promise<Joined> => {
			const page = await browser.newPage(options.context);
			pages.push(page);
			const roomMemberToken = trackRoomMemberToken(page);

			await options.before?.(page);
			await openMeeting(page, url, { name });

			if (options.chat !== false) await toggleChatPanel(page);

			return { page, roomMemberToken };
		};

		/** The requests of the page for the emoji data, as `METHOD url`. */
		const trackEmojiData = (page: Page): string[] => {
			const requests: string[] = [];
			page.on('request', (request) => {
				if (EMOJI_DATA.test(new URL(request.url()).pathname))
					requests.push(`${request.method()} ${request.url()}`);
			});

			return requests;
		};

		const inputState = (page: Page) =>
			chatInput(page).evaluate((input: HTMLTextAreaElement) => ({
				value: input.value,
				caret: input.selectionStart,
				focused: document.activeElement === input
			}));

		test.describe('The picker', () => {
			test('should open above the input with its categories, its search field and its favourites, all within the panel', async ({
				browser
			}) => {
				const { page } = await join(browser, accessUrl, 'ana');

				await openEmojiPicker(page);

				const picker = emojiPicker(page);
				const pickerBox = (await picker.boundingBox())!;
				const inputBox = (await chatInput(page).boundingBox())!;
				const tabs = picker.locator('.nav-button');

				await expect(picker.locator('input.search')).toBeVisible();
				await expect(picker.locator('.favorites')).toBeVisible();
				expect(await tabs.count()).toBeGreaterThanOrEqual(8);
				expect(pickerBox.y + pickerBox.height).toBeLessThanOrEqual(inputBox.y);

				for (const tab of await tabs.all()) {
					const box = (await tab.boundingBox())!;

					expect(box.x).toBeGreaterThanOrEqual(pickerBox.x);
					expect(box.x + box.width).toBeLessThanOrEqual(pickerBox.x + pickerBox.width + 1);
				}
			});

			test('should keep its height within the panel, below the header', async ({ browser }) => {
				const { page } = await join(browser, accessUrl, 'ana');
				await page.setViewportSize({ width: 1366, height: 420 });

				await openEmojiPicker(page);

				const pickerBox = (await emojiPicker(page).boundingBox())!;
				const headerBox = (await page.locator('#chat-container .panel-header-container').boundingBox())!;

				expect(pickerBox.y).toBeGreaterThanOrEqual(headerBox.y + headerBox.height);
			});

			test('should show in the language of the meeting', async ({ browser }) => {
				const { page } = await join(browser, accessUrl, 'ana', {
					before: (page) =>
						page.addInitScript(() => localStorage.setItem('ovMeet-lang', JSON.stringify({ item: 'es' })))
				});

				await openEmojiPicker(page);
				const search = emojiPicker(page).locator('input.search');

				await expect(search).toHaveAttribute('placeholder', 'Buscar');
				await search.fill('corazón');
				await expect(emojiOf(page, '❤️').first()).toBeVisible();
			});

			test('should put the emoji used the most in the favourites of a later meeting on the same browser and language', async ({
				browser
			}) => {
				const { page } = await join(browser, accessUrl, 'ana');
				await openEmojiPicker(page);

				for (let i = 0; i < 3; i++) await pickEmoji(page, '🚀', i === 0 ? 'rocket' : undefined);

				await leaveMeeting(page);
				await openMeeting(page, accessUrl, { name: 'ana' });
				await toggleChatPanel(page);
				await openEmojiPicker(page);

				await expect(emojiPicker(page).locator('.favorites').locator('button.emoji').first()).toHaveText('🚀');
			});

			test('should take the surface and accent colours of the custom theme, on a dark base', async ({ page }) => {
				const { user, accessToken } = await createReadyUser('Emoji Admin');
				createdUserIds.push(user.userId);
				const theme = {
					name: 'brand',
					enabled: true,
					baseTheme: MeetRoomThemeMode.DARK,
					surfaceColor: '#24163f',
					accentColor: '#ff6b9d'
				};

				try {
					await updateRoomsAppearance(accessToken, theme);
					await openMeeting(page, accessUrl, { name: 'ana' });
					await toggleChatPanel(page);

					await openEmojiPicker(page);

					await expect(emojiPicker(page)).toHaveClass(/dark/);
					await expect(emojiPicker(page).locator('.picker')).toHaveCSS('background-color', 'rgb(36, 22, 63)');
					await expect(emojiPicker(page).locator('.indicator')).toHaveCSS(
						'background-color',
						'rgb(255, 107, 157)'
					);
				} finally {
					await updateRoomsAppearance(accessToken, { ...theme, enabled: false });
				}
			});

			test('should not offer an emoji button to a participant who cannot write', async ({ browser }) => {
				const member = await createRoomMember(roomId, {
					name: 'luis',
					baseRole: MeetRoomMemberRole.SPEAKER,
					customPermissions: { chatRead: true, chatWrite: false }
				});
				const { page } = await join(browser, member.accessUrl, 'luis');

				await expect(page.locator('#chat-read-only-notice')).toBeVisible();
				await expect(emojiButton(page)).toHaveCount(0);
			});

			test('should not offer the emoji button in the answer field of the mention notice', async ({ browser }) => {
				const ana = await join(browser, accessUrl, 'ana');
				const sara = await join(browser, accessUrl, 'sara', { chat: false });
				await waitForRemoteStream(ana.page, 1);

				await sendMention(ana.page, '', 'sa', ' look');

				await expect(mentionNotice(sara.page)).toBeVisible();
				await expect(mentionNotice(sara.page).locator('#emoji-btn')).toHaveCount(0);
			});
		});

		test.describe('Inserting emoji', () => {
			test('should put several emoji at the cursor, keeping the picker open and the focus and the cursor in the input', async ({
				browser
			}) => {
				const { page } = await join(browser, accessUrl, 'ana');
				await chatInput(page).fill('ab');
				await chatInput(page).evaluate((input: HTMLTextAreaElement) => input.setSelectionRange(1, 1));
				await openEmojiPicker(page);

				await emojiOf(page, '😀').click();
				await expect(chatInput(page)).toHaveValue('a😀b');
				await emojiOf(page, '😃').click();
				await expect(chatInput(page)).toHaveValue('a😀😃b');

				expect(await inputState(page)).toEqual({ value: 'a😀😃b', caret: 5, focused: true });
				await expect(emojiPicker(page)).toBeVisible();
			});

			test('should close only the picker with Esc, from the input and from the picker', async ({ browser }) => {
				const { page } = await join(browser, accessUrl, 'ana');
				await openEmojiPicker(page);

				await chatInput(page).press('Escape');

				await expect(emojiPicker(page)).toHaveCount(0);
				await expect(page.locator('#chat-container')).toBeVisible();

				await openEmojiPicker(page);
				await emojiPicker(page).locator('input.search').press('Escape');

				await expect(emojiPicker(page)).toHaveCount(0);
				await expect(page.locator('#chat-container')).toBeVisible();
			});

			test('should close the picker with a click outside it', async ({ browser }) => {
				const { page } = await join(browser, accessUrl, 'ana');
				await openEmojiPicker(page);

				await page.locator('#chat-container .panel-title').click();

				await expect(emojiPicker(page)).toHaveCount(0);
			});

			test('should leave the edit going when Esc closes the picker', async ({ browser }) => {
				const { page } = await join(browser, accessUrl, 'ana');
				await sendChatMessage(page, 'see you');
				await startEditingFromMenu(page, 'see you');
				await openEmojiPicker(page);

				await chatInput(page).press('Escape');

				await expect(emojiPicker(page)).toHaveCount(0);
				await expect(editingBanner(page)).toBeVisible();
				await expect(chatInput(page)).toHaveValue('see you');
			});

			test('should send the message and close the picker with Enter', async ({ browser }) => {
				const ana = await join(browser, accessUrl, 'ana');
				const luis = await join(browser, accessUrl, 'luis');
				await waitForRemoteStream(ana.page, 1);
				await openEmojiPicker(ana.page);
				await chatInput(ana.page).fill('great 🎉');
				await expect(emojiPicker(ana.page)).toBeVisible();

				await chatInput(ana.page).press('Enter');

				await expectChatMessageTexts(luis.page, ['great 🎉']);
				await expect(emojiPicker(ana.page)).toHaveCount(0);
			});

			test('should not insert an emoji that does not fit, and turn the counter red', async ({ browser }) => {
				const { page } = await join(browser, accessUrl, 'ana');
				await chatInput(page).fill('x'.repeat(499));
				await openEmojiPicker(page);

				await pickEmoji(page, '👍', 'thumbs up');

				await expect(chatInput(page)).toHaveValue('x'.repeat(499));
				await expect(charactersCounter(page)).toHaveText('499 / 500');
				await expect(charactersCounter(page)).toHaveClass(/at-limit/);
			});

			test('should add the emoji to an edit and show the edited message to everyone', async ({ browser }) => {
				const ana = await join(browser, accessUrl, 'ana');
				const luis = await join(browser, accessUrl, 'luis');
				await waitForRemoteStream(ana.page, 1);
				await sendChatMessage(ana.page, 'see you');
				await expectChatMessageTexts(luis.page, ['see you']);
				await startEditingFromMenu(ana.page, 'see you');
				await openEmojiPicker(ana.page);

				await pickEmoji(ana.page, '👋', 'waving hand');
				await expect(chatInput(ana.page)).toHaveValue('see you👋');
				await chatInput(ana.page).press('Enter');

				await expectChatMessageTexts(luis.page, ['see you👋']);
				await expectEdited(luis.page, 'see you👋');
			});
		});

		test.describe('Narrow touch screens', () => {
			const joinOnScreen = async (
				browser: Browser,
				context: Parameters<Browser['newPage']>[0]
			): Promise<Page> => {
				const { page } = await join(browser, accessUrl, 'ana', { context, chat: false });
				await openChatFromAnyScreen(page);
				await expect(chatInput(page)).toBeVisible();

				return page;
			};

			test('should have no emoji button on a phone', async ({ browser }) => {
				const page = await joinOnScreen(browser, {
					viewport: { width: 390, height: 844 },
					hasTouch: true,
					isMobile: true
				});

				expect(await hasTouchScreen(page)).toBe(true);
				await expect(emojiButton(page)).toBeHidden();
			});

			test('should have no emoji button on a phone held sideways', async ({ browser }) => {
				const page = await joinOnScreen(browser, {
					viewport: { width: 844, height: 390 },
					hasTouch: true,
					isMobile: true
				});

				expect(await hasTouchScreen(page)).toBe(true);
				await expect(emojiButton(page)).toBeHidden();
			});

			test('should keep the emoji button on a touch tablet', async ({ browser }) => {
				const page = await joinOnScreen(browser, {
					viewport: { width: 820, height: 1180 },
					hasTouch: true,
					isMobile: true
				});

				expect(await hasTouchScreen(page)).toBe(true);
				await expect(emojiButton(page)).toBeVisible();
			});

			test('should keep the emoji button on a narrow desktop window', async ({ browser }) => {
				const page = await joinOnScreen(browser, { viewport: { width: 500, height: 800 } });

				expect(await hasTouchScreen(page)).toBe(false);
				await expect(emojiButton(page)).toBeVisible();
			});
		});

		test.describe('Emoji data', () => {
			test('should download none on joining, nor when the chat opens', async ({ browser }) => {
				const page = await browser.newPage();
				pages.push(page);
				const requests = trackEmojiData(page);

				await openMeeting(page, accessUrl, { name: 'ana' });
				await toggleChatPanel(page);

				await expect(emojiButton(page)).toBeVisible();
				expect(requests).toEqual([]);
			});

			test('should come from the Meet server alone, with every other host out of reach', async ({ browser }) => {
				const page = await browser.newPage();
				pages.push(page);
				const meetHost = new URL(MEET_BASE_URL).host;
				const mediaHosts = new Set([new URL(process.env['LIVEKIT_URL'] ?? 'ws://localhost:7880').host]);
				const blocked: string[] = [];
				page.on('websocket', (socket) => mediaHosts.add(new URL(socket.url()).host));
				await page.route('**/*', async (route) => {
					const { host } = new URL(route.request().url());

					if (host === meetHost || mediaHosts.has(host)) return route.continue();

					blocked.push(route.request().url());
					return route.abort();
				});
				await openMeeting(page, accessUrl, { name: 'ana' });
				await toggleChatPanel(page);
				const blockedBeforeOpening = blocked.length;

				await openEmojiPicker(page);

				await expect(emojiOf(page, '😀')).toBeVisible();
				expect(blocked.slice(blockedBeforeOpening)).toEqual([]);
			});

			test('should be revalidated, not downloaded again, when the picker opens again', async ({ browser }) => {
				const { page } = await join(browser, accessUrl, 'ana');
				const requests = trackEmojiData(page);
				await openEmojiPicker(page);
				expect(requests.map((request) => request.split(' ')[0])).toEqual(['GET']);

				await emojiButton(page).click();
				await expect(emojiPicker(page)).toHaveCount(0);
				await openEmojiPicker(page);

				await expect.poll(() => requests.map((request) => request.split(' ')[0])).toEqual(['GET', 'HEAD']);
			});

			test('should be revalidated, not downloaded again, in a later meeting of the same browser', async ({
				browser
			}) => {
				const { page } = await join(browser, accessUrl, 'ana');
				await openEmojiPicker(page);
				await leaveMeeting(page);
				const requests = trackEmojiData(page);

				await openMeeting(page, accessUrl, { name: 'ana' });
				await toggleChatPanel(page);
				await openEmojiPicker(page);

				await expect.poll(() => requests.map((request) => request.split(' ')[0])).toEqual(['HEAD']);
			});

			test('should show an error when it cannot be loaded, and leave the input working', async ({ browser }) => {
				const ana = await join(browser, accessUrl, 'ana');
				const luis = await join(browser, accessUrl, 'luis');
				await waitForRemoteStream(ana.page, 1);
				await ana.page.route(EMOJI_DATA, (route) => route.abort());

				await emojiButton(ana.page).click();

				await expect(emojiPicker(ana.page).locator('.message')).toBeVisible();
				await chatInput(ana.page).fill('hello');
				await chatInput(ana.page).press('Enter');
				await expectChatMessageTexts(luis.page, ['hello']);
			});

			test('should ask for the chunk and the data at the same time, and for the data once', async ({
				browser
			}) => {
				const { page } = await join(browser, accessUrl, 'ana');
				const asked: { url: string; at: number; type: string }[] = [];
				page.on('request', (request) =>
					asked.push({ url: request.url(), at: Date.now(), type: request.resourceType() })
				);
				const client = await page.context().newCDPSession(page);
				await client.send('Network.emulateNetworkConditions', {
					offline: false,
					latency: 300,
					downloadThroughput: (12 * 1024 * 1024) / 8,
					uploadThroughput: (12 * 1024 * 1024) / 8
				});

				await openEmojiPicker(page);

				const data = asked.filter(({ url }) => EMOJI_DATA.test(new URL(url).pathname));
				const chunk = asked.filter(({ type }) => type === 'script');

				expect(data).toHaveLength(1);
				expect(chunk.length).toBeGreaterThan(0);
				expect(Math.abs(data[0].at - chunk[0].at)).toBeLessThan(150);
			});
		});

		test.describe('Messages of only emoji', () => {
			const joinPair = async (browser: Browser) => {
				const ana = await join(browser, accessUrl, 'ana');
				const luis = await join(browser, accessUrl, 'luis');
				await waitForRemoteStream(ana.page, 1);

				return { ana, luis };
			};

			const textSize = (page: Page, text: string) =>
				messageRow(page, text)
					.locator('.chat-message p')
					.evaluate((p) => getComputedStyle(p).fontSize);

			test('should show one to three emoji at double size', async ({ browser }) => {
				const { ana, luis } = await joinPair(browser);

				await sendChatMessage(ana.page, '🎉🎉🎉');

				await expectChatMessageTexts(luis.page, ['🎉🎉🎉']);
				await expect(messageRow(luis.page, '🎉🎉🎉').locator('.chat-message')).toHaveClass(/only-emoji/);
				expect(await textSize(luis.page, '🎉🎉🎉')).toBe('28px');
			});

			test('should show an emoji next to text at the size of the text', async ({ browser }) => {
				const { ana, luis } = await joinPair(browser);

				await sendChatMessage(ana.page, 'great news 🎉');

				await expectChatMessageTexts(luis.page, ['great news 🎉']);
				expect(await textSize(luis.page, 'great news 🎉')).toBe('14px');
			});

			test('should show emoji between spaces at double size', async ({ browser }) => {
				const { ana, luis } = await joinPair(browser);

				await sendChatMessage(ana.page, '🎉 🎉');

				await expectChatMessageTexts(luis.page, ['🎉 🎉']);
				expect(await textSize(luis.page, '🎉 🎉')).toBe('28px');
			});

			test('should show four emoji at the size of the text', async ({ browser }) => {
				const { ana, luis } = await joinPair(browser);

				await sendChatMessage(ana.page, '🎉🎉🎉🎉');

				await expectChatMessageTexts(luis.page, ['🎉🎉🎉🎉']);
				expect(await textSize(luis.page, '🎉🎉🎉🎉')).toBe('14px');
			});
		});

		test.describe('The characters used', () => {
			test('should accept no more than 500 characters and show 500 / 500 in red', async ({ browser }) => {
				const { page } = await join(browser, accessUrl, 'ana');
				await chatInput(page).fill('x'.repeat(499));

				await chatInput(page).pressSequentially('xx');

				await expect(chatInput(page)).toHaveValue('x'.repeat(500));
				await expect(charactersCounter(page)).toHaveText('500 / 500');
				await expect(charactersCounter(page)).toHaveClass(/at-limit/);
			});

			test('should show the characters used from 450', async ({ browser }) => {
				const { page } = await join(browser, accessUrl, 'ana');
				await chatInput(page).fill('x'.repeat(449));
				await expect(charactersCounter(page)).toHaveCount(0);

				await chatInput(page).pressSequentially('x');

				await expect(charactersCounter(page)).toHaveText('450 / 500');
				await expect(charactersCounter(page)).not.toHaveClass(/at-limit/);
			});

			test('should count an emoji by its units', async ({ browser }) => {
				const { page } = await join(browser, accessUrl, 'ana');
				await chatInput(page).fill('x'.repeat(450));

				await page.keyboard.insertText('👍');

				await expect(charactersCounter(page)).toHaveText('452 / 500');
			});
		});
	});

	test.describe('Who is typing', () => {
		const pages: Page[] = [];

		test.afterEach(async () => {
			await Promise.all(pages.splice(0).map((page) => page.close().catch(() => undefined)));
		});

		/** Opens the meeting in a browser of its own, with the chat panel open unless the test needs it closed. */
		const join = async (
			browser: Browser,
			name: string,
			options: { url?: string; chat?: boolean; alerts?: boolean } = {}
		): Promise<Page> => {
			const page = await browser.newPage();
			pages.push(page);

			if (options.alerts) await recordChatAlerts(page);

			await openMeeting(page, options.url ?? accessUrl, { name });

			if (options.chat !== false) await toggleChatPanel(page);

			return page;
		};

		const joinPair = async (browser: Browser, options: { chat?: boolean; alerts?: boolean } = {}) => {
			const ana = await join(browser, 'ana', options);
			const luis = await join(browser, 'luis', options);
			await Promise.all([waitForRemoteStream(ana, 1), waitForRemoteStream(luis, 1)]);

			return { ana, luis };
		};

		test('should show the others who is typing, and not the one who types', async ({ browser }) => {
			const { ana, luis } = await joinPair(browser);

			await typeInChat(ana, 'hel');

			await expectTyping(luis, 'ana is typing');
			await expectNoTyping(ana);
			await expect(typingNotice(luis).locator('.typing-name')).toHaveText('ana');
		});

		test('should name two people, in the order they started, and say that several are typing from the third', async ({
			browser
		}) => {
			const names = ['ana', 'luis', 'sara', 'eva'];
			const [ana, luis, sara, eva] = await Promise.all(names.map((name) => join(browser, name)));
			await Promise.all([ana, luis, sara, eva].map((page) => waitForRemoteStream(page, 3)));

			await typeInChat(ana, 'one');
			await expectTyping(eva, 'ana is typing');
			await typeInChat(luis, 'two');
			await expectTyping(eva, 'ana and luis are typing');
			await typeInChat(sara, 'three');
			await expectTyping(eva, 'Several people are typing');

			await Promise.all([ana, luis].map((page) => chatInput(page).pressSequentially('!')));
			await typeInChat(sara, '');
			await expectTyping(eva, 'ana and luis are typing');
		});

		test('should give the line a height of its own, so the messages do not move', async ({ browser }) => {
			const { ana, luis } = await joinPair(browser);
			await sendChatMessage(ana, 'a message');
			const height = () => typingNotice(luis).evaluate((line) => line.getBoundingClientRect().height);
			const messageTop = () =>
				luis
					.locator('.message')
					.first()
					.evaluate((row) => row.getBoundingClientRect().top);
			const before = await messageTop();

			expect(await height()).toBe(24);

			await typeInChat(ana, 'hel');
			await expectTyping(luis, 'ana is typing');

			expect(await height()).toBe(24);
			expect(await messageTop()).toBe(before);
		});

		test('should go away as soon as the message arrives, and not be announced to a screen reader', async ({
			browser
		}) => {
			const { ana, luis } = await joinPair(browser);

			await typeInChat(ana, 'hello there');
			await expectTyping(luis, 'ana is typing');
			const live = 'xpath=ancestor-or-self::*[@aria-live or @role="alert" or @role="status" or @role="log"]';
			expect(await typingNotice(luis).locator(live).count()).toBe(0);

			await ana.locator('#send-btn').click();

			await expectChatMessageTexts(luis, ['hello there']);
			await expectNoTyping(luis, 1_000);
			await ana.waitForTimeout(3_000);
			await expectNoTyping(luis, 1_000);
		});

		test('should go away as soon as the input is emptied, or holds only spaces, and come back when typing again', async ({
			browser
		}) => {
			const { ana, luis } = await joinPair(browser);

			await typeInChat(ana, 'hello');
			await expectTyping(luis, 'ana is typing');
			await typeInChat(ana, '');
			await expectNoTyping(luis, 2_000);

			await typeInChat(ana, 'hello');
			await expectTyping(luis, 'ana is typing');
			await typeInChat(ana, '   ');
			await expectNoTyping(luis, 2_000);

			await typeInChat(ana, 'hello again');
			await expectTyping(luis, 'ana is typing');
		});

		test('should go away after 5 seconds without typing, with the text left in the input, and come back when typing again', async ({
			browser
		}) => {
			const { ana, luis } = await joinPair(browser);

			await typeInChat(ana, 'hello');
			await expectTyping(luis, 'ana is typing');

			await expectNoTyping(luis, 9_000);
			await expect(chatInput(ana)).toHaveValue('hello');

			await chatInput(ana).pressSequentially('!');
			await expectTyping(luis, 'ana is typing');
		});

		test('should stay while the person types with pauses of 4 seconds', async ({ browser }) => {
			const { ana, luis } = await joinPair(browser);

			for (const text of ['a', 'ab', 'abc']) {
				await typeInChat(ana, text);
				await expectTyping(luis, 'ana is typing');
				await ana.waitForTimeout(4_000);
				await expectTyping(luis, 'ana is typing', 500);
			}
		});

		test('should go away without waiting when the person closes the chat with text in the input', async ({
			browser
		}) => {
			const { ana, luis } = await joinPair(browser);

			await typeInChat(ana, 'hello');
			await expectTyping(luis, 'ana is typing');
			await toggleChatPanel(ana, 'close');

			await expectNoTyping(luis, 2_000);
		});

		test('should show nothing of an edit to the others, and go away without waiting when an edit starts', async ({
			browser
		}) => {
			const { ana, luis } = await joinPair(browser);
			await sendChatMessage(ana, 'first');
			await expectChatMessageTexts(luis, ['first']);

			await typeInChat(ana, 'a draft');
			await expectTyping(luis, 'ana is typing');
			await startEditingFromMenu(ana, 'first');
			await expectNoTyping(luis, 2_000);

			await chatInput(ana).pressSequentially(' corrected');
			await ana.waitForTimeout(1_000);
			await expectNoTyping(luis, 1_000);
		});

		test('should show a read-only participant who is typing above the read-only notice', async ({ browser }) => {
			const member = await createRoomMember(roomId, {
				name: 'reader',
				baseRole: MeetRoomMemberRole.SPEAKER,
				customPermissions: { chatWrite: false }
			});
			const ana = await join(browser, 'ana');
			const reader = await join(browser, 'reader', { url: member.accessUrl });
			await Promise.all([waitForRemoteStream(ana, 1), waitForRemoteStream(reader, 1)]);

			await expect(reader.locator('#chat-read-only-notice')).toBeVisible();
			await typeInChat(ana, 'hello');

			await expectTyping(reader, 'ana is typing');
		});

		test('should show it within 3 seconds to who joins while the person keeps typing', async ({ browser }) => {
			const ana = await join(browser, 'ana');
			let typing = true;
			await typeInChat(ana, 'a long message ');
			const keepTyping = (async () => {
				while (typing) {
					await ana.waitForTimeout(1_000);
					await chatInput(ana).pressSequentially('x');
				}
			})();

			try {
				const luis = await join(browser, 'luis', { chat: false });
				await waitForRemoteStream(luis, 1);
				await toggleChatPanel(luis);

				await expectTyping(luis, 'ana is typing', 3_000);
			} finally {
				typing = false;
				await keepTyping;
			}
		});

		test('should show nothing, count nothing and sound nothing with the chat panel closed', async ({ browser }) => {
			const ana = await join(browser, 'ana');
			const luis = await join(browser, 'luis', { chat: false, alerts: true });
			await Promise.all([waitForRemoteStream(ana, 1), waitForRemoteStream(luis, 1)]);

			await typeInChat(ana, 'hello');
			await ana.waitForTimeout(3_000);

			await expect(luis.locator('#chat-container')).toHaveCount(0);
			await expectNoChatMessageNotification(luis);
			await expectNoUnreadChatMessages(luis);
			expect(await chatAlerts(luis)).toEqual({ notices: 0, sounds: 0, unread: 0 });
		});

		test.describe('From a mention notice', () => {
			/** `ana` with the chat open, and `sara` with it closed, to whom `ana` sends a mention. */
			const joinWithSaraMentioned = async (browser: Browser) => {
				const ana = await join(browser, 'ana');
				const sara = await join(browser, 'sara', { chat: false });
				await Promise.all([waitForRemoteStream(ana, 1), waitForRemoteStream(sara, 1)]);
				const luis = await join(browser, 'luis');
				await Promise.all([ana, sara, luis].map((page) => waitForRemoteStream(page, 2)));
				await sendMention(luis, '', 'sa', ' look at this');
				await expect(mentionNotice(sara)).toBeVisible();

				return { ana, sara };
			};

			test('should show the others who types in its reply field, and go away when it is closed without sending', async ({
				browser
			}) => {
				const { ana, sara } = await joinWithSaraMentioned(browser);

				await mentionNoticeReply(sara).fill('on my way');
				await expectTyping(ana, 'sara is typing');

				await mentionNotice(sara).locator('.notification-dismiss').click();

				await expectNoTyping(ana, 2_000);
			});

			test('should go away with the reply that is sent', async ({ browser }) => {
				const { ana, sara } = await joinWithSaraMentioned(browser);

				await mentionNoticeReply(sara).fill('on my way');
				await expectTyping(ana, 'sara is typing');
				await mentionNoticeReply(sara).press('Enter');

				await expectChatMessageTexts(ana, ['@sara look at this', 'on my way']);
				await expectNoTyping(ana, 1_000);
			});

			test('should go away when the notice is closed by opening the chat', async ({ browser }) => {
				const { ana, sara } = await joinWithSaraMentioned(browser);

				await mentionNoticeReply(sara).fill('on my way');
				await expectTyping(ana, 'sara is typing');
				await openMentionFromNotice(sara);

				await expectNoTyping(ana, 2_000);
			});
		});
	});
});
