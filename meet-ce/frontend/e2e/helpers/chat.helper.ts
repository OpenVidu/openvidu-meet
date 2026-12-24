import { MEET_CHAT_SAVE_CREDENTIAL, MeetChatSaveMessageType, type MeetChatChannel } from '@openvidu-meet/typings';
import { expect, type Browser, type Page } from '@playwright/test';
import { getChatHistory, MEET_BASE_URL } from './meet-api.helper';

const CHAT_NOTIFICATION = '.ov-notification[data-kind="chat-message"]';
const MENTION_NOTIFICATION = '.ov-notification[data-kind="chat-mention"]';

/** The row of a chat in the list of chats. */
export const chatRowOf = (page: Page, channel: MeetChatChannel) => page.locator(`#chat-row-${channel}`);

/**
 * Goes into the chat with everyone when the panel shows the list of chats, as it does for a participant
 * who reads both chats, and does nothing for one who reads only that chat.
 */
export const enterEveryoneChat = async (page: Page): Promise<void> => {
	const row = chatRowOf(page, 'all');

	if (await row.isVisible()) {
		await row.click();
	}
};

/**
 * Ensures the chat panel is open on the chat with everyone, or closed, clicking the appropriate control only
 * when the panel is not already in the desired state. Keyed off the panel container rather than the message
 * input, since the input is absent when the participant lacks `canWriteChat` (read-only mode).
 */
export const toggleChatPanel = async (page: Page, action: 'open' | 'close' = 'open'): Promise<void> => {
	const chatContainer = page.locator('#chat-container');

	if (action === 'open') {
		if (!(await chatContainer.isVisible())) {
			await page.locator('#chat-panel-btn').click();
		}

		await expect(chatContainer).toBeVisible({ timeout: 10_000 });
		await enterEveryoneChat(page);
		return;
	}

	if (await chatContainer.isVisible()) {
		const closeButton = page.locator('#chat-container .panel-close-button');
		const buttonToClick = (await closeButton.isVisible()) ? closeButton : page.locator('#chat-panel-btn');
		await buttonToClick.click();
	}

	await expect(chatContainer).toHaveCount(0, { timeout: 10_000 });
};

/**
 * Fills the chat input and clicks the send button.
 */
export const sendChatMessage = async (page: Page, message: string): Promise<void> => {
	await page.locator('#chat-input').fill(message);
	await page.locator('#send-btn').click();
};

/**
 * Asserts that the chat contains exactly {@link count} messages.
 */
/**
 * Asserts that the participant is told a message arrived while they had the chat closed. Read off
 * `data-kind` rather than the text, which is human copy in the active language.
 */
export const expectChatMessageNotification = async (page: Page): Promise<void> => {
	await expect(page.locator(CHAT_NOTIFICATION)).toBeVisible({ timeout: 10_000 });
};

export const expectNoChatMessageNotification = async (page: Page): Promise<void> => {
	await expect(page.locator(CHAT_NOTIFICATION)).toHaveCount(0);
};

/** Opens the chat from the notification's own action, the way a participant does. */
export const openChatFromNotification = async (page: Page): Promise<void> => {
	await page.locator(`${CHAT_NOTIFICATION} .notification-action`).click();
};

export const expectChatMessageCount = async (page: Page, count: number): Promise<void> => {
	await expect(page.locator('.message')).toHaveCount(count);
};

/**
 * Asserts that the first chat message was sent by {@link senderName}.
 */
export const expectFirstMessageSender = async (page: Page, senderName: string): Promise<void> => {
	await expect(page.locator('.participant-name-container > p').first()).toContainText(senderName);
};

/**
 * Asserts the number of clickable links inside chat messages.
 */
export const expectChatLinkCount = async (page: Page, count: number): Promise<void> => {
	await expect(page.locator('.chat-message a')).toHaveCount(count);
};

/**
 * Asserts that the chat message at {@link index} contains {@link text}.
 */
export const expectChatMessageTextAt = async (page: Page, index: number, text: string): Promise<void> => {
	await expect(page.locator('.chat-message').nth(index)).toContainText(text);
};

/**
 * Asserts that the link inside the chat message at {@link index} has an `href`
 * attribute matching the given substring.
 */
export const expectChatLinkHrefContains = async (
	page: Page,
	index: number,
	expectedHrefPart: string
): Promise<void> => {
	await expect(page.locator('.chat-message a').nth(index)).toHaveAttribute('href', new RegExp(expectedHrefPart));
};

/**
 * Asserts that the chat panel toolbar button is available (`canReadChat` granted).
 */
