import { chatMessageIdOf, MeetChatStreamAttribute, MeetRoomMemberRole } from '@openvidu-meet/typings';
import { expect, test } from '@playwright/test';
import {
	chatBackButton,
	chatRowOf,
	expectChatMessageCount,
	expectChatMessageTexts,
	expectChatMessageTextAt,
	expectNoChat,
	expectNoChatMessageNotification,
	expectNoTyping,
	expectNoUnreadChatMessages,
	expectTyping,
	expectUnreadChatMessages,
	openChatListFromAnyScreen,
	openChatOf,
	openModeratorsChat,
	participantIdentityOf,
	receivedDataChannelMessageCount,
	receivedDataChannelText,
	recordDataChannelMessages,
	sendChatMessage,
	sendFromModifiedClient,
	toggleChatPanel,
	trackLiveKitConnection,
	trackRoomMemberToken,
	typeInChat
} from './helpers/chat.helper';
import { uploadFile } from './helpers/chat-files.helper';
import {
	expectOwnNameInSettings,
	expectUnmaskedParticipantPanelNames,
	expectUnmaskedVideoGridNames
} from './helpers/e2ee.helper';
import {
	createRoom,
	createRoomAndGetAnonymousAccessUrl,
	createRoomMember,
	deleteRooms
} from './helpers/meet-api.helper';
import { openJoinScreen, openMeeting } from './helpers/meeting-navigation.helper';
import { openMoreOptionsMenu, toggleParticipantsPanel } from './helpers/panels.helper';
import {
	expectHandRaisedNotice,
	expectMutedByModeratorNotification,
	expectMuteButton,
	getParticipantIdByName,
	muteParticipantMedia,
	toggleHand
} from './helpers/participant-management.helper';
import { capturePeerConnections, getPublishedAudioCodecs, waitForRemoteStream } from './helpers/stream.helper';
import { expectHidden, expectVisible } from './helpers/ui-utils.helper';

