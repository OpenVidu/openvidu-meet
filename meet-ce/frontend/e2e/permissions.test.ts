import {
	MeetRoom,
	MeetRoomMember,
	MeetRoomMemberRole,
	MeetRoomMemberUIBadge,
	MeetUserRole
} from '@openvidu-meet/typings';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { createReadyMemberUser, expectJoinScreenAccessRestricted } from './helpers/access.helper';
import { authenticate, createReadyUser, type ReadyUser } from './helpers/auth.helper';
import {
	expectChatAvailable,
	listenFromModifiedClient,
	expectChatMessageNotification,
	expectChatMessageTextAt,
	expectChatWriteDisabled,
	expectChatWriteEnabled,
	expectNoChat,
	expectNoChatMessageNotification,
	openChatFromNotification,
	receivedDataChannelText,
	recordDataChannelMessages,
	sendChatMessage,
	sendFromModifiedClient,
	toggleChatPanel,
	trackLiveKitConnection
} from './helpers/chat.helper';
import {
	applyBackgroundEffect,
	capCameraFrameRate,
	expectBackgroundsButtonAvailable,
	expectCameraButtonAvailable,
	expectMicButtonAvailable,
	expectNoBackgroundsButton,
	expectNoCameraButton,
	expectNoMicButton,
	expectNoScreenshareButton,
	expectScreenshareButtonAvailable,
	openRoomBackgroundsPanel
} from './helpers/media-controls.helper';
import {
	closeRoom,
	createRoom,
	createRoomAsUser,
	createRoomMember,
	deleteRooms,
	deleteUser,
	deleteUsers,
	updateRoomMemberPermissions,
	updateUserRole,
	type WirePermissions
} from './helpers/meet-api.helper';
import {
	clickJoinMeeting,
	expectEndMeetingOption,
	expectKickedFromMeeting,
	expectMeetingAccessRevoked,
	expectNoEndMeetingOption,
	openMeeting,
	openPrejoin
} from './helpers/meeting-navigation.helper';
import { toggleParticipantsPanel } from './helpers/panels.helper';
import {
	expectKickButton,
	expectMakeModeratorButton,
	expectMuteAllButton,
	expectMuteButton,
	expectNoMuteAllButton,
	expectNoMuteButton,
	expectParticipantBadge,
	getLocalParticipantId,
	getParticipantIdByName,
	joinParticipants,
	makeParticipantModerator
} from './helpers/participant-management.helper';
import {
	openRecording,
	openRoomRecordings,
	toIndividualRecordingUrl,
	toRoomRecordingsUrl
} from './helpers/recordings-navigation.helper';
import {
	expectNoRecordButton,
	expectNoViewRecordingsButton,
	expectRecordButtonAvailable,
	expectRecordingDeletable,
	expectRecordingNotDeletable,
	expectRecordingPlayAndShare,
	expectViewRecordingDeletable,
	expectViewRecordingNotDeletable,
	expectViewRecordingsButtonAvailable,
	recordRoom
} from './helpers/recordings.helper';
import { expectShareAccessLinkAvailable } from './helpers/share-link.helper';
import { captureVideoElementScreenshot, expectSignificantImageDifference } from './helpers/ui-utils.helper';