export const expectChatAvailable = async (page: Page): Promise<void> => {
	await expect(page.locator('#chat-panel-btn')).toBeVisible({ timeout: 10_000 });
};

/**
 * Asserts that the chat panel toolbar button is absent (`canReadChat` denied).
 */
export const expectNoChat = async (page: Page): Promise<void> => {
	await expect(page.locator('#chat-panel-btn')).toHaveCount(0);
};

/**
 * Asserts the chat panel is editable: the message input and send button are present and enabled
 * (`canWriteChat` granted). Assumes the panel is already open.
 */
export const expectChatWriteEnabled = async (page: Page): Promise<void> => {
	await expect(page.locator('#chat-input')).toBeEnabled({ timeout: 10_000 });
	await expect(page.locator('#send-btn')).toBeEnabled();
};

/**
 * Asserts the chat panel is read-only: the message input and send button are absent — removed from the
 * DOM, not merely disabled — and the read-only notice is shown (`canWriteChat` denied). Removal is not
 * the security boundary (the server denies the LiveKit data-publish grant); it is the honest UI for it.
 * Assumes the panel is already open.
 */
export const expectChatWriteDisabled = async (page: Page): Promise<void> => {
	await expect(page.locator('#chat-read-only-notice')).toBeVisible({ timeout: 10_000 });
	await expect(page.locator('#chat-input')).toHaveCount(0);
	await expect(page.locator('#send-btn')).toHaveCount(0);
};

/**
 * Records, from before the page loads, the text of every data channel message the page receives, as a
 * client that bypasses the meeting interface would read it.
 */
export const recordDataChannelMessages = async (page: Page): Promise<void> => {
	await page.addInitScript(() => {
		const received: string[] = [];
		(window as unknown as { __dataChannelText: string[] }).__dataChannelText = received;

		const record = (channel: RTCDataChannel) =>
			channel.addEventListener('message', ({ data }: MessageEvent) => {
				if (data instanceof Blob) {
					void data.text().then((text) => received.push(text));
				} else {
					received.push(typeof data === 'string' ? data : new TextDecoder().decode(data));
				}
			});

		const NativePeerConnection = window.RTCPeerConnection;
		window.RTCPeerConnection = class extends NativePeerConnection {
			constructor(configuration?: RTCConfiguration) {
				super(configuration);
				this.addEventListener('datachannel', ({ channel }) => record(channel));
			}

			override createDataChannel(label: string, options?: RTCDataChannelInit): RTCDataChannel {
				const channel = super.createDataChannel(label, options);
				record(channel);
				return channel;
			}
		};
	});
};

/**
 * How many data channel messages {@link recordDataChannelMessages} recorded, for rooms where they are encrypted.
 */
export const receivedDataChannelMessageCount = (page: Page): Promise<number> =>
	page.evaluate(() => (window as unknown as { __dataChannelText: string[] }).__dataChannelText.length);

/**
 * The data channel messages {@link recordDataChannelMessages} recorded, joined.
 */
export const receivedDataChannelText = (page: Page): Promise<string> =>
	page.evaluate(() => (window as unknown as { __dataChannelText: string[] }).__dataChannelText.join('\n'));

/**
 * Asserts the chat shows exactly these messages, in this order.
 */
export const expectChatMessageTexts = async (page: Page, texts: string[]): Promise<void> => {
	await expect(page.locator('.chat-message p')).toHaveText(texts);
};

/**
 * Asserts the message at {@link index} is labelled as the participant's own, with the time it was sent.
 */
export const expectOwnChatMessageAt = async (page: Page, index: number): Promise<void> => {
	const message = page.locator('.message').nth(index);
	await expect(message).toHaveClass(/right/);
	await expect(message.locator('.participant-name-container p')).toHaveText(/^\s*You\s*\u00b7\s*\d{2}:\d{2}\s*$/i);
};

/**
 * Asserts the message at {@link index} is another participant's, labelled with their name and, for an
 * anonymous participant, with the anonymous label.
 */
export const expectChatMessageFromAt = async (
	page: Page,
	index: number,
	senderName: string,
	anonymous: boolean
): Promise<void> => {
	const message = page.locator('.message').nth(index);
	await expect(message).toHaveClass(/left/);
	await expect(message.locator('.participant-name-container p')).toContainText(senderName);
	await expect(message.locator('.anonymous-label')).toHaveCount(anonymous ? 1 : 0);
};

/**
 * Asserts whether the message at {@link index} carries the "Former member" label.
 */