test.describe('E2EE E2E Tests', () => {
	const createdRoomIds: string[] = [];

	const createE2eeRoom = async (enabled = true): Promise<string> => {
		const { room, accessUrl } = await createRoomAndGetAnonymousAccessUrl({
			config: { e2ee: { enabled } }
		});
		createdRoomIds.push(room.roomId);
		return accessUrl;
	};

	test.afterAll(async () => {
		await deleteRooms(createdRoomIds);
	});

	test.describe('E2EE join screen elements', () => {
		test('should show E2EE key input and badge on the join screen when E2EE is enabled', async ({ page }) => {
			const accessUrl = await createE2eeRoom();

			await openJoinScreen(page, accessUrl);

			// Check for encryption badge with correct text
			await expectVisible(page, '.encryption-badge');
			await expect(page.locator('.encryption-badge')).toContainText('end-to-end encrypted');

			// Check for E2EE key input field with correct attributes
			await expectVisible(page, '#participant-e2eekey-input');
			await expect(page.locator('#participant-e2eekey-input')).toHaveAttribute('type', 'password');
			await expect(page.locator('#participant-e2eekey-input')).toHaveAttribute('required', '');
		});

		test('should hide E2EE elements on the join screen when E2EE is disabled', async ({ page }) => {
			const accessUrl = await createE2eeRoom(false);

			await openJoinScreen(page, accessUrl);

			await expectHidden(page, '.encryption-badge');
			await expectHidden(page, '#participant-e2eekey-input');
		});
	});

	test.describe('E2EE in Meeting', () => {
		test('should show encryption error poster when using wrong E2EE key', async ({ page, browser }) => {
			const key1 = 'correct-key-abc';
			const key2 = 'wrong-key-xyz';
			const accessUrl = await createE2eeRoom();

			const [page2, page3] = await Promise.all([browser.newPage(), browser.newPage()]);

			try {
				// P1 and P3 use key1 (correct), P2 uses key2 (wrong)
				await Promise.all([
					openMeeting(page, accessUrl, { e2eeKey: key1 }),
					openMeeting(page2, accessUrl, { e2eeKey: key2 })
				]);

				// P1 and P2 each see one encryption error poster for the other
				await expect(page.locator('.encryption-error-poster')).toHaveCount(1);
				await expect(page2.locator('.encryption-error-poster')).toHaveCount(1);
				// The undecryptable remote tile renders ONLY the poster: its <video> is removed from
				// the DOM (not merely hidden). Neither viewer has a remote video element mounted.
				await expect(page.locator('.OV_stream.remote .OV_video-element')).toHaveCount(0);
				await expect(page2.locator('.OV_stream.remote .OV_video-element')).toHaveCount(0);

				// P3 joins with key1 (same as P1)
				await openMeeting(page3, accessUrl, { e2eeKey: key1 });

				// P1 and P3 see each other without errors
				await Promise.all([
					waitForRemoteStream(page, 2, { videoCount: 1 }),
					waitForRemoteStream(page3, 2, { videoCount: 1 })
				]);

				// P3 sees encryption error only for P2
				await expect(page3.locator('.encryption-error-poster')).toHaveCount(1);

				// P2 sees errors for both P1 and P3
				await expect(page2.locator('.encryption-error-poster')).toHaveCount(2);

				// Remote <video> elements exist only for correctly-keyed remotes: P1 sees P3 (1, P2 has
				// none), P3 sees P1 (1, P2 has none), P2 (wrong key) can decrypt neither (0).
				await expect(page.locator('.OV_stream.remote .OV_video-element')).toHaveCount(1);
				await expect(page3.locator('.OV_stream.remote .OV_video-element')).toHaveCount(1);
				await expect(page2.locator('.OV_stream.remote .OV_video-element')).toHaveCount(0);
			} finally {
				await Promise.all([page2.close(), page3.close()]);
			}
		});

		test('should decrypt participant names and chat messages with correct E2EE key', async ({ page, browser }) => {
			const e2eeKey = 'shared-encryption-key-456';
			const participant1Name = 'Alice';
			const participant2Name = 'Bob';
			const accessUrl = await createE2eeRoom();

			const page2 = await browser.newPage();

			try {
				await Promise.all([
					openMeeting(page, accessUrl, { e2eeKey, name: participant1Name }),
					openMeeting(page2, accessUrl, { e2eeKey, name: participant2Name })
				]);
				await Promise.all([waitForRemoteStream(page), waitForRemoteStream(page2)]);

				await expect.poll(() => page.locator('.OV_video-element').count()).toBeGreaterThanOrEqual(2);
				await expect.poll(() => page2.locator('.OV_video-element').count()).toBeGreaterThanOrEqual(2);
				await expectHidden(page, '.encryption-error-poster');
				await expectHidden(page2, '.encryption-error-poster');

				// Check names in video grid
				await expectUnmaskedVideoGridNames(page);
				await expectUnmaskedVideoGridNames(page2);

				// Check names in participants panel
				await expectUnmaskedParticipantPanelNames(page, 2);
				await expectUnmaskedParticipantPanelNames(page2, 2);

				// Check own name in settings panel
				await expectOwnNameInSettings(page, participant1Name);
				await expectOwnNameInSettings(page2, participant2Name);

				// Check chat messages
				await toggleChatPanel(page);
				await toggleChatPanel(page2);

				const testMessage1 = `Hello from ${participant1Name}!`;
				await sendChatMessage(page, testMessage1);
				await expectChatMessageCount(page2, 1);
				await expectChatMessageTextAt(page2, 0, testMessage1);

				const testMessage2 = `Hi from ${participant2Name}!`;
				await sendChatMessage(page2, testMessage2);
				await expectChatMessageCount(page, 2);
				await expectChatMessageTextAt(page, 1, testMessage2);
			} finally {
				await page2.close();
			}
		});

		test('should deliver chat only to the participants holding chatRead', async ({ browser }) => {
			const e2eeKey = 'shared-encryption-key-321';
			const room = await createRoom({ config: { e2ee: { enabled: true } } });
			createdRoomIds.push(room.roomId);
			const [sender, reader, nonReader] = await Promise.all([
				createRoomMember(room.roomId, { name: 'sender', baseRole: MeetRoomMemberRole.MODERATOR }),
				createRoomMember(room.roomId, { name: 'reader', baseRole: MeetRoomMemberRole.SPEAKER }),
				createRoomMember(room.roomId, {
					name: 'non-reader',
					baseRole: MeetRoomMemberRole.SPEAKER,
					customPermissions: { chatRead: false }
				})
			]);
			const [senderPage, readerPage, nonReaderPage] = await Promise.all([
				browser.newPage(),
				browser.newPage(),
				browser.newPage()
			]);

			try {
				await Promise.all([recordDataChannelMessages(readerPage), recordDataChannelMessages(nonReaderPage)]);
				await Promise.all([
					openMeeting(senderPage, sender.accessUrl, { e2eeKey }),
					openMeeting(readerPage, reader.accessUrl, { e2eeKey }),
					openMeeting(nonReaderPage, nonReader.accessUrl, { e2eeKey })
				]);
				await waitForRemoteStream(senderPage, 2);

				const readerBefore = await receivedDataChannelMessageCount(readerPage);
				const nonReaderBefore = await receivedDataChannelMessageCount(nonReaderPage);
				const message = 'only for chat readers';
				await toggleChatPanel(senderPage);
				await sendChatMessage(senderPage, message);

				await toggleChatPanel(readerPage);
				await expectChatMessageTextAt(readerPage, 0, message);
				expect(await receivedDataChannelMessageCount(readerPage)).toBeGreaterThan(readerBefore);
				// The media server fans a message out to its recipients at once, so a copy would be here by now
				await nonReaderPage.waitForTimeout(1_000);
				expect(await receivedDataChannelMessageCount(nonReaderPage)).toBe(nonReaderBefore);
			} finally {
				await Promise.all([senderPage.close(), readerPage.close(), nonReaderPage.close()]);
			}
		});

		test('should offer no files in an encrypted meeting of a room that does not share them and refuse an upload from a modified client', async ({
			page
		}) => {
			const e2eeKey = 'shared-encryption-key-987';
			const room = await createRoom({ config: { e2ee: { enabled: true }, file: { enabled: false } } });
			createdRoomIds.push(room.roomId);
			const member = await createRoomMember(room.roomId, {
				name: 'sharer',
				baseRole: MeetRoomMemberRole.MODERATOR
			});
			const roomMemberToken = trackRoomMemberToken(page);

			await openMeeting(page, member.accessUrl, { e2eeKey, videoEnabled: false, audioEnabled: false });
			await toggleChatPanel(page);

			await expect(page.locator('#chat-input')).toBeVisible();
			await expect(page.locator('#attach-btn')).toHaveCount(0);

			const upload = await uploadFile(room.roomId, await roomMemberToken(), { name: 'plan.pdf' });

			expect(upload.status).toBe(403);
		});

		test('should forward an encrypted message a modified client addresses to a participant without chatRead, which shows nothing of it', async ({
			browser
		}) => {
			const e2eeKey = 'shared-encryption-key-654';
			const room = await createRoom({ config: { e2ee: { enabled: true } } });
			createdRoomIds.push(room.roomId);
			const [sender, nonReader] = await Promise.all([
				createRoomMember(room.roomId, { name: 'sender', baseRole: MeetRoomMemberRole.MODERATOR }),
				createRoomMember(room.roomId, {
					name: 'non-reader',
					baseRole: MeetRoomMemberRole.SPEAKER,
					customPermissions: { chatRead: false }
				})
			]);
			const [senderPage, nonReaderPage] = await Promise.all([browser.newPage(), browser.newPage()]);

			try {
				const senderLiveKit = trackLiveKitConnection(senderPage);
				const nonReaderLiveKit = trackLiveKitConnection(nonReaderPage);
				await recordDataChannelMessages(nonReaderPage);
				await Promise.all([
					openMeeting(senderPage, sender.accessUrl, { e2eeKey }),
					openMeeting(nonReaderPage, nonReader.accessUrl, { e2eeKey })
				]);
				await waitForRemoteStream(senderPage, 1);
				const before = await receivedDataChannelMessageCount(nonReaderPage);
				const message = 'encrypted for a non-reader';

				await sendFromModifiedClient(browser, await senderLiveKit(), 'chat.all.message', message, {
					e2eeKey,
					destinationIdentities: [participantIdentityOf(await nonReaderLiveKit())]
				});

				await expect.poll(() => receivedDataChannelMessageCount(nonReaderPage)).toBeGreaterThan(before);
				expect(await receivedDataChannelText(nonReaderPage)).not.toContain(message);
				await expectNoChat(nonReaderPage);
				await expectNoChatMessageNotification(nonReaderPage);
			} finally {
				await Promise.all([senderPage.close(), nonReaderPage.close()]);
			}
		});

		test('should name a participant by their clear name in the raised-hand notice', async ({ browser }) => {
			const e2eeKey = 'shared-encryption-key-789';
			const speakerName = 'Alice';
			const room = await createRoom({ config: { e2ee: { enabled: true } } });
			createdRoomIds.push(room.roomId);
			const [moderator, speaker] = await Promise.all([
				createRoomMember(room.roomId, { name: 'Moderator', baseRole: MeetRoomMemberRole.MODERATOR }),
				createRoomMember(room.roomId, { name: speakerName, baseRole: MeetRoomMemberRole.SPEAKER })
			]);
			const moderatorPage = await browser.newPage();
			const speakerPage = await browser.newPage();

			try {
				await Promise.all([
					openMeeting(moderatorPage, moderator.accessUrl, { e2eeKey }),
					openMeeting(speakerPage, speaker.accessUrl, { e2eeKey })
				]);
				await Promise.all([waitForRemoteStream(moderatorPage), waitForRemoteStream(speakerPage)]);

				await toggleHand(speakerPage);
				await expectHandRaisedNotice(moderatorPage, `${speakerName} raised their hand`);
			} finally {
				await moderatorPage.close();
				await speakerPage.close();
			}
		});

		// Server signals are the one thing a meeting acts on without the room key: they arrive unencrypted and
		// without a sender identity, which is what tells them from a participant's.
		test('should apply a moderator mute in an encrypted room', async ({ browser }) => {
			const e2eeKey = 'shared-encryption-key-654';
			const speakerName = 'Bob';
			const room = await createRoom({ config: { e2ee: { enabled: true } } });
			createdRoomIds.push(room.roomId);
			const [moderator, speaker] = await Promise.all([
				createRoomMember(room.roomId, { name: 'Moderator', baseRole: MeetRoomMemberRole.MODERATOR }),
				createRoomMember(room.roomId, { name: speakerName, baseRole: MeetRoomMemberRole.SPEAKER })
			]);
			const moderatorPage = await browser.newPage();
			const speakerPage = await browser.newPage();

			try {
				await Promise.all([
					openMeeting(moderatorPage, moderator.accessUrl, { e2eeKey }),
					openMeeting(speakerPage, speaker.accessUrl, { e2eeKey })
				]);
				await Promise.all([waitForRemoteStream(moderatorPage), waitForRemoteStream(speakerPage)]);

				await toggleParticipantsPanel(moderatorPage);
				const speakerId = await getParticipantIdByName(moderatorPage, speakerName);
				await expectMuteButton(moderatorPage, speakerId, 'audio');
				await muteParticipantMedia(moderatorPage, speakerId, 'audio');

				await expect(speakerPage.locator('#mic-btn #mic_off')).toBeVisible({ timeout: 15_000 });
				await expectMutedByModeratorNotification(speakerPage);
			} finally {
				await moderatorPage.close();
				await speakerPage.close();
			}
		});

		test('should show masked names and unreadable messages for participant with wrong E2EE key', async ({
			page,
			browser
		}) => {
			const correctKey = 'correct-shared-key-789';
			const wrongKey = 'wrong-key-999';
			const participant1Name = 'Charlie';
			const participant2Name = 'David';
			const participant3Name = 'Eve';
			const accessUrl = await createE2eeRoom();

			const [page2, page3] = await Promise.all([browser.newPage(), browser.newPage()]);

			try {
				// P1 and P2 use correctKey, P3 uses wrongKey
				await Promise.all([
					openMeeting(page, accessUrl, { e2eeKey: correctKey, name: participant1Name }),
					openMeeting(page2, accessUrl, { e2eeKey: correctKey, name: participant2Name }),
					openMeeting(page3, accessUrl, { e2eeKey: wrongKey, name: participant3Name })
				]);
				await Promise.all([
					waitForRemoteStream(page, 2, { videoCount: 1 }),
					waitForRemoteStream(page2, 2, { videoCount: 1 }),
					waitForRemoteStream(page3, 2, { videoCount: 0 })
				]);

				// P3 (wrong key) cannot decrypt either remote: both remote tiles show the encryption
				// poster and no remote <video> is mounted.
				await expect(page3.locator('.encryption-error-poster')).toHaveCount(2);
				await expect(page3.locator('.OV_stream.remote .OV_video-element')).toHaveCount(0);
				// P1 and P2 (correct key) each see one error poster (for P3) and keep the other
				// correctly-keyed remote's video.
				await expect(page.locator('.encryption-error-poster')).toHaveCount(1);
				await expect(page2.locator('.encryption-error-poster')).toHaveCount(1);
				await expect(page.locator('.OV_stream.remote .OV_video-element')).toHaveCount(1);
				await expect(page2.locator('.OV_stream.remote .OV_video-element')).toHaveCount(1);

				// P3 sees masked names for P1 and P2 in video grid
				const nameElements3 = page3.locator('.participant-name-container #participant-name');
				await expect(nameElements3).toHaveCount(3);
				const names3 = await nameElements3.allTextContents();
				expect(names3.filter((n) => n.includes('*'))).toHaveLength(2);
				expect(names3).toContain(participant3Name);
				expect(names3.join(' ')).not.toContain(participant1Name);
				expect(names3.join(' ')).not.toContain(participant2Name);

				// P3 sees masked names in participants panel
				await toggleParticipantsPanel(page3);
				await expectVisible(page3, 'ov-participants-panel');
				const panelNames3 = page3.locator('.participant-name-text');
				await expect(panelNames3).toHaveCount(3);
				const panelNamesText3 = await panelNames3.allTextContents();
				expect(panelNamesText3.filter((n) => n.includes('*'))).toHaveLength(2);
				expect(panelNamesText3).toContain(participant3Name);
				await toggleParticipantsPanel(page3);

				// P3 own name in settings is not masked
				await expectOwnNameInSettings(page3, participant3Name);

				// P1 sends message — P2 sees it, P3 does not
				await Promise.all([toggleChatPanel(page), toggleChatPanel(page2), toggleChatPanel(page3)]);

				const secretMessage = `Secret from ${participant1Name}`;
				await sendChatMessage(page, secretMessage);

				// P2 (correct key) receives the message
				await expectChatMessageCount(page2, 1);

				// P3 (wrong key) should see no messages
				await expect(page3.locator('.message')).toHaveCount(0, { timeout: 5_000 });

				// P1 and P2 still see each other's names
				const names1 = await page.locator('.participant-name-container #participant-name').allTextContents();
				expect(names1.join(' ')).toContain(participant2Name);

				const names2 = await page2.locator('.participant-name-container #participant-name').allTextContents();
				expect(names2.join(' ')).toContain(participant1Name);

				// P1 raises a hand: P2 reads the clear name in the notice, P3 (wrong key) a masked one
				await toggleHand(page);
				await expectHandRaisedNotice(page2, `${participant1Name} raised their hand`);
				await expectHandRaisedNotice(page3, '****** raised their hand');
			} finally {
				await Promise.all([page2.close(), page3.close()]);
			}
		});

		test('should add a notice with no name between the messages of those who share the key when someone joins with a different one', async ({
			browser
		}) => {
			const accessUrl = await createE2eeRoom();
			const [alice, bob, eve] = await Promise.all([browser.newPage(), browser.newPage(), browser.newPage()]);

			try {
				await Promise.all([
					openMeeting(alice, accessUrl, { e2eeKey: 'shared-key-123', name: 'Alice' }),
					openMeeting(bob, accessUrl, { e2eeKey: 'shared-key-123', name: 'Bob' })
				]);
				await Promise.all([waitForRemoteStream(alice, 1), waitForRemoteStream(bob, 1)]);
				await Promise.all([toggleChatPanel(alice), toggleChatPanel(bob)]);
				await sendChatMessage(alice, 'hello');
				await expectChatMessageCount(bob, 1);

				await openMeeting(eve, accessUrl, { e2eeKey: 'another-key-456', name: 'Eve' });
				await toggleChatPanel(eve);
				const notice = bob.locator('#chat-container .chat-notice');
				await expect(notice).toHaveCount(1);
				await sendChatMessage(alice, 'hi');

				await expect(
					bob.locator(
						'.messages-container > ov-chat-message-actions > .message, .messages-container > .chat-notice'
					)
				).toHaveText([
					/hello/,
					/Chat notice.*Someone joined with a different encryption key\. You won't receive their messages and they won't see yours/,
					/hi/
				]);
				await expect(notice).not.toContainText('Eve');
				await expect(alice.locator('#chat-container .chat-notice')).toHaveCount(1);
				await expect(eve.locator('#chat-container .message')).toHaveCount(0);
				await expect(eve.locator('#chat-container .chat-notice')).toHaveCount(1);
			} finally {
				await Promise.all([alice.close(), bob.close(), eve.close()]);
			}
		});

		test('should send the moderators chat only to the moderators of an encrypted room and show nothing a speaker smuggles into it', async ({
			browser
		}) => {
			const e2eeKey = 'shared-encryption-key-moderators';
			const room = await createRoom({ config: { e2ee: { enabled: true } } });
			createdRoomIds.push(room.roomId);
			const [anaMember, marcosMember, luciaMember] = await Promise.all([
				createRoomMember(room.roomId, { name: 'ana', baseRole: MeetRoomMemberRole.MODERATOR }),
				createRoomMember(room.roomId, { name: 'marcos', baseRole: MeetRoomMemberRole.MODERATOR }),
				createRoomMember(room.roomId, { name: 'lucia', baseRole: MeetRoomMemberRole.SPEAKER })
			]);
			const [ana, marcos, lucia] = await Promise.all([browser.newPage(), browser.newPage(), browser.newPage()]);

			try {
				const [anaLiveKit, marcosLiveKit, luciaLiveKit] = [ana, marcos, lucia].map(trackLiveKitConnection);
				await recordDataChannelMessages(lucia);
				await Promise.all([
					openMeeting(ana, anaMember.accessUrl, { e2eeKey }),
					openMeeting(marcos, marcosMember.accessUrl, { e2eeKey }),
					openMeeting(lucia, luciaMember.accessUrl, { e2eeKey })
				]);
				await Promise.all([ana, marcos, lucia].map((page) => waitForRemoteStream(page, 2)));

				// A message of the chat with everyone is what the speaker's client receives; one of the moderators chat adds nothing to it
				const before = await receivedDataChannelMessageCount(lucia);
				await toggleChatPanel(ana);
				await sendChatMessage(ana, 'marker one');
				await toggleChatPanel(lucia);
				await expectChatMessageTexts(lucia, ['marker one']);
				const perMessage = (await receivedDataChannelMessageCount(lucia)) - before;
				expect(perMessage).toBeGreaterThan(0);

				await openModeratorsChat(ana);
				await expect(ana.locator('#chat-container .encrypted-notice')).toContainText(
					'End-to-end encrypted. Only the moderators of this meeting can read these messages and files. They are not saved when it ends'
				);
				await sendChatMessage(ana, 'for moderators');
				await openModeratorsChat(marcos);
				await expectChatMessageTexts(marcos, ['for moderators']);

				await openChatOf(ana, 'all');
				await sendChatMessage(ana, 'marker two');
				await expectChatMessageTexts(lucia, ['marker one', 'marker two']);
				expect(await receivedDataChannelMessageCount(lucia)).toBe(before + 2 * perMessage);

				await Promise.all([toggleChatPanel(ana, 'close'), toggleChatPanel(marcos, 'close')]);
				const luciaIdentity = participantIdentityOf(await luciaLiveKit());
				await sendFromModifiedClient(browser, await luciaLiveKit(), 'chat.moderators.message', 'smuggled', {
					streamAttributes: {
						[MeetChatStreamAttribute.MESSAGE_ID]: chatMessageIdOf(luciaIdentity, crypto.randomUUID())
					},
					e2eeKey,
					destinationIdentities: [
						participantIdentityOf(await anaLiveKit()),
						participantIdentityOf(await marcosLiveKit())
					]
				});
				await toggleChatPanel(marcos);
				await sendChatMessage(marcos, 'marker three');

				await openChatListFromAnyScreen(ana);
				await expect(chatRowOf(ana, 'all').locator('.chat-preview')).toHaveText('marcos: marker three');
				await expect(chatRowOf(ana, 'all').locator('.unread-count')).toHaveText('1');
				await expect(chatRowOf(ana, 'moderators').locator('.unread-count')).toHaveCount(0);
				await expect(chatRowOf(ana, 'moderators').locator('.chat-preview')).toHaveText('You: for moderators');
				await expectUnreadChatMessages(ana, 1);

				await chatBackButton(marcos).click();
				await expect(chatRowOf(marcos, 'moderators').locator('.unread-count')).toHaveCount(0);
				await expect(chatRowOf(marcos, 'moderators').locator('.chat-preview')).toHaveText(
					'ana: for moderators'
				);
				await expectNoUnreadChatMessages(marcos);
			} finally {
				await Promise.all([ana.close(), marcos.close(), lucia.close()]);
			}
		});

		test('should show who is typing in each chat of an encrypted room, the moderators chat to the moderators only', async ({
			browser
		}) => {
			const e2eeKey = 'shared-encryption-key-typing';
			const room = await createRoom({ config: { e2ee: { enabled: true } } });
			createdRoomIds.push(room.roomId);
			const [anaMember, marcosMember, luciaMember] = await Promise.all([
				createRoomMember(room.roomId, { name: 'ana', baseRole: MeetRoomMemberRole.MODERATOR }),
				createRoomMember(room.roomId, { name: 'marcos', baseRole: MeetRoomMemberRole.MODERATOR }),
				createRoomMember(room.roomId, { name: 'lucia', baseRole: MeetRoomMemberRole.SPEAKER })
			]);
			const [ana, marcos, lucia] = await Promise.all([browser.newPage(), browser.newPage(), browser.newPage()]);

			try {
				await recordDataChannelMessages(lucia);
				await Promise.all([
					openMeeting(ana, anaMember.accessUrl, { e2eeKey }),
					openMeeting(marcos, marcosMember.accessUrl, { e2eeKey }),
					openMeeting(lucia, luciaMember.accessUrl, { e2eeKey })
				]);
				await Promise.all([ana, marcos, lucia].map((page) => waitForRemoteStream(page, 2)));
				await toggleChatPanel(lucia);
				await openModeratorsChat(ana);
				await openModeratorsChat(marcos);
				const received = await receivedDataChannelMessageCount(lucia);

				await typeInChat(ana, 'for moderators');

				await expectTyping(marcos, 'ana is typing');
				await expectNoTyping(lucia);
				await lucia.waitForTimeout(3_000);
				expect(await receivedDataChannelMessageCount(lucia)).toBe(received);

				await openChatOf(ana, 'all');
				await expectNoTyping(marcos, 2_000);
				await typeInChat(ana, 'for everyone');
				await chatBackButton(marcos).click();

				await expect(chatRowOf(marcos, 'all').locator('.chat-preview')).toHaveText('ana is typing');
				await expect(chatRowOf(marcos, 'moderators').locator('.chat-preview')).not.toHaveText('ana is typing');
				await expectTyping(lucia, 'ana is typing');
			} finally {
				await Promise.all([ana.close(), marcos.close(), lucia.close()]);
			}
		});

		test('should show a participant joining with another key as a notice in the chat with everyone and, for a moderator, in the moderators chat', async ({
			browser
		}) => {
			const room = await createRoom({ config: { e2ee: { enabled: true } } });
			createdRoomIds.push(room.roomId);
			const [anaMember, eveMember, benMember] = await Promise.all([
				createRoomMember(room.roomId, { name: 'ana', baseRole: MeetRoomMemberRole.MODERATOR }),
				createRoomMember(room.roomId, { name: 'eve', baseRole: MeetRoomMemberRole.SPEAKER }),
				createRoomMember(room.roomId, { name: 'ben', baseRole: MeetRoomMemberRole.MODERATOR })
			]);
			const [ana, eve, ben] = await Promise.all([browser.newPage(), browser.newPage(), browser.newPage()]);

			try {
				await openMeeting(ana, anaMember.accessUrl, { e2eeKey: 'ana-key' });
				await openMeeting(eve, eveMember.accessUrl, { e2eeKey: 'other-key' });
				await openMeeting(ben, benMember.accessUrl, { e2eeKey: 'other-key' });
				await openChatListFromAnyScreen(ana);
				const notices = ana.locator('#chat-container .chat-notice');

				await openChatOf(ana, 'all');
				await expect(notices).toHaveCount(2);
				await openChatOf(ana, 'moderators');
				await expect(notices).toHaveCount(1);
			} finally {
				await Promise.all([ana.close(), eve.close(), ben.close()]);
			}
		});

		test('should send the microphone without redundant audio', async ({ page }) => {
			const accessUrl = await createE2eeRoom();

			await capturePeerConnections(page);
			await openMeeting(page, accessUrl, { e2eeKey: 'test-key-audio-codecs' });

			await expect.poll(async () => Object.values(await getPublishedAudioCodecs(page))).toEqual(['audio/opus']);
		});

		test('should keep the lock of the status rail on a phone, without its label', async ({ page }) => {
			const accessUrl = await createE2eeRoom();

			await openMeeting(page, accessUrl, { e2eeKey: 'test-key-status-rail' });

			await expectVisible(page, '.e2ee-chip .status-chip-label');

			await page.setViewportSize({ width: 320, height: 780 });

			await expectVisible(page, '.e2ee-chip');
			await expectHidden(page, '.e2ee-chip .status-chip-label');
			const offScreen = await page.evaluate(() =>
				[...document.querySelectorAll('#status-rail > *')]
					.map((chip) => ({ id: chip.id || chip.className, box: chip.getBoundingClientRect() }))
					.filter(({ box }) => box.width > 0 && box.right > window.innerWidth)
					.map(({ id }) => id)
			);
			expect(offScreen).toEqual([]);
		});
	});

	test.describe('E2EE and Recording', () => {
		test('should hide recording button when E2EE is enabled', async ({ page }) => {
			const accessUrl = await createE2eeRoom();

			await openMeeting(page, accessUrl, { e2eeKey: 'test-key-recording' });

			await openMoreOptionsMenu(page);
			await expectHidden(page, '#recording-btn');
			await page.keyboard.press('Escape');

			await expectHidden(page, '#activities-panel-btn');
		});
	});
});