test.describe('Permissions E2E Tests', () => {
	const createdUserIds: string[] = [];
	const createdRoomIds: string[] = [];
	let memberSequence = 0;

	let room: MeetRoom;
	let adminUser: ReadyUser;
	// A speaker member and an identified moderator guest, used by the merged-permission scenarios: a
	// member user (speaker) combined with a moderator link gains the moderator's permissions.
	let mergedMemberUser: ReadyUser;
	let moderatorGuest: MeetRoomMember;

	test.beforeAll(async () => {
		// Its tests read the chat by index, and the guests of earlier tests can still be in the meeting
		room = await createRoom({ config: { chat: { enabled: true, persist: false } } });
		createdRoomIds.push(room.roomId);

		adminUser = (await createReadyUser('Perm Admin')).user;
		createdUserIds.push(adminUser.userId);

		mergedMemberUser = (
			await createReadyMemberUser(room.roomId, {
				name: 'Merged Member',
				baseRole: MeetRoomMemberRole.SPEAKER
			})
		).user;
		createdUserIds.push(mergedMemberUser.userId);

		moderatorGuest = await createRoomMember(room.roomId, {
			name: 'Moderator Guest',
			baseRole: MeetRoomMemberRole.MODERATOR
		});
	});

	test.afterAll(async () => {
		await Promise.all([deleteRooms(createdRoomIds), deleteUsers(createdUserIds)]);
	});

	/**
	 * Creates an identified-guest member of the shared room with the given base role and custom
	 * permission overrides — the access URL requires no login, so the member can be driven directly.
	 */
	const createGuest = (customPermissions: WirePermissions, baseRole = MeetRoomMemberRole.SPEAKER) =>
		createRoomMember(room.roomId, { name: `perm-${memberSequence++}`, baseRole, customPermissions });

	/**
	 * Joins the meeting as a fresh guest with the given custom permissions and returns the member.
	 */
	const joinAsGuest = async (
		page: Page,
		customPermissions: WirePermissions,
		options: { baseRole?: MeetRoomMemberRole; skipPrejoinMediaCheck?: boolean } = {}
	) => {
		const member = await createGuest(customPermissions, options.baseRole);
		await openMeeting(page, member.accessUrl, { skipPrejoinMediaCheck: options.skipPrejoinMediaCheck });
		return member;
	};

	/**
	 * Lazily records the shared room the first time a recording-dependent test asks for it, caching the
	 * completed recording's id for the rest of the suite.
	 */
	let cachedRecordingId: string | undefined;

	const ensureRecording = async (browser: Browser): Promise<string> => {
		if (!cachedRecordingId) {
			test.setTimeout(180_000);
			const recording = await recordRoom(browser, room.roomId);
			cachedRecordingId = recording.recordingId;
		}

		return cachedRecordingId;
	};

	// ── Join screen permissions ─────────────────────────────────────────────────────────

	test.describe('Join screen', () => {
		test('canJoinMeeting denied: the join screen shows the access-restricted card', async ({ page }) => {
			const member = await createGuest({ canJoinMeeting: false });
			await page.goto(member.accessUrl, { waitUntil: 'domcontentloaded' });

			await expectJoinScreenAccessRestricted(page);
		});

		test('closed room: the join screen shows the closed notice with no name field and no join button', async ({
			page
		}) => {
			const closedRoom = await createRoom();
			createdRoomIds.push(closedRoom.roomId);
			await closeRoom(closedRoom.roomId);

			await page.goto(closedRoom.access.anonymous.speaker.url, { waitUntil: 'domcontentloaded' });

			await expectJoinScreenAccessRestricted(page);
			await expect(page.locator('.room-closed-message')).toContainText('this room is closed');
			await expect(page.locator('#participant-name-submit')).toHaveCount(0);
			await expect(page.locator('#join-button')).toHaveCount(0);
		});
	});

	// ── Meeting permissions (single participant) ────────────────────────────────────

	test.describe('Meeting', () => {
		test('canRecord granted: the recording control is available', async ({ page }) => {
			await joinAsGuest(page, { canRecord: true });
			await expectRecordButtonAvailable(page);
		});

		test('canRecord denied: the recording control is not available', async ({ page }) => {
			await joinAsGuest(page, { canRecord: false });
			await expectNoRecordButton(page);
		});

		test('canRetrieveRecordings granted: the view-recordings control is available', async ({ page, browser }) => {
			// The button is gated by both the permission and the room actually having recordings
			// (`hasRecordings()`), so a completed recording must exist before joining.
			await ensureRecording(browser);
			await joinAsGuest(page, { canRetrieveRecordings: true });
			await expectViewRecordingsButtonAvailable(page);
		});

		test('canRetrieveRecordings denied: the view-recordings control is not available', async ({ page }) => {
			await joinAsGuest(page, { canRetrieveRecordings: false });
			await expectNoViewRecordingsButton(page);
		});

		test('canReadChat granted: the chat panel button is available', async ({ page }) => {
			await joinAsGuest(page, { canReadChat: true });
			await expectChatAvailable(page);
		});

		test('canReadChat denied: a message sent to the meeting raises no notice', async ({ page, browser }) => {
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId: room.roomId,
				// The guests of the earlier tests in this shared room linger in LiveKit for ~20 s after
				// their page closes, so counting remote streams here would count them too.
				skipRemoteStreamCheck: true,
				participants: [{ name: 'Chat Sender' }, { name: 'Chat Reader' }]
			});

			try {
				await joinAsGuest(page, { canReadChat: false, canWriteChat: true });
				await toggleChatPanel(byName['Chat Sender'], 'open');
				await sendChatMessage(byName['Chat Sender'], 'Can anyone read this?');
				await expectChatMessageNotification(byName['Chat Reader']);

				await expectNoChat(page);
				await expectNoChatMessageNotification(page);
			} finally {
				await removeAllParticipants();
			}
		});

		test('canWriteChat denied: the chat panel opens read-only with no input', async ({ page }) => {
			await joinAsGuest(page, { canReadChat: true, canWriteChat: false });
			await toggleChatPanel(page, 'open');
			await expectChatWriteDisabled(page);
		});

		test('canChangeVirtualBackground denied: the backgrounds control is not available', async ({ page }) => {
			await joinAsGuest(page, { canChangeVirtualBackground: false });
			await expectNoBackgroundsButton(page);
		});

		test('mediaChangeVirtualBackground without mediaPublishVideo: no backgrounds control before or after joining', async ({
			page
		}) => {
			const member = await createGuest({ mediaChangeVirtualBackground: true, mediaPublishVideo: false });
			await openPrejoin(page, member.accessUrl);
			await expect(page.locator('#join-button')).toBeVisible();
			await expect(page.locator('#backgrounds-button')).toHaveCount(0);

			await clickJoinMeeting(page);
			await expect(page.locator('#layout-container')).toBeVisible({ timeout: 15_000 });
			await expectNoBackgroundsButton(page);
		});

		test('canPublishVideo granted: the camera button is available', async ({ page }) => {
			await joinAsGuest(page, { canPublishVideo: true });
			await expectCameraButtonAvailable(page);
		});

		test('canPublishVideo denied: the camera button is not available', async ({ page }) => {
			await joinAsGuest(page, { canPublishVideo: false }, { skipPrejoinMediaCheck: true });
			await expectNoCameraButton(page);
		});

		test('canPublishAudio granted: the microphone button is available', async ({ page }) => {
			await joinAsGuest(page, { canPublishAudio: true });
			await expectMicButtonAvailable(page);
		});

		test('canPublishAudio denied: the microphone button is not available', async ({ page }) => {
			await joinAsGuest(page, { canPublishAudio: false }, { skipPrejoinMediaCheck: true });
			await expectNoMicButton(page);
		});

		test('canShareScreen granted: the screen-share button is available', async ({ page }) => {
			await joinAsGuest(page, { canShareScreen: true });
			await expectScreenshareButtonAvailable(page);
		});

		test('canShareScreen denied: the screen-share button is not available', async ({ page }) => {
			await joinAsGuest(page, { canShareScreen: false });
			await expectNoScreenshareButton(page);
		});

		test('canShareAccessLinks granted: the share-access-link button is available', async ({ page }) => {
			await joinAsGuest(page, { canShareAccessLinks: true });
			await expectShareAccessLinkAvailable(page);
		});

		test('canEndMeeting granted: the end-meeting option is available', async ({ page }) => {
			await joinAsGuest(page, { canEndMeeting: true });
			await expectEndMeetingOption(page);
		});
	});

	// ── Meeting permissions (require a second participant) ───────────────────────────

	test.describe('Meeting (moderation over another participant)', () => {
		const withTarget = async (
			browser: Browser,
			actorPermissions: WirePermissions,
			assertion: (actorPage: Page, targetId: string) => Promise<void>
		): Promise<void> => {
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId: room.roomId,
				// The moderation buttons key off the target's presence in the participants panel, not its
				// media, so the remote-stream wait is skipped to avoid unrelated media-timing flakiness.
				skipRemoteStreamCheck: true,
				participants: [
					{ name: 'Actor', baseRole: MeetRoomMemberRole.SPEAKER, customPermissions: actorPermissions },
					{ name: 'Target', baseRole: MeetRoomMemberRole.SPEAKER, headless: true }
				]
			});

			try {
				const actorPage = byName['Actor'];
				await toggleParticipantsPanel(actorPage);
				const targetId = await getParticipantIdByName(actorPage, 'Target');
				await assertion(actorPage, targetId);
			} finally {
				await removeAllParticipants();
			}
		};

		test('canMakeModerator granted: the make-moderator button is available', async ({ browser }) => {
			await withTarget(browser, { canMakeModerator: true }, expectMakeModeratorButton);
		});

		test('canKickParticipants granted: the kick button is available', async ({ browser }) => {
			await withTarget(browser, { canKickParticipants: true }, expectKickButton);
		});
	});

	// ── Room role permissions (granted by the role, not by a member override) ────────

	// Every block above overrides the permission on the member; this one leaves the member alone and
	// moves it to the room's moderator role — the only place the room-creation UI writes to, and the
	// only source a moderator with no overrides reads from.
	test.describe('Room role permissions', () => {
		const withRoleTarget = async (
			browser: Browser,
			participantMute: boolean,
			assertion: (actorPage: Page, targetId: string) => Promise<void>
		): Promise<void> => {
			// The suite's shared room keeps the defaults, so each state needs a room of its own.
			const roleRoom = await createRoom({
				roomName: `role-mute-${participantMute}`,
				roles: { moderator: { permissions: { participantMute } } }
			});
			createdRoomIds.push(roleRoom.roomId);

			// The remote stream is waited for here, unlike in the block above: a mute button only shows
			// while the device is on, so the target's media has to have reached the actor first.
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId: roleRoom.roomId,
				participants: [
					{ name: 'Actor', baseRole: MeetRoomMemberRole.MODERATOR },
					{ name: 'Target', baseRole: MeetRoomMemberRole.SPEAKER, headless: true }
				]
			});

			try {
				const actorPage = byName['Actor'];
				await toggleParticipantsPanel(actorPage);
				const targetId = await getParticipantIdByName(actorPage, 'Target');
				await assertion(actorPage, targetId);
			} finally {
				await removeAllParticipants();
			}
		};

		test('participantMute granted by the role: the mute controls are available', async ({ browser }) => {
			await withRoleTarget(browser, true, async (actorPage, targetId) => {
				await expectMuteButton(actorPage, targetId, 'audio');
				await expectMuteAllButton(actorPage);
			});
		});

		test('participantMute denied by the role: the mute controls are not available', async ({ browser }) => {
			await withRoleTarget(browser, false, async (actorPage, targetId) => {
				// The rest of the moderation controls are still there, so the absence is the permission
				// and not an unrendered panel item.
				await expectKickButton(actorPage, targetId);
				await expectNoMuteButton(actorPage, targetId, 'audio');
				await expectNoMuteButton(actorPage, targetId, 'video');
				await expectNoMuteAllButton(actorPage);
			});
		});
	});

	// ── Recordings permissions (canDeleteRecordings) ─────────────────────────────────

	test.describe('Data topics of the media server', () => {
		const pages: Page[] = [];
		const WIDENED = JSON.stringify({ publish: ['chat.all.*'], subscribe: ['chat.all.*', 'meet.all.*'] });

		test.afterEach(async () => {
			await Promise.all(pages.splice(0).map((page) => page.close().catch(() => undefined)));
		});

		/** Joins the meeting as a member and returns the connection its page made to the media server. */
		const joinMember = async (browser: Browser, member: MeetRoomMember) => {
			const page = await browser.newPage();
			pages.push(page);
			const liveKit = trackLiveKitConnection(page);
			await openMeeting(page, member.accessUrl);

			return liveKit();
		};

		/** A modified client of a moderator that listens to every data message, whose page it returns. */
		const listen = async (browser: Browser): Promise<Page> => {
			const moderator = await createGuest({}, MeetRoomMemberRole.MODERATOR);
			const page = await listenFromModifiedClient(browser, await joinMember(browser, moderator));
			pages.push(page);

			return page;
		};

		/** Sends from a writer a message that proves the listener hears what is granted. */
		const expectHeard = async (browser: Browser, listener: Page) => {
			const writer = await joinMember(browser, await createGuest({}));
			await sendFromModifiedClient(browser, writer, 'chat.all.message', 'granted topic');
			await expect.poll(() => receivedDataChannelText(listener)).toContain('granted topic');
		};

		test('should forward to nobody the data a participant publishes on a topic not granted', async ({
			browser
		}) => {
			const listener = await listen(browser);
			await expectHeard(browser, listener);
			const writer = await joinMember(browser, await createGuest({}));

			await sendFromModifiedClient(browser, writer, 'other.topic', 'ungranted payload');

			await listener.waitForTimeout(1_000);
			expect(await receivedDataChannelText(listener)).not.toContain('ungranted payload');
		});

		test('should keep refusing the chat of a participant without chatWrite who asks to widen their own topics', async ({
			browser
		}) => {
			const listener = await listen(browser);
			await expectHeard(browser, listener);
			const reader = await joinMember(browser, await createGuest({ chatWrite: false }));

			await sendFromModifiedClient(browser, reader, 'chat.all.message', 'widened payload', {
				attributes: { 'openvidu.data.permissions': WIDENED }
			});

			await listener.waitForTimeout(1_000);
			expect(await receivedDataChannelText(listener)).not.toContain('widened payload');
		});
	});

	test.describe('Recordings', () => {
		test('canDeleteRecordings granted: the recording can be deleted from the list', async ({ page, browser }) => {
			const recordingId = await ensureRecording(browser);
			const member = await createGuest({ canDeleteRecordings: true });
			await openRoomRecordings(page, toRoomRecordingsUrl(member.accessUrl));

			await expectRecordingDeletable(page, recordingId);
		});

		test('canDeleteRecordings denied: the recording cannot be deleted from the list', async ({ page, browser }) => {
			const recordingId = await ensureRecording(browser);
			const member = await createGuest({ canDeleteRecordings: false });
			await openRoomRecordings(page, toRoomRecordingsUrl(member.accessUrl));

			await expectRecordingNotDeletable(page, recordingId);
		});

		test('recordingPlay granted: the recording can be played and shared from the list', async ({
			page,
			browser
		}) => {
			const recordingId = await ensureRecording(browser);
			const member = await createGuest({ recordingPlay: true });
			await openRoomRecordings(page, toRoomRecordingsUrl(member.accessUrl));

			await expectRecordingPlayAndShare(page, recordingId, true);
		});

		test('recordingPlay denied: play and share are disabled in the list', async ({ page, browser }) => {
			const recordingId = await ensureRecording(browser);
			const member = await createGuest({ recordingPlay: false });
			await openRoomRecordings(page, toRoomRecordingsUrl(member.accessUrl));

			await expectRecordingPlayAndShare(page, recordingId, false);
		});

		test('canDeleteRecordings granted: the recording can be deleted from the individual view', async ({
			page,
			browser
		}) => {
			const recordingId = await ensureRecording(browser);
			const member = await createGuest({ canDeleteRecordings: true });
			await openRecording(page, toIndividualRecordingUrl(member.accessUrl, recordingId));

			await expectViewRecordingDeletable(page);
		});

		test('canDeleteRecordings denied: the recording cannot be deleted from the individual view', async ({
			page,
			browser
		}) => {
			const recordingId = await ensureRecording(browser);
			const member = await createGuest({ canDeleteRecordings: false });
			await openRecording(page, toIndividualRecordingUrl(member.accessUrl, recordingId));

			await expectViewRecordingNotDeletable(page);
		});
	});

	// ── Merged permissions (union of combined access methods) ─────────────────────────

	test.describe('Merged permissions', () => {
		test('authenticated admin via anonymous speaker link gains admin permissions (union)', async ({ page }) => {
			// The speaker link alone grants neither end-meeting nor the ADMIN badge; merged with the
			// authenticated admin identity it grants both.
			await authenticate(page, adminUser);
			await openMeeting(page, room.access.anonymous.speaker.url);

			await expectCameraButtonAvailable(page);
			await expectEndMeetingOption(page);

			await toggleParticipantsPanel(page);
			const participantId = await getLocalParticipantId(page);
			await expectParticipantBadge(page, participantId, MeetRoomMemberUIBadge.ADMIN);
		});

		// A speaker member combined with a moderator link gains the moderator's permissions (union),
		// validated across every view. The member alone is a speaker (no end-meeting, no delete recordings);
		// the moderator link adds those. Checked for both an anonymous moderator link and an identified
		// moderator guest link.
		const moderatorLinks = [
			{ label: 'anonymous moderator link', getUrl: () => room.access.anonymous.moderator.url },
			{ label: 'identified guest (moderator) link', getUrl: () => moderatorGuest.accessUrl }
		];

		for (const link of moderatorLinks) {
			test(`member user via ${link.label} gains moderator permissions in the meeting`, async ({ page }) => {
				await authenticate(page, mergedMemberUser);
				await openMeeting(page, link.getUrl());

				await expectEndMeetingOption(page);

				await toggleParticipantsPanel(page);
				const participantId = await getLocalParticipantId(page);
				await expectParticipantBadge(page, participantId, MeetRoomMemberUIBadge.MODERATOR);
			});

			test(`member user via ${link.label} gains canDeleteRecordings in the recordings list`, async ({
				page,
				browser
			}) => {
				const recordingId = await ensureRecording(browser);
				await authenticate(page, mergedMemberUser);
				await openRoomRecordings(page, toRoomRecordingsUrl(link.getUrl()));

				await expectRecordingDeletable(page, recordingId);
			});

			test(`member user via ${link.label} gains canDeleteRecordings in the individual recording`, async ({
				page,
				browser
			}) => {
				const recordingId = await ensureRecording(browser);
				await authenticate(page, mergedMemberUser);
				await openRecording(page, toIndividualRecordingUrl(link.getUrl(), recordingId));

				await expectViewRecordingDeletable(page);
			});
		}
	});

	// ── Live permission and role updates (participant already in the meeting) ─────────

	test.describe('Live permission and role updates', () => {
		/** Asserts the "permissions updated" notification the participant receives. */
		const expectPermissionsUpdatedNotification = async (page: Page): Promise<void> => {
			await expect(page.getByText('Your permissions have been updated')).toBeVisible({ timeout: 10_000 });
		};

		test("updating an identified guest's permissions updates the meeting UI live", async ({ page }) => {
			const guest = await createRoomMember(room.roomId, {
				name: 'Live Guest',
				baseRole: MeetRoomMemberRole.SPEAKER,
				customPermissions: {
					canChangeVirtualBackground: true,
					canReadChat: false
				}
			});

			await openMeeting(page, guest.accessUrl);
			await expectBackgroundsButtonAvailable(page);
			await expectNoChat(page);

			await updateRoomMemberPermissions(room.roomId, guest.memberId, {
				customPermissions: {
					canChangeVirtualBackground: false,
					canReadChat: true
				}
			});

			await expectPermissionsUpdatedNotification(page);
			await expectNoBackgroundsButton(page);
			await expectChatAvailable(page);
		});

		test('granting canReadChat live shows the messages sent from then on', async ({ page, browser }) => {
			const guest = await createRoomMember(room.roomId, {
				name: 'Late Chat Reader',
				baseRole: MeetRoomMemberRole.SPEAKER,
				customPermissions: { canReadChat: false }
			});
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId: room.roomId,
				participants: [{ name: 'Chat Sender' }]
			});

			try {
				await openMeeting(page, guest.accessUrl);
				await expectNoChat(page);

				await updateRoomMemberPermissions(room.roomId, guest.memberId, {
					customPermissions: { canReadChat: true }
				});
				await expectPermissionsUpdatedNotification(page);
				await expectChatAvailable(page);

				await toggleChatPanel(byName['Chat Sender'], 'open');
				await sendChatMessage(byName['Chat Sender'], 'Now you can read this');

				await expectChatMessageNotification(page);
				await openChatFromNotification(page);
				await expectChatMessageTextAt(page, 0, 'Now you can read this');
			} finally {
				await removeAllParticipants();
			}
		});

		test('revoking canReadChat live stops the media server delivering the chat to the member', async ({
			browser
		}) => {
			const [member, reader, sender] = await Promise.all([
				createGuest({ chatRead: true }),
				createGuest({ chatRead: true }),
				createGuest({ chatRead: true, chatWrite: true }, MeetRoomMemberRole.MODERATOR)
			]);
			const pages = await Promise.all([browser.newPage(), browser.newPage(), browser.newPage()]);
			const [memberPage, readerPage, senderPage] = pages;

			try {
				const senderLiveKit = trackLiveKitConnection(senderPage);
				await Promise.all([recordDataChannelMessages(memberPage), recordDataChannelMessages(readerPage)]);
				await openMeeting(memberPage, member.accessUrl);
				await openMeeting(readerPage, reader.accessUrl);
				await openMeeting(senderPage, sender.accessUrl);
				await updateRoomMemberPermissions(room.roomId, member.memberId, {
					customPermissions: { chatRead: false }
				});
				await expectNoChat(memberPage);
				const message = 'after the member lost chatRead';

				await sendFromModifiedClient(browser, await senderLiveKit(), 'chat.all.message', message);

				await expect.poll(() => receivedDataChannelText(readerPage)).toContain(message);
				// The media server fans a packet out to its recipients at once, so a copy would be here by now
				await memberPage.waitForTimeout(1_000);
				expect(await receivedDataChannelText(memberPage)).not.toContain(message);
			} finally {
				await Promise.all(pages.map((page) => page.close()));
			}
		});

		test('revoking canWriteChat live switches the chat panel to read-only', async ({ page }) => {
			const guest = await createRoomMember(room.roomId, {
				name: 'Live Chat Writer',
				baseRole: MeetRoomMemberRole.SPEAKER,
				customPermissions: { canReadChat: true, canWriteChat: true }
			});

			await openMeeting(page, guest.accessUrl);
			await toggleChatPanel(page, 'open');
			await expectChatWriteEnabled(page);

			await updateRoomMemberPermissions(room.roomId, guest.memberId, {
				customPermissions: { canReadChat: true, canWriteChat: false }
			});

			await expectPermissionsUpdatedNotification(page);
			await expectChatWriteDisabled(page);
		});

		test('revoking canReadChat live removes the chat button', async ({ page }) => {
			const guest = await createRoomMember(room.roomId, {
				name: 'Live Chat Reader',
				baseRole: MeetRoomMemberRole.SPEAKER,
				customPermissions: { canReadChat: true, canWriteChat: true }
			});

			await openMeeting(page, guest.accessUrl);
			await expectChatAvailable(page);

			await updateRoomMemberPermissions(room.roomId, guest.memberId, {
				customPermissions: { canReadChat: false }
			});

			await expectPermissionsUpdatedNotification(page);
			await expectNoChat(page);
		});

		test('promoting a speaker without canWriteChat to moderator lets them send chat messages', async ({
			browser
		}) => {
			const chatRoom = await createRoom({ roles: { speaker: { permissions: { chatWrite: false } } } });
			createdRoomIds.push(chatRoom.roomId);
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId: chatRoom.roomId,
				skipRemoteStreamCheck: true,
				participants: [
					{ name: 'Promoter', baseRole: MeetRoomMemberRole.MODERATOR },
					{ name: 'Promoted', baseRole: MeetRoomMemberRole.SPEAKER }
				]
			});

			try {
				const promoterPage = byName['Promoter'];
				const promotedPage = byName['Promoted'];
				await toggleChatPanel(promotedPage, 'open');
				await expectChatWriteDisabled(promotedPage);

				await toggleParticipantsPanel(promoterPage);
				await makeParticipantModerator(promoterPage, await getParticipantIdByName(promoterPage, 'Promoted'));

				await expectChatWriteEnabled(promotedPage);
				await sendChatMessage(promotedPage, 'Promoted and writing');
				await toggleChatPanel(promoterPage, 'open');
				await expectChatMessageTextAt(promoterPage, 0, 'Promoted and writing');
			} finally {
				await removeAllParticipants();
			}
		});

		for (const [revoked, customPermissions] of [
			['canChangeVirtualBackground', { canChangeVirtualBackground: false }],
			['canPublishVideo', { canPublishVideo: false }]
		] as const) {
			test(`revoking ${revoked} live removes the applied background effect and closes its panel`, async ({
				page
			}) => {
				await capCameraFrameRate(page);

				// A room of its own: a guest lingering from an earlier test would add a second camera tile.
				const backgroundRoom = await createRoom();
				createdRoomIds.push(backgroundRoom.roomId);
				const guest = await createRoomMember(backgroundRoom.roomId, {
					name: 'Live Background',
					baseRole: MeetRoomMemberRole.SPEAKER
				});

				await openMeeting(page, guest.accessUrl);
				await openRoomBackgroundsPanel(page);
				await applyBackgroundEffect(page, 'professional-1');
				const withEffect = await captureVideoElementScreenshot(page);

				await updateRoomMemberPermissions(backgroundRoom.roomId, guest.memberId, {
					customPermissions
				});

				await expectPermissionsUpdatedNotification(page);
				await expect(page.locator('#background-effects-container')).toHaveCount(0);
				await expectNoBackgroundsButton(page);

				if (revoked === 'canChangeVirtualBackground') {
					await expect(async () => {
						expectSignificantImageDifference(withEffect, await captureVideoElementScreenshot(page));
					}).toPass({ timeout: 15_000 });
				}
			});
		}

		test("updating a user member's permissions updates the meeting UI live", async ({ page }) => {
			const { user, member } = await createReadyMemberUser(room.roomId, {
				name: 'Live Member',
				baseRole: MeetRoomMemberRole.SPEAKER,
				customPermissions: {
					canChangeVirtualBackground: true,
					canReadChat: false
				}
			});
			createdUserIds.push(user.userId);

			await openMeeting(page, member.accessUrl, { login: user });
			await expectBackgroundsButtonAvailable(page);
			await expectNoChat(page);

			await updateRoomMemberPermissions(room.roomId, member.memberId, {
				customPermissions: {
					canChangeVirtualBackground: false,
					canReadChat: true
				}
			});

			await expectPermissionsUpdatedNotification(page);
			await expectNoBackgroundsButton(page);
			await expectChatAvailable(page);
		});

		test('removing canJoinMeeting from an identified guest kicks them from the meeting', async ({ page }) => {
			const guest = await createRoomMember(room.roomId, {
				name: 'Kick Guest',
				baseRole: MeetRoomMemberRole.SPEAKER
			});

			await openMeeting(page, guest.accessUrl);

			await updateRoomMemberPermissions(room.roomId, guest.memberId, {
				customPermissions: { canJoinMeeting: false }
			});

			await expectKickedFromMeeting(page);
		});

		test('removing canJoinMeeting from a user member kicks them from the meeting', async ({ page }) => {
			const { user, member } = await createReadyMemberUser(room.roomId, {
				name: 'Kick Member',
				baseRole: MeetRoomMemberRole.SPEAKER
			});
			createdUserIds.push(user.userId);

			await openMeeting(page, member.accessUrl, { login: user });

			await updateRoomMemberPermissions(room.roomId, member.memberId, {
				customPermissions: { canJoinMeeting: false }
			});

			await expectKickedFromMeeting(page);
		});

		test('demoting an in-meeting admin revokes their access (redirect to error page)', async ({ page }) => {
			const admin = (await createReadyUser('Live Admin')).user;
			createdUserIds.push(admin.userId);

			// The admin can access any room; joining via the user URL works regardless of user access.
			await openMeeting(page, room.access.user.url, { login: admin });

			// Demoted to room manager, they are neither owner nor member of this room → access revoked.
			await updateUserRole(admin.userId, MeetUserRole.ROOM_MANAGER);

			await expectMeetingAccessRevoked(page);
		});

		test('demoting an in-meeting room owner to room member revokes their access', async ({ page }) => {
			// A room manager owns their room; demoting to room member transfers ownership away, so their
			// access is revoked while they are in the meeting.
			const owner = await createReadyUser('Live Owner', MeetUserRole.ROOM_MANAGER);
			createdUserIds.push(owner.user.userId);
			const ownedRoom = await createRoomAsUser(owner.accessToken);
			createdRoomIds.push(ownedRoom.roomId);

			await openMeeting(page, ownedRoom.access.user.url, { login: owner.user });

			await updateUserRole(owner.user.userId, MeetUserRole.ROOM_MEMBER);

			await expectMeetingAccessRevoked(page);
		});

		test('promoting an in-meeting room member to admin grants elevated permissions live', async ({ page }) => {
			const { user, member } = await createReadyMemberUser(room.roomId, {
				name: 'Promote Member',
				baseRole: MeetRoomMemberRole.SPEAKER
			});
			createdUserIds.push(user.userId);

			await openMeeting(page, member.accessUrl, { login: user });
			// A speaker cannot end the meeting.
			await expectNoEndMeetingOption(page);

			await updateUserRole(user.userId, MeetUserRole.ADMIN);

			// As an admin they gain every permission live, including ending the meeting.
			await expectPermissionsUpdatedNotification(page);
			await expectEndMeetingOption(page);
		});

		test("deleting an in-meeting user's account kicks them from the meeting", async ({ page }) => {
			// Not tracked in createdUserIds — the account is deleted within the test.
			const { user, member } = await createReadyMemberUser(room.roomId, {
				name: 'Delete Member',
				baseRole: MeetRoomMemberRole.SPEAKER
			});

			await openMeeting(page, member.accessUrl, { login: user });

			await deleteUser(user.userId);

			await expectKickedFromMeeting(page);
		});
	});
});