export const expectFormerMemberLabelAt = async (page: Page, index: number, former: boolean): Promise<void> => {
	await expect(page.locator('.message').nth(index).locator('.former-member-label')).toHaveCount(former ? 1 : 0);
};

/**
 * Asserts the chat shows exactly these dividers between meetings, in this order.
 */
export const expectMeetingDividers = async (page: Page, dividers: (string | RegExp)[]): Promise<void> => {
	await expect(page.locator('.meeting-divider')).toHaveText(dividers);
};

/**
 * Scrolls the message list of the chat to its top.
 */
export const scrollChatToTop = (page: Page): Promise<void> =>
	page.locator('.messages-container').evaluate((list) => void (list.scrollTop = 0));

/**
 * Asserts the message list of the chat is at its end, which is where the newest message is.
 */
export const expectChatAtEnd = async (page: Page): Promise<void> => {
	await expect
		.poll(() =>
			page
				.locator('.messages-container')
				.evaluate((list) => Math.abs(list.scrollHeight - list.clientHeight - list.scrollTop))
		)
		.toBeLessThanOrEqual(3);
};

/**
 * The button that offers the newest messages to a participant scrolled up in the chat.
 */
export const newChatMessagesButton = (page: Page) => page.locator('#chat-container .new-messages-button');

/**
 * Asserts the chat button counts exactly {@link count} unread messages.
 */
export const expectUnreadChatMessages = async (page: Page, count: number): Promise<void> => {
	await expect(page.locator('#chat-panel-btn .mat-badge-content:visible')).toHaveText(String(count));
};

/**
 * The chat shows a system message as a centred line with its text and its time, no avatar, no sender name and no label.
 */
export const expectSystemChatMessage = async (page: Page, text: string): Promise<void> => {
	const line = page.locator('.system-message', { hasText: text });

	await expect(line).toHaveCount(1);
	await expect(line.locator('p')).toHaveText(text);
	await expect(line.locator('.message-time')).toHaveText(/^\d{2}:\d{2}$/);
	await expect(line.locator('ov-participant-avatar, .participant-name-container')).toHaveCount(0);

	await expect(async () => {
		const [lineBox, listBox] = await Promise.all([
			line.boundingBox(),
			page.locator('.messages-container').boundingBox()
		]);
		const lineCentre = lineBox!.x + lineBox!.width / 2;
		const listCentre = listBox!.x + listBox!.width / 2;

		expect(Math.abs(lineCentre - listCentre)).toBeLessThanOrEqual(8);
	}).toPass();
};

/**
 * The notification of a system message: titled "Notice", read off its kind and placement, not its copy.
 */
export const systemMessageNotification = (page: Page) =>
	page.locator(CHAT_NOTIFICATION).filter({ has: page.locator('.notification-title') });

/**
 * The unread count of the chat button, which is absent while nothing is unread.
 */
export const expectNoUnreadChatMessages = async (page: Page): Promise<void> => {
	await expect(page.locator('#chat-panel-btn .mat-badge-content:visible')).toHaveCount(0);
};

/**
 * Resolves once the page has asked the server for the chat history and been answered, which is what
 * makes "the chat shows nothing earlier" a statement about the history and not about a load still going.
 */
export const waitForChatHistoryResponse = (page: Page) =>
	page.waitForResponse((response) => /\/chat\/messages\?/.test(response.url()), { timeout: 20_000 });

/**
 * Follows the room member token the page's meeting uses, read from the requests it makes with it. Must be
 * installed before the page joins. The returned function resolves once the page has made one.
 */
export const trackRoomMemberToken = (page: Page): (() => Promise<string>) => {
	let token: string | undefined;

	page.on('request', (request) => {
		const header = request.headers()['x-room-member-token'];

		if (header) token = header.replace(/^Bearer\s+/i, '');
	});

	return async () => {
		await expect.poll(() => token, { timeout: 20_000 }).toBeDefined();
		return token!;
	};
};

/**
 * Waits until the server has stored exactly these messages in the room's current meeting, in this order, as
 * a participant in it reads them. A participant who joins afterwards then sees them whatever the timing.
 */
export const waitForChatStored = async (
	roomId: string,
	roomMemberToken: () => Promise<string>,
	texts: string[],
	channel?: MeetChatChannel
): Promise<void> => {
	const token = await roomMemberToken();

	await expect
		.poll(
			async () => {
				try {
					return (await getChatHistory(roomId, token, channel)).map(({ text }) => text).reverse();
				} catch {
					return [];
				}
			},
			{ timeout: 45_000 }
		)
		.toEqual(texts);
};

/**
 * Records, from before the page loads, what would tell the participant a message arrived: a chat notice shown,
 * the chat sound played, an unread count shown on the chat button.
 */
