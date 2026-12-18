import { EmbeddedCommandErrorCode, EmbeddedEventName, LeftEventReason } from '@openvidu-meet/typings';
import { writeFileSync } from 'node:fs';
import { Browser, BrowserContext, expect, Page, test } from '@playwright/test';
import { createRoom, deleteRooms, sendChatSystemMessage } from '../helpers/meet-api.helper';
import {
	chatDeleteMessageCommand,
	chatEditMessageCommand,
	chatMessageDeletedLocator,
	chatMessageId,
	chatMessageReactionsChangedLocator,
	chatMessageReceivedLocator,
	chatMessageUpdatedLocator,
	chatPanelRow,
	chatReplyQuote,
	chatReactToMessageCommand,
	chatSendMessageCommand,
	CommandFile,
	commandResultLocator,
	deletedChatLines,
	endMeetingLegacyCommand,
	endMeetingCommand,
	eventLocator,
	eventPayloadField,
	expectEvent,
	joinedParticipantIdentity,
	kickParticipantCommand,
	openMeeting,
	openMeetingAtMediaSetup,
	participantMuteCommand,
	pdfFile,
	recordingStartCommand,
	recordingStopCommand,
	resultOf,
	sendChatFromPanel
} from '../helpers/testapp.helper';

const { PERMISSION_DENIED, NOT_AVAILABLE, INVALID_PARAMETERS, NOT_FOUND, FAILED } = EmbeddedCommandErrorCode;

const failure = (code: EmbeddedCommandErrorCode) => ({
	success: false,
	error: { code, message: expect.any(String) }
});

const collectConsole = (page: Page, type: 'warning' | 'error'): string[] => {
	const messages: string[] = [];
	page.on('console', (message) => {
		if (message.type() === type) messages.push(message.text());
	});
	return messages;
};

const joinParticipant = async (
	browser: Browser,
	room: string,
	options: Parameters<typeof openMeeting>[2]
): Promise<{ page: Page; context: BrowserContext; identity: string }> => {
	const context = await browser.newContext();
	const page = await context.newPage();
	await openMeeting(page, room, options);
	const identity = await joinedParticipantIdentity(page);
	return { page, context, identity };
};

