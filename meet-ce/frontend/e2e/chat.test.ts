import { MeetChatHistory, MeetRoomMemberRole } from '@openvidu-meet/typings';
import { expect, test, type Browser, type Page, type WebSocketRoute } from '@playwright/test';
import {
	chatAlerts,
	expectChatAvailable,
	expectChatLinkCount,
	expectChatLinkHrefContains,
	expectChatMessageCount,
	expectChatMessageFromAt,
	expectChatMessageNotification,
	expectChatMessageTextAt,
	expectChatMessageTexts,
	expectFirstMessageSender,
	expectNoChatMessageNotification,
	expectSystemChatMessage,
	expectUnreadChatMessages,
	expectFormerMemberLabelAt,
	expectChatAtEnd,
	expectMeetingDividers,
	expectNoChat,
	expectNoUnreadChatMessages,
	expectOwnChatMessageAt,
	CHAT_SAVING_CONNECTION,
	ignoreChatSavedConfirmations,
	trackChatSavedConfirmation,
	openChatFromNotification,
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
	waitForChatHistoryResponse,
	waitForChatStored
} from './helpers/chat.helper';
import {
	createRoom,
	createRoomAndGetAnonymousAccessUrl,
	createRoomMember,
	deleteRoomMember,
	deleteRooms,
	endMeeting,
	getChatHistory,
	sendChatSystemMessage,
	updateRoomConfig,
	updateRoomMemberPermissions,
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
			await expect(bob.page.locator('.messages-container > *')).toHaveClass([
				/^message /,
				/^system-message$/,
				/^message /
			]);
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

		test('should say in the panel of a room that does not save its chat that messages are removed when the meeting ends, and in the one of a room that does that they will be saved', async ({
			browser
		}) => {
			const unsaved = await createUnsavedRoom();
			const saving = await join(browser, accessUrl, 'saving');
			const notSaving = await join(browser, unsaved.accessUrl, 'not-saving');

			await Promise.all([toggleChatPanel(saving.page), toggleChatPanel(notSaving.page)]);

			await expect(notSaving.page.locator('#chat-container .storage-notice')).toContainText(
				'Messages are removed when the meeting ends'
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

		test.describe('Saving connection opened at the first message', () => {
			test.skip(
				process.env.MEET_CHAT_SAVE_TRANSPORT !== 'websocket',
				'Runs only against a backend that saves the chat through the websocket transport'
			);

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
			test.skip(
				process.env.MEET_CHAT_SAVE_TRANSPORT !== 'websocket',
				'Runs only against a backend that saves the chat through the websocket transport'
			);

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
});