export const recordChatAlerts = async (page: Page): Promise<void> => {
	await page.addInitScript(() => {
		const alerts = { notices: 0, sounds: 0, unread: 0 };
		(window as unknown as { __chatAlerts: typeof alerts }).__chatAlerts = alerts;

		const play = HTMLMediaElement.prototype.play;

		HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
			if (this.src.includes('chat-message')) alerts.sounds++;

			return play.call(this);
		};

		const seen = new WeakSet<Element>();
		new MutationObserver(() => {
			document
				.querySelectorAll(
					'.ov-notification[data-kind="chat-message"], .ov-notification[data-kind="chat-mention"]'
				)
				.forEach((notice) => {
					if (!seen.has(notice)) {
						seen.add(notice);
						alerts.notices++;
					}
				});

			const badge = document.querySelector('#chat-panel-btn .mat-badge-content');

			if (badge?.textContent?.trim() && badge.getBoundingClientRect().width > 0) alerts.unread++;
		}).observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
	});
};

/**
 * What {@link recordChatAlerts} recorded.
 */
export const chatAlerts = (page: Page): Promise<{ notices: number; sounds: number; unread: number }> =>
	page.evaluate(
		() => (window as unknown as { __chatAlerts: { notices: number; sounds: number; unread: number } }).__chatAlerts
	);

/**
 * Counts, from now on, the requests the page makes for the chat history, which is what tells that the client did
 * not ask for it, whatever the chat shows.
 */
export const trackChatHistoryRequests = (page: Page): (() => number) => {
	let count = 0;

	page.on('request', (request) => {
		if (/\/chat\/messages\?/.test(request.url())) count++;
	});

	return () => count;
};

/** The connection a participant's browser opens to have their messages saved. */
export const CHAT_SAVING_CONNECTION = new RegExp(`/internal-api/v1/ws\\?.*${MEET_CHAT_SAVE_CREDENTIAL}=`);

/**
 * Follows, from before the page loads, the confirmations the server sends on the page's saving connection. The
 * returned function waits until the server confirmed a message.
 */
export const trackChatSavedConfirmation = async (page: Page): Promise<() => Promise<void>> => {
	let confirm!: () => void;
	const confirmed = new Promise<void>((resolve) => (confirm = resolve));
	await page.routeWebSocket(CHAT_SAVING_CONNECTION, (connection) => {
		const server = connection.connectToServer();

		server.onMessage((message) => {
			if (typeof message === 'string' && message.includes(`"${MeetChatSaveMessageType.SAVED}"`)) confirm();

			connection.send(message);
		});
	});

	return () => confirmed;
};

/**
 * Makes the page ignore the server's confirmations that it stored a message, from before the page loads, so every
 * message its participant sends stays unconfirmed, as when the server cannot store it.
 */
export const ignoreChatSavedConfirmations = async (page: Page): Promise<void> => {
	await page.routeWebSocket(CHAT_SAVING_CONNECTION, (connection) => {
		const server = connection.connectToServer();

		server.onMessage((message) => {
			if (typeof message === 'string' && message.includes(`"${MeetChatSaveMessageType.SAVED}"`)) return;

			connection.send(message);
		});
	});
};

/** The row of the chat that shows the message with this text, with its actions and its reactions. */
export const chatRow = (page: Page, text: string) =>
	page.locator('#chat-container ov-chat-message-actions', { hasText: text });

/** The bar of actions of the message with this text, whether it is shown or not. */
export const chatActionBar = (page: Page, text: string) => chatRow(page, text).locator('.actions');

/** The items of the menu that is open. */
export const chatMenuItems = (page: Page) => page.locator('.mat-mdc-menu-panel [role="menuitem"]');

/** What a participant who is over the message sees offered: its bar, the reactions and its menu. */
export const expectActionsOffered = async (page: Page, text: string, reactions: boolean): Promise<void> => {
	const bar = chatActionBar(page, text);

	await expect(bar).toBeVisible();
	await expect(bar.locator('.more-button')).toBeVisible();
	await expect(bar.locator('.react-button')).toHaveCount(reactions ? 1 : 0);
	await expect(bar.locator('.reply-button')).toHaveCount(reactions ? 1 : 0);
};

/** Opens the menu of the message from its bar, which is shown while the pointer is over the message. */
export const openMessageMenu = async (page: Page, text: string): Promise<void> => {
	await chatRow(page, text).hover();
	await chatActionBar(page, text).locator('.more-button').click();
	await expect(chatMenuItems(page).first()).toBeVisible();
};