// The result of a command is the element's: Meet in an iframe sends no reply, so the results are asserted on the
// webcomponent and the iframe is asserted to stay silent below.
test.describe('Command results E2E Tests [webcomponent]', () => {
	const createdRoomIds: string[] = [];
	let roomId: string;

	const newRoom = async (options: Parameters<typeof createRoom>[0] = {}): Promise<string> => {
		const { roomId: id } = await createRoom(options);
		createdRoomIds.push(id);
		return id;
	};

	test.beforeEach(async () => {
		roomId = await newRoom();
	});

	test.afterAll(async () => {
		await deleteRooms(createdRoomIds);
	});

	test.describe('commands of the meeting', () => {
		test('should resolve a command that runs with success once the server answered', async ({ page, browser }) => {
			await openMeeting(page, roomId, { role: 'moderator', name: 'Host' });
			const speaker = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Speaker' });

			const result = await resultOf(page, 'participantMute', () =>
				participantMuteCommand(page, speaker.identity, 'audio')
			);

			expect(result).toEqual({ success: true });

			await speaker.context.close();
		});

		test('should resolve not_found, and log the error, when the server refuses the action', async ({ page }) => {
			const errors = collectConsole(page, 'error');
			await openMeeting(page, roomId, { role: 'moderator', name: 'Host' });

			const result = await resultOf(page, 'participantKick', () => kickParticipantCommand(page, 'nobody-here'));

			expect(result).toEqual(failure(NOT_FOUND));
			await expect.poll(() => errors.some((error) => error.includes('participantKick'))).toBe(true);
		});

		test('should resolve permission_denied, and warn, for a participant without the permission', async ({
			page,
			browser
		}) => {
			const warnings = collectConsole(page, 'warning');
			await openMeeting(page, roomId, { role: 'speaker', name: 'Speaker' });
			const moderator = await joinParticipant(browser, roomId, { role: 'moderator', name: 'Moderator' });

			const result = await resultOf(page, 'participantMute', () =>
				participantMuteCommand(page, moderator.identity, 'audio')
			);

			expect(result).toEqual(failure(PERMISSION_DENIED));
			await expect
				.poll(() => warnings.some((warning) => warning.includes("'participantMute' permission")))
				.toBe(true);

			await moderator.context.close();
		});

		test('should resolve not_available before the participant has joined the meeting', async ({ page }) => {
			await openMeetingAtMediaSetup(page, roomId, { role: 'moderator', name: 'Host' });

			const result = await resultOf(page, 'meetingEnd', () => endMeetingCommand(page));

			expect(result).toEqual(failure(NOT_AVAILABLE));
		});

		test('should resolve not_available for a feature the room has switched off', async ({ page }) => {
			const recordingOffRoom = await newRoom({ config: { recording: { enabled: false } } });
			await openMeeting(page, recordingOffRoom, { role: 'moderator', name: 'Host' });

			const result = await resultOf(page, 'recordingStart', () => recordingStartCommand(page));

			expect(result).toEqual(failure(NOT_AVAILABLE));
		});

		test('should resolve not_found when there is no recording to stop', async ({ page }) => {
			await openMeeting(page, roomId, { role: 'moderator', name: 'Host' });

			const result = await resultOf(page, 'recordingStop', () => recordingStopCommand(page));

			expect(result).toEqual(failure(NOT_FOUND));
		});

		test('should resolve failed when the server answers 500', async ({ page }) => {
			await openMeeting(page, roomId, { role: 'moderator', name: 'Host' });
			await page.route('**/api/v1/recordings', (route) =>
				route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
			);

			const result = await resultOf(page, 'recordingStart', () => recordingStartCommand(page));

			expect(result).toEqual(failure(FAILED));
		});

		test('should resolve a deprecated method as its canonical command does', async ({ page }) => {
			await openMeeting(page, roomId, { role: 'speaker', name: 'Speaker' });

			const result = await resultOf(page, 'endMeeting', () => endMeetingLegacyCommand(page));

			expect(result).toEqual(failure(PERMISSION_DENIED));
		});

		test('should leave a host that ignores the result without an unhandled rejection', async ({ page }) => {
			const pageErrors: Error[] = [];
			page.on('pageerror', (error) => pageErrors.push(error));
			await openMeeting(page, roomId, { role: 'speaker', name: 'Speaker' });

			const outcome = await page.evaluate(async () => {
				const rejections: unknown[] = [];
				window.addEventListener('unhandledrejection', (event) => rejections.push(event.reason));
				const element = document.querySelector('openvidu-meet') as unknown as {
					participantKick(identity: string): Promise<unknown>;
				};

				element.participantKick('someone');
				await new Promise((resolve) => setTimeout(resolve, 500));

				return rejections.length;
			});

			expect(outcome).toBe(0);
			expect(pageErrors).toEqual([]);
		});
	});

	test.describe('chat commands', () => {
		/** The host (a moderator), who has joined with a reader who can talk back. */
		const hostWithReader = async (page: Page, browser: Browser, room = roomId) => {
			await openMeeting(page, room, { role: 'moderator', name: 'Host' });
			const reader = await joinParticipant(browser, room, { role: 'speaker', name: 'Reader' });
			return reader;
		};

		test('should resolve chatSendMessage with the message sent, the one the host also receives', async ({
			page,
			browser
		}) => {
			const reader = await hostWithReader(page, browser);

			const result = await resultOf(page, 'chatSendMessage', () => chatSendMessageCommand(page, 'hello'));

			expect(result.success).toBe(true);
			const received = chatMessageReceivedLocator(page, 'hello');
			await expect(received).toHaveCount(1, { timeout: 15_000 });
			expect(result.success && result.data).toEqual(
				expect.objectContaining({
					messageId: await eventPayloadField(received, 'messageId'),
					text: 'hello',
					participant: expect.objectContaining({ participantName: 'Host' })
				})
			);

			await reader.context.close();
		});

		test.describe('chatSendMessage with files', () => {
			const plan = () => pdfFile('plan.pdf');
			const sendFiles = (page: Page, files: CommandFile[] | string[] = [plan()], text = 'the plan') =>
				resultOf(page, 'chatSendMessage', () => chatSendMessageCommand(page, text, '', '', files));

			const expectNobodyReceived = async (reader: { page: Page }) => {
				await expect(eventLocator(reader.page, EmbeddedEventName.CHAT_MESSAGE_RECEIVED)).toHaveCount(0);
			};

			test('should resolve with the message sent, its files included, the one the host also receives', async ({
				page,
				browser
			}) => {
				const reader = await hostWithReader(page, browser);

				const result = await sendFiles(page);

				const received = chatMessageReceivedLocator(page, 'the plan');
				await expect(received).toHaveCount(1, { timeout: 15_000 });
				expect(result.success && result.data).toEqual(
					expect.objectContaining({
						messageId: await eventPayloadField(received, 'messageId'),
						text: 'the plan',
						files: [
							expect.objectContaining({
								name: 'plan.pdf',
								fileId: await eventPayloadField(received, 'fileId')
							})
						]
					})
				);

				await reader.context.close();
			});

			test('should resolve with an empty text when only files are sent', async ({ page, browser }) => {
				const reader = await hostWithReader(page, browser);

				const result = await sendFiles(page, [plan()], '');

				expect(result.success && result.data).toEqual(
					expect.objectContaining({ text: '', files: [expect.objectContaining({ name: 'plan.pdf' })] })
				);

				await reader.context.close();
			});

			test('should resolve invalid_parameters, warn and send nothing for a file over the limit', async ({
				page,
				browser
			}, testInfo) => {
				const warnings = collectConsole(page, 'warning');
				const reader = await hostWithReader(page, browser);
				const [small, demo] = [testInfo.outputPath('plan.pdf'), testInfo.outputPath('demo.pdf')];
				writeFileSync(small, plan().buffer);
				writeFileSync(demo, Buffer.alloc(51 * 1024 * 1024));

				expect(await sendFiles(page, [small, demo], 'both')).toEqual(failure(INVALID_PARAMETERS));
				await expect.poll(() => warnings.some((warning) => warning.includes('chatSendMessage'))).toBe(true);
				await expectNobodyReceived(reader);

				await reader.context.close();
			});

			test('should resolve invalid_parameters for eleven files', async ({ page, browser }) => {
				const reader = await hostWithReader(page, browser);
				const eleven = Array.from({ length: 11 }, (_, i) => pdfFile(`f${i}.pdf`));

				expect(await sendFiles(page, eleven)).toEqual(failure(INVALID_PARAMETERS));
				await expectNobodyReceived(reader);

				await reader.context.close();
			});

			test('should resolve invalid_parameters for a program renamed to report.pdf, sending nothing', async ({
				page,
				browser
			}) => {
				const reader = await hostWithReader(page, browser);
				const program = {
					name: 'report.pdf',
					mimeType: 'application/pdf',
					buffer: Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03])
				};

				expect(await sendFiles(page, [plan(), program])).toEqual(failure(INVALID_PARAMETERS));
				await expectNobodyReceived(reader);

				await reader.context.close();
			});

			test('should resolve permission_denied without fileShare, sending nothing', async ({ page, browser }) => {
				const noFilesRoom = await newRoom({ roles: { moderator: { permissions: { fileShare: false } } } });
				const reader = await hostWithReader(page, browser, noFilesRoom);

				expect(await sendFiles(page)).toEqual(failure(PERMISSION_DENIED));
				await expectNobodyReceived(reader);

				await reader.context.close();
			});

			test('should resolve not_available when the room has files off, sending nothing', async ({
				page,
				browser
			}) => {
				const filesOffRoom = await newRoom({ config: { file: { enabled: false } } });
				const reader = await hostWithReader(page, browser, filesOffRoom);

				expect(await sendFiles(page)).toEqual(failure(NOT_AVAILABLE));
				await expectNobodyReceived(reader);

				await reader.context.close();
			});
		});

		test('should resolve not_available when the room has its chat disabled', async ({ page }) => {
			const noChatRoom = await newRoom({ config: { chat: { enabled: false } } });
			await openMeeting(page, noChatRoom, { role: 'moderator', name: 'Host' });

			const result = await resultOf(page, 'chatSendMessage', () => chatSendMessageCommand(page, 'hello'));

			expect(result).toEqual(failure(NOT_AVAILABLE));
		});

		test('should resolve permission_denied without chatWrite, and without chatRead', async ({ page, browser }) => {
			const readOnlyRoom = await newRoom({ roles: { speaker: { permissions: { chatWrite: false } } } });
			await openMeeting(page, readOnlyRoom, { role: 'speaker', name: 'Read only' });

			expect(await resultOf(page, 'chatSendMessage', () => chatSendMessageCommand(page, 'hello'))).toEqual(
				failure(PERMISSION_DENIED)
			);

			const noReadRoom = await newRoom({
				roles: { speaker: { permissions: { chatRead: false, chatWrite: true } } }
			});
			const context = await browser.newContext();
			const noReadPage = await context.newPage();
			await openMeeting(noReadPage, noReadRoom, { role: 'speaker', name: 'No read' });

			expect(
				await resultOf(noReadPage, 'chatSendMessage', () => chatSendMessageCommand(noReadPage, 'hello'))
			).toEqual(failure(PERMISSION_DENIED));

			await context.close();
		});

		test('should resolve invalid_parameters for a text of 501 characters, and not_found for a reply to an unknown message', async ({
			page,
			browser
		}) => {
			const warnings = collectConsole(page, 'warning');
			const reader = await hostWithReader(page, browser);

			expect(
				await resultOf(page, 'chatSendMessage', () => chatSendMessageCommand(page, 'a'.repeat(501)))
			).toEqual(failure(INVALID_PARAMETERS));
			expect(
				await resultOf(page, 'chatSendMessage', () => chatSendMessageCommand(page, 'reply', 'unknown-id'))
			).toEqual(failure(NOT_FOUND));
			expect(warnings.filter((warning) => warning.includes('chatSendMessage'))).toHaveLength(2);
			await expect(eventLocator(page, EmbeddedEventName.CHAT_MESSAGE_RECEIVED)).toHaveCount(0);

			await reader.context.close();
		});

		test('should resolve invalid_parameters for a reply or a reaction to a system message', async ({
			page,
			browser
		}) => {
			const reader = await hostWithReader(page, browser);

			const system = await sendChatSystemMessage(roomId, 'maintenance soon');
			await expect(chatMessageReceivedLocator(page, 'maintenance soon')).toHaveCount(1, { timeout: 15_000 });
			const asReply = await resultOf(page, 'chatSendMessage', () =>
				chatSendMessageCommand(page, 'noted', system.messageId)
			);
			const asReaction = await resultOf(page, 'chatReactToMessage', () =>
				chatReactToMessageCommand(page, system.messageId, 'thumbs_up')
			);

			expect(asReply).toEqual(failure(INVALID_PARAMETERS));
			expect(asReaction).toEqual(failure(INVALID_PARAMETERS));

			await reader.context.close();
		});

		test('should resolve chatReactToMessage and chatEditMessage with their codes, changing nothing on a refusal', async ({
			page,
			browser
		}) => {
			const reader = await hostWithReader(page, browser);
			await sendChatFromPanel(reader.page, 'webcomponent', 'ready?');
			const readerMessageId = await chatMessageId(page, 'ready?');

			expect(
				await resultOf(page, 'chatReactToMessage', () =>
					chatReactToMessageCommand(page, readerMessageId, 'thumbs_up')
				)
			).toEqual({ success: true });
			expect(
				await resultOf(page, 'chatReactToMessage', () => chatReactToMessageCommand(page, readerMessageId, '👍'))
			).toEqual(failure(INVALID_PARAMETERS));
			expect(
				await resultOf(page, 'chatEditMessage', () => chatEditMessageCommand(page, readerMessageId, 'changed'))
			).toEqual(failure(PERMISSION_DENIED));
			expect(
				await resultOf(page, 'chatEditMessage', () => chatEditMessageCommand(page, 'unknown-id', 'changed'))
			).toEqual(failure(NOT_FOUND));
			await expect(chatPanelRow(reader.page, 'webcomponent', 'ready?')).toBeVisible();

			await reader.context.close();
		});

		test('should resolve success both times the same reaction is sent, changing the message once', async ({
			page,
			browser
		}) => {
			const reader = await hostWithReader(page, browser);
			await sendChatFromPanel(reader.page, 'webcomponent', 'ready?');
			const messageId = await chatMessageId(page, 'ready?');

			const first = await resultOf(page, 'chatReactToMessage', () =>
				chatReactToMessageCommand(page, messageId, 'thumbs_up')
			);
			await expect(chatMessageReactionsChangedLocator(page, messageId)).toHaveCount(1, { timeout: 15_000 });
			const second = await resultOf(page, 'chatReactToMessage', () =>
				chatReactToMessageCommand(page, messageId, 'thumbs_up')
			);

			expect(first).toEqual({ success: true });
			expect(second).toEqual({ success: true });
			await expect(chatMessageReactionsChangedLocator(page, messageId)).toHaveCount(1);

			await reader.context.close();
		});

		test('should resolve success for an edit to the text the message has, sending no update', async ({
			page,
			browser
		}) => {
			const reader = await hostWithReader(page, browser);
			await chatSendMessageCommand(page, 'see you at 5');
			const messageId = await chatMessageId(reader.page, 'see you at 5');
			await expect(chatMessageReceivedLocator(page, 'see you at 5')).toHaveCount(1, { timeout: 15_000 });

			const result = await resultOf(page, 'chatEditMessage', () =>
				chatEditMessageCommand(page, messageId, 'see you at 5')
			);

			expect(result).toEqual({ success: true });
			await expect(chatMessageUpdatedLocator(page, messageId)).toHaveCount(0);
			await expect(eventLocator(page, EmbeddedEventName.CHAT_MESSAGE_UPDATED)).toHaveCount(0);

			await reader.context.close();
		});

		test('should resolve chatSendMessage for a reply to a message, quoting it', async ({ page, browser }) => {
			const reader = await hostWithReader(page, browser);
			await sendChatFromPanel(reader.page, 'webcomponent', 'ready?');
			const messageId = await chatMessageId(page, 'ready?');

			const result = await resultOf(page, 'chatSendMessage', () =>
				chatSendMessageCommand(page, 'yes, at ten', messageId)
			);

			expect(result.success).toBe(true);
			expect(result.success && result.data).toEqual(
				expect.objectContaining({ replyTo: { messageId, participantIdentity: reader.identity } })
			);
			await expect(chatReplyQuote(reader.page, 'webcomponent', 'yes, at ten')).toContainText('ready?', {
				timeout: 15_000
			});
			const received = chatMessageReceivedLocator(page, 'yes, at ten');
			await expect(received).toHaveCount(1, { timeout: 15_000 });
			expect(JSON.parse((await received.textContent()) ?? '{}').replyTo).toEqual({
				messageId,
				participantIdentity: reader.identity
			});

			await reader.context.close();
		});

		test('should resolve chatDeleteMessage with its codes, and succeed on a message that is deleted already', async ({
			page,
			browser
		}) => {
			const noAdminRoom = await newRoom({ roles: { moderator: { permissions: { chatAdmin: false } } } });
			const reader = await hostWithReader(page, browser, noAdminRoom);
			await sendChatFromPanel(reader.page, 'webcomponent', 'ready?');
			const messageId = await chatMessageId(page, 'ready?');

			expect(await resultOf(page, 'chatDeleteMessage', () => chatDeleteMessageCommand(page, messageId))).toEqual(
				failure(PERMISSION_DENIED)
			);
			expect(
				await resultOf(page, 'chatDeleteMessage', () => chatDeleteMessageCommand(page, 'unknown-id'))
			).toEqual(failure(NOT_FOUND));
			await expect(deletedChatLines(reader.page, 'webcomponent')).toHaveCount(0);

			await sendChatFromPanel(page, 'webcomponent', 'mine');
			const ownMessageId = await chatMessageId(page, 'mine');

			expect(
				await resultOf(page, 'chatDeleteMessage', () => chatDeleteMessageCommand(page, ownMessageId))
			).toEqual({ success: true });
			expect(
				await resultOf(page, 'chatDeleteMessage', () => chatDeleteMessageCommand(page, ownMessageId))
			).toEqual({ success: true });
			await expect(chatMessageDeletedLocator(page, ownMessageId)).toHaveCount(1);

			await reader.context.close();
		});
	});
});