/** Reacts to the message with this text from its bar, the way a participant does with the pointer. */
export const reactToMessage = async (page: Page, text: string, reaction: string): Promise<void> => {
	await chatRow(page, text).hover();
	await chatActionBar(page, text).locator('.react-button').click();
	await chatRow(page, text).locator(`.picker-option[data-reaction="${reaction}"]`).click();
};

/** The chip under the message that shows this reaction. */
export const reactionChip = (page: Page, text: string, reaction: string) =>
	chatRow(page, text).locator(`.reaction-chip[data-reaction="${reaction}"]`);

/** Asserts the message shows the reaction with this count, or none when the count is 0. */
export const expectReactionCount = async (page: Page, text: string, reaction: string, count: number): Promise<void> => {
	const chip = reactionChip(page, text, reaction);

	if (count === 0) {
		await expect(chip).toHaveCount(0);
	} else {
		await expect(chip.locator('span').last()).toHaveText(String(count));
	}
};

/** Asserts the message shows no reaction at all. */
export const expectNoReactions = async (page: Page, text: string): Promise<void> => {
	await expect(chatRow(page, text)).toHaveCount(1);
	await expect(chatRow(page, text).locator('.reaction-chip')).toHaveCount(0);
};

/**
 * The row of the message whose own text is exactly this one, which a reply that quotes it is not: a quote is no
 * part of the text of a message.
 */
export const messageRow = (page: Page, text: string) =>
	page.locator('#chat-container ov-chat-message-actions').filter({
		has: page.locator('.chat-message p', {
			hasText: new RegExp(`^\\s*${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`)
		})
	});

/** The banner the input shows while it replies to a message. */
export const replyingBanner = (page: Page) => page.locator('#chat-reply-banner');

/** The quote above the reply with this text. */
export const replyQuote = (page: Page, replyText: string) => messageRow(page, replyText).locator('.reply-quote');

/** Asserts the reply with this text quotes the original with this sender name and text. */
export const expectQuoteOf = async (page: Page, replyText: string, name: string, text: string): Promise<void> => {
	await expect(replyQuote(page, replyText).locator('.reply-quote-name')).toHaveText(name);
	await expect(replyQuote(page, replyText).locator('.reply-quote-text')).toHaveText(text);
};

/** Asserts the quote above the reply with this text shows only this note, with no sender name and no text. */
export const expectQuoteNote = async (page: Page, replyText: string, note: string): Promise<void> => {
	await expect(replyQuote(page, replyText)).toHaveText(note);
};

/** Starts replying to the message with this text from its bar, which is shown while the pointer is over it. */
export const startReplyingFromBar = async (page: Page, text: string): Promise<void> => {
	await messageRow(page, text).hover();
	await messageRow(page, text).locator('.actions .reply-button').click();
	await expect(replyingBanner(page)).toBeVisible();
};

/** Starts replying to the message with this text from its menu. */
export const startReplyingFromMenu = async (page: Page, text: string): Promise<void> => {
	await messageRow(page, text).hover();
	await messageRow(page, text).locator('.actions .more-button').click();
	await page.locator('.mat-mdc-menu-panel .reply-action').click();
	await expect(replyingBanner(page)).toBeVisible();
};

/** Chooses the action of the menu of the message whose own text is exactly this one. */
const chooseFromMenuOf = async (page: Page, text: string, action: string): Promise<void> => {
	await messageRow(page, text).hover();
	await messageRow(page, text).locator('.actions .more-button').click();
	await page.locator(`.mat-mdc-menu-panel .${action}`).click();
};

/** Edits the own message with this text to `newText`, from its menu and the input. */
export const editMessageTo = async (page: Page, text: string, newText: string): Promise<void> => {
	await chooseFromMenuOf(page, text, 'edit-action');
	await expect(chatInput(page)).toHaveValue(text);
	await chatInput(page).fill(newText);
	await chatInput(page).press('Enter');
};

/** Deletes the message whose own text is exactly this one, not a reply that quotes it, confirming the question. */
export const deleteMessageWithText = async (page: Page, text: string): Promise<void> => {
	await chooseFromMenuOf(page, text, 'delete-action');
	await confirmDeletion(page);
};

/** The chat input of the open panel. */
export const chatInput = (page: Page) => page.locator('#chat-input');

/** The banner the input shows while it edits a message. */
export const editingBanner = (page: Page) => page.locator('#chat-editing-banner');

/** Opens the message in the input for editing from its menu. */
export const startEditingFromMenu = async (page: Page, text: string): Promise<void> => {
	await openMessageMenu(page, text);
	await page.locator('.mat-mdc-menu-panel .edit-action').click();
	await expect(editingBanner(page)).toBeVisible();
};

/** Replaces the text of the input and presses Enter, which saves the edit that is open. */
export const submitInputWithEnter = async (page: Page, text: string): Promise<void> => {
	await chatInput(page).fill(text);
	await chatInput(page).press('Enter');
};

/** The "edited" mark by the time of the message with this text. */
export const editedMark = (page: Page, text: string) => chatRow(page, text).locator('.edited-mark');

/** Asserts the message with this text is shown marked "edited". */
export const expectEdited = async (page: Page, text: string): Promise<void> => {
	await expect(chatRow(page, text)).toHaveCount(1);
	await expect(editedMark(page, text)).toHaveText('edited');
};

/** Asserts the message with this text is shown and not marked "edited". */
export const expectNotEdited = async (page: Page, text: string): Promise<void> => {
	await expect(chatRow(page, text)).toHaveCount(1);
	await expect(editedMark(page, text)).toHaveCount(0);
};

/** The question, inside the chat panel, that asks before a message is deleted. */
export const deleteDialog = (page: Page) => page.locator('#chat-container .delete-confirm');

/** Chooses Delete in the menu of the message with this text, which asks for confirmation inside the chat panel. */
export const deleteFromMenu = async (page: Page, text: string): Promise<void> => {
	await openMessageMenu(page, text);
	await page.locator('.mat-mdc-menu-panel .delete-action').click();
	await expect(deleteDialog(page)).toContainText('Delete this message?');
};

/** Answers the confirmation with Delete. */
export const confirmDeletion = async (page: Page): Promise<void> => {
	await deleteDialog(page).locator('.confirm-button').click();
	await expect(deleteDialog(page)).toHaveCount(0);
};

/** Deletes the message with this text from its menu, confirming the question. */
export const deleteMessage = async (page: Page, text: string): Promise<void> => {
	await deleteFromMenu(page, text);
	await confirmDeletion(page);
};

/** The lines that stand in the place of deleted messages, each with its row. */
export const deletedRows = (page: Page) =>
	page.locator('#chat-container ov-chat-message-actions', { has: page.locator('.deleted-message') });

/** Asserts the chat shows exactly these deleted lines, in order. */
export const expectDeletedLines = async (page: Page, lines: string[]): Promise<void> => {
	await expect(deletedRows(page).locator('.deleted-message span')).toHaveText(lines);
};

/** What a deleted message reads, when its sender deleted it and when a moderator did. */
export const DELETED_BY_AUTHOR = 'This message was deleted';
export const DELETED_BY_MODERATOR = 'A moderator deleted this message';
export const DELETED_BY_SYSTEM = 'Message deleted';

/** The text the browser's clipboard holds. */
export const readClipboard = (page: Page): Promise<string> => page.evaluate(() => navigator.clipboard.readText());

/** The context options of a participant whose page can read the clipboard. */
export const CLIPBOARD_PERMISSIONS = { permissions: ['clipboard-read', 'clipboard-write'] };

type LiveKitConnection = { url: string; token: string };

/**
 * Follows, from before the page joins, the connection to the media server the page makes, which is what a client of
 * that participant that bypasses the meeting interface would use.
 */
export const trackLiveKitConnection = (page: Page): (() => Promise<LiveKitConnection>) => {
	let connection: LiveKitConnection | undefined;

	page.on('websocket', (socket) => {
		const url = new URL(socket.url());
		const token = url.searchParams.get('access_token');

		if (token) connection = { url: `${url.protocol}//${url.host}`, token };
	});

	return async () => {
		await expect.poll(() => connection, { timeout: 20_000 }).toBeDefined();
		return connection!;
	};
};

/** The identity of the participant a connection belongs to, which is the subject of its token. */
export const participantIdentityOf = ({ token }: LiveKitConnection): string =>
	JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).sub;

type ModifiedClientOptions = {
	/** Who the media server delivers the message to, instead of everyone the participant may reach. */
	destinationIdentities?: string[];
	/** Publishes a data packet carrying `text`, as the server's signals travel, instead of a text stream. */
	asPacket?: boolean;
	/** Encrypts what it sends with the key of an end-to-end encrypted room. */
	e2eeKey?: string;
	/** Asks the media server to set these attributes on the participant before it sends. */
	attributes?: Record<string, string>;
	/** Attributes of the text stream. */
	streamAttributes?: Record<string, string>;
};

/**
 * Connects to the meeting as the participant of `connection` with a client of its own and publishes `text` on
 * `topic`, as a modified client does. It replaces the participant's own page in the meeting.
 */