test.describe('Command results E2E Tests [iframe]', () => {
	let roomId: string;

	test.beforeEach(async () => {
		({ roomId } = await createRoom());
	});

	test.afterEach(async () => {
		await deleteRooms([roomId]);
	});

	test('should send a message with the flat payload, so every participant holding chatRead sees it', async ({
		page,
		browser
	}) => {
		await openMeeting(page, roomId, { integration: 'iframe', role: 'moderator', name: 'Host' });
		await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
		const reader = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Reader' });

		await chatSendMessageCommand(page, 'hello');

		await expect(chatMessageReceivedLocator(reader.page, 'hello')).toHaveCount(1, { timeout: 15_000 });
		await expect(chatMessageReceivedLocator(page, 'hello')).toHaveCount(1, { timeout: 15_000 });

		await reader.context.close();
	});

	test('should kick the participant and post no reply to the command', async ({ page, browser }) => {
		await openMeeting(page, roomId, { integration: 'iframe', role: 'moderator', name: 'Host' });
		await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
		const speaker = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Speaker' });
		const replies = await page.evaluateHandle(() => {
			const received: unknown[] = [];
			window.addEventListener('message', ({ data }) => {
				if (data && typeof data === 'object' && !('event' in data)) received.push(data);
			});
			return received;
		});

		await kickParticipantCommand(page, speaker.identity);
		await kickParticipantCommand(page, 'nobody-here');

		const speakerLeft = await expectEvent(speaker.page, EmbeddedEventName.LEFT);
		await expect(speakerLeft).toContainText(LeftEventReason.PARTICIPANT_KICKED);
		await expect(commandResultLocator(page, 'participantKick')).toHaveCount(0);
		expect(await replies.evaluate((received) => received.length)).toBe(0);

		await speaker.context.close();
	});
});