export const sendFromModifiedClient = async (
	browser: Browser,
	connection: LiveKitConnection,
	topic: string,
	text: string,
	options: ModifiedClientOptions = {}
): Promise<void> => {
	const page = await browser.newPage();

	try {
		// livekit-client needs a secure context, and Chrome lets only a page served from the local network reach LiveKit.
		await page.goto(`${MEET_BASE_URL}/health`);
		await page.addScriptTag({ path: require.resolve('livekit-client') });
		await page.evaluate(
			async ({ url, token, topic, text, options, workerUrl }) => {
				const { Room, ExternalE2EEKeyProvider } = (
					window as unknown as { LivekitClient: typeof import('livekit-client') }
				).LivekitClient;
				const keyProvider = new ExternalE2EEKeyProvider();
				const room = options.e2eeKey
					? new Room({ encryption: { keyProvider, worker: new Worker(workerUrl, { type: 'module' }) } })
					: new Room();

				if (options.e2eeKey) {
					await keyProvider.setKey(options.e2eeKey);
					await room.setE2EEEnabled(true);
				}

				await room.connect(url, token);
				const { destinationIdentities, attributes, streamAttributes } = options;

				if (attributes) await room.localParticipant.setAttributes(attributes).catch(() => undefined);

				if (options.asPacket) {
					await room.localParticipant
						.publishData(new TextEncoder().encode(text), { topic, reliable: true, destinationIdentities })
						.catch(() => undefined);
				} else {
					await room.localParticipant
						.sendText(text, { topic, destinationIdentities, attributes: streamAttributes })
						.catch(() => undefined);
				}

				await new Promise((resolve) => setTimeout(resolve, 1_000));
				await room.disconnect();
			},
			{
				...connection,
				topic,
				text,
				options,
				workerUrl: `${MEET_BASE_URL}/assets/livekit/livekit-client.e2ee.worker.mjs`
			}
		);
	} finally {
		await page.close();
	}
};

/**
 * Connects to the meeting as the participant of `connection` with a client of its own that listens to every data
 * message, and returns its page: {@link receivedDataChannelText} reads what the media server delivered to it. It
 * replaces the participant's own page in the meeting, and the caller closes it.
 */
export const listenFromModifiedClient = async (browser: Browser, connection: LiveKitConnection): Promise<Page> => {
	const page = await browser.newPage();

	await recordDataChannelMessages(page);
	await page.goto(`${MEET_BASE_URL}/health`);
	await page.addScriptTag({ path: require.resolve('livekit-client') });
	await page.evaluate(async ({ url, token }) => {
		const client = window as unknown as { LivekitClient: typeof import('livekit-client'); listener: unknown };
		const room = new client.LivekitClient.Room();
		client.listener = room;
		await room.connect(url, token);
	}, connection);

	return page;
};

/** The notice of a message that mentions the participant, raised with the chat panel closed. */
export const mentionNotice = (page: Page) => page.locator(MENTION_NOTIFICATION);

/** The field of the mention notice to reply from. */
export const mentionNoticeReply = (page: Page) => mentionNotice(page).locator('.notification-reply input');

/** The mark the chat button shows while an unread message mentions the participant. */
export const mentionMark = (page: Page) => page.locator('#chat-panel-btn .mention-mark');

/** The list of the participants the chat input offers to mention. */
export const mentionOptions = (page: Page) => page.locator('#chat-mention-list .mention-option');

/** What each entry of the list reads: the name, and the detail that tells equal names apart when it shows one. */
export const mentionOptionNames = (page: Page) => mentionOptions(page).locator('.mention-option-name');

/**
 * Types `text` in the chat input, the way a participant does, so the `@` list follows what is typed.
 */
export const typeInChat = async (page: Page, text: string): Promise<void> => {
	await chatInput(page).fill(text);
};

/** Types `before` and an `@` with `query`, and inserts the first entry of the list with Enter. */
export const insertMention = async (page: Page, before: string, query: string): Promise<void> => {
	await typeInChat(page, `${before}@${query}`);
	await expect(mentionOptions(page).first()).toBeVisible();
	await chatInput(page).press('Enter');
	await expect(mentionOptions(page)).toHaveCount(0);
};

/** Types and sends a message that mentions the first participant the list offers for `query`. */
export const sendMention = async (page: Page, before: string, query: string, after = ''): Promise<void> => {
	await insertMention(page, before, query);

	if (after) await chatInput(page).pressSequentially(after);

	await page.locator('#send-btn').click();
};

/** The row of a message, highlighted when it mentions the participant. */
export const mentionedMessage = (page: Page, text: string) => messageRow(page, text).locator('.chat-message.mentioned');

/** The `@name` highlighted in the message with this text. */
export const mentionSpans = (page: Page, text: string) => messageRow(page, text).locator('.chat-message .mention');

/** Opens the chat from the action of the mention notice, the way a participant does. */
export const openMentionFromNotice = async (page: Page): Promise<void> => {
	await mentionNotice(page).locator('.notification-action').click();
};

/** The emoji button of the chat input. */
export const emojiButton = (page: Page) => page.locator('#emoji-btn');

/** The emoji picker above the chat input, when it is open. */
export const emojiPicker = (page: Page) => page.locator('ov-chat-emoji-picker emoji-picker');

/** The button of the picker's grid, or of its search results, with this emoji. */
export const emojiOf = (page: Page, emoji: string) =>
	emojiPicker(page).locator(`.tabpanel button.emoji:text-is("${emoji}")`);

/** The characters counter of the chat input, which shows from 450 characters. */
export const charactersCounter = (page: Page) => page.locator('#chat-char-counter');

/** Opens the emoji picker with its button and waits for it to show its emoji. */
export const openEmojiPicker = async (page: Page): Promise<void> => {
	await emojiButton(page).click();
	await expect(emojiPicker(page).locator('.tabpanel button.emoji').first()).toBeVisible();
};

/** Picks an emoji of the open picker, looking it up by `query` in the search field when it is not on screen. */
export const pickEmoji = async (page: Page, emoji: string, query?: string): Promise<void> => {
	if (query) {
		await emojiPicker(page).locator('input.search').fill(query);
		await expect(emojiPicker(page).locator('[role="option"]').first()).toBeVisible();
	}

	await emojiOf(page, emoji).first().click();
};

/** Opens the chat panel from the toolbar, or from the menu of a screen too narrow to hold the toolbar button. */
export const openChatListFromAnyScreen = async (page: Page): Promise<void> => {
	const container = page.locator('#chat-container');

	if (await page.locator('#chat-panel-btn').isVisible()) {
		if (!(await container.isVisible())) await page.locator('#chat-panel-btn').click();
	} else {
		await page.locator('.fab-menu-trigger').click();
		await page.locator('.panel-menu-item', { hasText: 'chat' }).click();
	}

	await expect(container).toBeVisible();
};

/** Opens the chat from the toolbar, or from the menu of a screen too narrow to hold the toolbar button. */
export const openChatFromAnyScreen = async (page: Page): Promise<void> => {
	await openChatListFromAnyScreen(page);
	await enterEveryoneChat(page);
};

/** The back arrow of the chat panel, which goes from a chat to the list of chats. */
export const chatBackButton = (page: Page) => page.locator('#chat-container .panel-back-button');

/** Opens the moderators chat of a participant who reads both chats, from the list, whatever the panel shows. */
export const openModeratorsChat = async (page: Page): Promise<void> => {
	await openChatListFromAnyScreen(page);
	await openChatOf(page, 'moderators');
};

/** Goes from the chat on screen to the other one of a participant who reads both, through the list. */
export const openChatOf = async (page: Page, channel: MeetChatChannel): Promise<void> => {
	if (!(await page.locator('#chat-list').isVisible())) await chatBackButton(page).click();

	await chatRowOf(page, channel).click();
	await expect(page.locator(`#chat-container .chat-icon[data-channel="${channel}"]`)).toBeVisible();
};

/** Whether the screen is one whose main pointer is coarse and cannot hover, as a phone's. */
export const hasTouchScreen = (page: Page): Promise<boolean> =>
	page.evaluate(() => matchMedia('(hover: none) and (pointer: coarse)').matches);

/** The line above the input of the open chat that says who is typing in it, empty when nobody is. */
export const typingNotice = (page: Page) => page.locator('#chat-typing-notice');

/** What the row of a chat in the list reads: the last message, or who is typing in the chat while someone is. */
export const chatRowPreview = (page: Page, channel: MeetChatChannel) =>
	chatRowOf(page, channel).locator('.chat-preview');

/** Asserts the open chat says who is typing, as the person reads it. */
export const expectTyping = async (page: Page, text: string, timeout?: number): Promise<void> => {
	await expect(typingNotice(page)).toHaveText(text, { timeout });
};

/** Asserts the open chat says nobody is typing. */
export const expectNoTyping = async (page: Page, timeout?: number): Promise<void> => {
	await expect(typingNotice(page)).toHaveText('', { timeout });
};
