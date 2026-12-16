import {
	MeetReaction,
	MeetRoom,
	MeetRoomMemberRole,
	MeetRoomMemberUIBadge,
	MeetUserRole
} from '@openvidu-meet/typings';
import { expect, test, type Browser } from '@playwright/test';
import { toggleChatPanel } from './helpers/chat.helper';
import {
	expectParticipantPanelMuted,
	expectParticipantPanelUnmuted,
	startScreensharing,
	stopScreensharing,
	toggleCamera,
	toggleMicrophone,
	toggleParticipantPanelMute
} from './helpers/media-controls.helper';
import {
	createRoom,
	createRoomAsUser,
	createRoomMember,
	createUser,
	deleteRooms,
	deleteUsers,
	getUserAccessToken
} from './helpers/meet-api.helper';
import { clickJoinMeeting, expectEndScreen, openMeeting, openPrejoin } from './helpers/meeting-navigation.helper';
import { toggleParticipantsPanel } from './helpers/panels.helper';
import {
	expectHandBadge,
	expectHandLoweredByModeratorNotification,
	expectHandRaised,
	expectHandRaisedNotice,
	expectKickButton,
	expectMakeModeratorButton,
	expectModerationControls,
	expectMediaState,
	expectNoMediaReport,
	expectMuteAllButton,
	expectMuteButton,
	expectMutedByModeratorNotification,
	expectNoHandBadge,
	expectNoKickButton,
	expectNoLowerHandButton,
	expectNoMakeModeratorButton,
	expectNoModerationControls,
	expectNoMuteAllButton,
	expectNoMuteButton,
	expectNoParticipantBadge,
	expectNoRemoveModeratorButton,
	expectPanelReaction,
	expectParticipantBadge,
	expectRaisedHandsChip,
	expectReactionPulse,
	expectRemoveModeratorButton,
	expectTileHandPosition,
	expectTileReaction,
	getLocalParticipantId,
	getParticipantIdByName,
	joinParticipants,
	kickParticipant,
	lowerAllHands,
	lowerParticipantHand,
	makeParticipantModerator,
	muteAllParticipantsMedia,
	muteParticipantMedia,
	removeParticipantModerator,
	sendReaction,
	tapSignalling,
	toggleHand,
	type ParticipantConfig
} from './helpers/participant-management.helper';

test.describe('Participants E2E Tests', () => {
	const createdRoomIds: string[] = [];
	const createdUserIds: string[] = [];
	const moderatorName = 'Moderator';
	const speakerName = 'Speaker';

	let room: MeetRoom;
	let roomId: string;

	test.beforeEach(async () => {
		room = await createRoom();
		roomId = room.roomId;
		createdRoomIds.push(roomId);
	});

	test.afterAll(async () => {
		await Promise.all([deleteRooms(createdRoomIds), deleteUsers(createdUserIds)]);
	});

	test.describe('Participant Badges', () => {
		// Freshly created users must change their password on first login, so tests provide both.
		const INITIAL_PASSWORD = 'changeme1';
		const NEW_PASSWORD = 'changed11';

		test('should show the moderator badge for a moderator participant', async ({ browser }) => {
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId,
				participants: [{ name: moderatorName, baseRole: MeetRoomMemberRole.MODERATOR }]
			});

			try {
				const moderatorPage = byName[moderatorName];
				await toggleParticipantsPanel(moderatorPage);

				const moderatorId = await getLocalParticipantId(moderatorPage);
				await expectParticipantBadge(moderatorPage, moderatorId, MeetRoomMemberUIBadge.MODERATOR);
			} finally {
				await removeAllParticipants();
			}
		});

		test('should show no badge for a regular participant', async ({ browser }) => {
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId,
				participants: [{ name: speakerName, baseRole: MeetRoomMemberRole.SPEAKER }]
			});

			try {
				const speakerPage = byName[speakerName];
				await toggleParticipantsPanel(speakerPage);

				const speakerId = await getLocalParticipantId(speakerPage);
				await expectNoParticipantBadge(speakerPage, speakerId);
			} finally {
				await removeAllParticipants();
			}
		});

		test('should show the admin badge for an admin user', async ({ page }) => {
			const userId = `admin${Date.now()}`;
			await createUser({ userId, name: 'Admin User', role: MeetUserRole.ADMIN, password: INITIAL_PASSWORD });
			createdUserIds.push(userId);

			// The admin joins a room they do NOT own (owned by the seeded admin) → ADMIN badge.
			// Being a first login, the app forces the password-change step before reaching the room.
			await openMeeting(page, room.access.user.url, {
				login: { userId, password: INITIAL_PASSWORD, newPassword: NEW_PASSWORD }
			});

			await toggleParticipantsPanel(page);
			const adminId = await getLocalParticipantId(page);
			await expectParticipantBadge(page, adminId, MeetRoomMemberUIBadge.ADMIN);
		});

		test('should show the owner badge for the room owner', async ({ page }) => {
			const userId = `owner${Date.now()}`;
			await createUser({
				userId,
				name: 'Owner User',
				role: MeetUserRole.ROOM_MANAGER,
				password: INITIAL_PASSWORD
			});
			createdUserIds.push(userId);

			// Obtain a full access token (the first login requires a password change) and create the
			// room AS this user, via their token instead of the API key, so they become its owner.
			const accessToken = await getUserAccessToken(userId, INITIAL_PASSWORD, NEW_PASSWORD);
			const ownedRoom = await createRoomAsUser(accessToken);
			createdRoomIds.push(ownedRoom.roomId);

			// The password was already changed via the API, so the UI login skips the change step.
			await openMeeting(page, ownedRoom.access.user.url, {
				login: { userId, password: NEW_PASSWORD }
			});

			await toggleParticipantsPanel(page);
			const ownerId = await getLocalParticipantId(page);
			await expectParticipantBadge(page, ownerId, MeetRoomMemberUIBadge.OWNER);
		});
	});

	test.describe('Promote and demote moderator (canMakeModerator)', () => {
		test('should let a participant with canMakeModerator promote and demote a regular participant', async ({
			browser
		}) => {
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId,
				participants: [
					{ name: moderatorName, baseRole: MeetRoomMemberRole.MODERATOR },
					{ name: speakerName, baseRole: MeetRoomMemberRole.SPEAKER, headless: true }
				]
			});

			try {
				const moderatorPage = byName[moderatorName];
				const speakerPage = byName[speakerName];

				await toggleParticipantsPanel(moderatorPage);
				const speakerId = await getParticipantIdByName(moderatorPage, speakerName);

				// Before promotion: promote available, demote not, no badge.
				await expectMakeModeratorButton(moderatorPage, speakerId);
				await expectNoRemoveModeratorButton(moderatorPage, speakerId);
				await expectNoParticipantBadge(moderatorPage, speakerId);

				// Promote → the participant becomes a moderator, so the demote button replaces promote.
				await makeParticipantModerator(moderatorPage, speakerId);
				await expectParticipantBadge(moderatorPage, speakerId, MeetRoomMemberUIBadge.MODERATOR);
				await expectModerationControls(moderatorPage, speakerId);
				await expectRemoveModeratorButton(moderatorPage, speakerId);
				await expectNoMakeModeratorButton(moderatorPage, speakerId);

				// The promotion is reflected reactively on the promoted participant's own view.
				await toggleParticipantsPanel(speakerPage);
				const speakerLocalId = await getLocalParticipantId(speakerPage);
				await expectParticipantBadge(speakerPage, speakerLocalId, MeetRoomMemberUIBadge.MODERATOR);

				// Demote → back to the original role (no badge, promote available again).
				await removeParticipantModerator(moderatorPage, speakerId);
				await expectNoParticipantBadge(moderatorPage, speakerId);
				await expectMakeModeratorButton(moderatorPage, speakerId);
				await expectNoRemoveModeratorButton(moderatorPage, speakerId);

				await expectNoParticipantBadge(speakerPage, speakerLocalId);
			} finally {
				await removeAllParticipants();
			}
		});

		test('should not let a participant without canMakeModerator promote others', async ({ browser }) => {
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId,
				participants: [
					{
						name: moderatorName,
						baseRole: MeetRoomMemberRole.MODERATOR,
						customPermissions: { canMakeModerator: false }
					},
					{ name: speakerName, baseRole: MeetRoomMemberRole.SPEAKER, headless: true }
				]
			});

			try {
				const moderatorPage = byName[moderatorName];
				await toggleParticipantsPanel(moderatorPage);
				const speakerId = await getParticipantIdByName(moderatorPage, speakerName);

				await expectNoMakeModeratorButton(moderatorPage, speakerId);
			} finally {
				await removeAllParticipants();
			}
		});

		test('should propagate promote and demote changes to other moderators', async ({ browser }) => {
			const moderator1Name = 'Moderator 1';
			const moderator2Name = 'Moderator 2';
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId,
				participants: [
					{ name: moderator1Name, baseRole: MeetRoomMemberRole.MODERATOR },
					{ name: moderator2Name, baseRole: MeetRoomMemberRole.MODERATOR },
					{ name: speakerName, baseRole: MeetRoomMemberRole.SPEAKER, headless: true }
				]
			});

			try {
				const moderator1Page = byName[moderator1Name];
				const moderator2Page = byName[moderator2Name];

				await toggleParticipantsPanel(moderator1Page);
				await toggleParticipantsPanel(moderator2Page);

				// The participant SID is stable across pages, so it can be reused on both moderators' views.
				const speakerId = await getParticipantIdByName(moderator1Page, speakerName);
				await expectNoParticipantBadge(moderator1Page, speakerId);

				// Moderator 1 promotes the speaker...
				await makeParticipantModerator(moderator1Page, speakerId);
				await expectParticipantBadge(moderator1Page, speakerId, MeetRoomMemberUIBadge.MODERATOR);

				// ...and moderator 2 sees the promotion reactively (badge + demote control appear).
				await expectParticipantBadge(moderator2Page, speakerId, MeetRoomMemberUIBadge.MODERATOR);
				await expectRemoveModeratorButton(moderator2Page, speakerId);

				// Moderator 2 demotes the promoted moderator...
				await removeParticipantModerator(moderator2Page, speakerId);
				await expectNoParticipantBadge(moderator2Page, speakerId);

				// ...and moderator 1 sees the demotion reactively (badge gone, promote available again).
				await expectNoParticipantBadge(moderator1Page, speakerId);
				await expectMakeModeratorButton(moderator1Page, speakerId);
			} finally {
				await removeAllParticipants();
			}
		});

		test('should keep a demoted participant in the meeting, as a speaker, when their client rejoins from scratch', async ({
			page,
			browser
		}) => {
			const signalling = await tapSignalling(page);
			const speaker = await createRoomMember(roomId, { name: speakerName, baseRole: MeetRoomMemberRole.SPEAKER });
			await openMeeting(page, speaker.accessUrl);
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId,
				skipRemoteStreamCheck: true,
				participants: [{ name: moderatorName, baseRole: MeetRoomMemberRole.MODERATOR }]
			});

			try {
				const moderatorPage = byName[moderatorName];
				await toggleParticipantsPanel(moderatorPage);
				const speakerId = await getParticipantIdByName(moderatorPage, speakerName);
				await toggleParticipantsPanel(page);
				const speakerLocalId = await getLocalParticipantId(page);

				await makeParticipantModerator(moderatorPage, speakerId);
				await expectParticipantBadge(page, speakerLocalId, MeetRoomMemberUIBadge.MODERATOR);
				await removeParticipantModerator(moderatorPage, speakerId);
				await expectNoParticipantBadge(page, speakerLocalId);

				// The rejoin presents the token the media server refreshed at the demotion, which the
				// server must not take for the moderator token the demotion revoked. A session joined
				// with a revoked token is removed within a second of the rejoin.
				await signalling.requestFullReconnect();
				signalling.completeReconnect();
				await page.waitForTimeout(5_000);

				await expect(page.locator('#layout-container')).toBeVisible();
				await expect(moderatorPage.locator('[data-participant-id]', { hasText: speakerName })).toHaveCount(1);
				await expectNoParticipantBadge(page, speakerLocalId);
			} finally {
				await removeAllParticipants();
			}
		});
	});

	test.describe('Kick participant (canKickParticipants)', () => {
		test('should let a participant with canKickParticipants kick a regular participant', async ({ browser }) => {
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId,
				participants: [
					{ name: moderatorName, baseRole: MeetRoomMemberRole.MODERATOR },
					{ name: speakerName, baseRole: MeetRoomMemberRole.SPEAKER, headless: true }
				]
			});

			try {
				const moderatorPage = byName[moderatorName];
				const speakerPage = byName[speakerName];

				await toggleParticipantsPanel(moderatorPage);
				const speakerId = await getParticipantIdByName(moderatorPage, speakerName);

				await expectKickButton(moderatorPage, speakerId);
				await kickParticipant(moderatorPage, speakerId);

				// The kicked participant is disconnected; the moderator stays in the meeting.
				await expect(speakerPage.locator('#layout-container')).toHaveCount(0, { timeout: 10_000 });
				await expectEndScreen(
					speakerPage,
					'Kicked from Meeting',
					'You were kicked from the meeting by a moderator'
				);
				await expect(moderatorPage.locator('#layout-container')).toBeVisible();
			} finally {
				await removeAllParticipants();
			}
		});

		test('should let a participant with canKickParticipants kick a promoted moderator', async ({ browser }) => {
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId,
				participants: [
					{ name: moderatorName, baseRole: MeetRoomMemberRole.MODERATOR },
					{ name: speakerName, baseRole: MeetRoomMemberRole.SPEAKER, headless: true }
				]
			});

			try {
				const moderatorPage = byName[moderatorName];
				const speakerPage = byName[speakerName];

				await toggleParticipantsPanel(moderatorPage);
				const speakerId = await getParticipantIdByName(moderatorPage, speakerName);

				// Promote the participant to moderator — unlike an original moderator, a promoted
				// moderator keeps a MODERATOR badge but can still be kicked.
				await makeParticipantModerator(moderatorPage, speakerId);
				await expectParticipantBadge(moderatorPage, speakerId, MeetRoomMemberUIBadge.MODERATOR);
				await expectKickButton(moderatorPage, speakerId);

				await kickParticipant(moderatorPage, speakerId);

				// The kicked promoted moderator is disconnected; the original moderator stays in the meeting.
				await expect(speakerPage.locator('#layout-container')).toHaveCount(0, { timeout: 10_000 });
				await expect(moderatorPage.locator('#layout-container')).toBeVisible();
			} finally {
				await removeAllParticipants();
			}
		});

		test('should let a kicked participant join again through the same link', async ({ browser }) => {
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId,
				participants: [{ name: moderatorName, baseRole: MeetRoomMemberRole.MODERATOR }]
			});
			const speakerPage = await browser.newPage();
			const speakerLink = room.access.anonymous.speaker.url;

			try {
				const moderatorPage = byName[moderatorName];
				await openMeeting(speakerPage, speakerLink, { name: speakerName });

				await toggleParticipantsPanel(moderatorPage);
				await kickParticipant(moderatorPage, await getParticipantIdByName(moderatorPage, speakerName));
				await expect(speakerPage.locator('#layout-container')).toHaveCount(0, { timeout: 10_000 });

				await openMeeting(speakerPage, speakerLink, { name: speakerName });
				await expect(speakerPage.locator('#layout-container')).toBeVisible();
				await expect(moderatorPage.locator('[data-participant-id]', { hasText: speakerName })).toHaveCount(1);
			} finally {
				await speakerPage.close();
				await removeAllParticipants();
			}
		});

		test('should not let a participant without canKickParticipants kick others', async ({ browser }) => {
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId,
				participants: [
					{
						name: moderatorName,
						baseRole: MeetRoomMemberRole.MODERATOR,
						customPermissions: { canKickParticipants: false }
					},
					{ name: speakerName, baseRole: MeetRoomMemberRole.SPEAKER, headless: true }
				]
			});

			try {
				const moderatorPage = byName[moderatorName];
				await toggleParticipantsPanel(moderatorPage);
				const speakerId = await getParticipantIdByName(moderatorPage, speakerName);

				await expectNoKickButton(moderatorPage, speakerId);
			} finally {
				await removeAllParticipants();
			}
		});
	});

	// The panel is the only UI that mutes someone else, and the muted participant is never told in
	// words — their own toolbar reading off IS the notice, so that is what every case asserts.
	test.describe('Joining again', () => {
		test('should keep the name of an identified guest who joins again from a second tab', async ({ browser }) => {
			const guestName = 'Returning Guest';
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId,
				participants: [{ name: moderatorName, baseRole: MeetRoomMemberRole.MODERATOR }]
			});
			const { accessUrl } = await createRoomMember(roomId, {
				name: guestName,
				baseRole: MeetRoomMemberRole.SPEAKER
			});
			const firstTab = await browser.newPage();
			const secondTab = await browser.newPage();

			try {
				const moderatorPage = byName[moderatorName];
				const participantRows = moderatorPage.locator('[data-participant-id]');
				await toggleParticipantsPanel(moderatorPage);
				await openMeeting(firstTab, accessUrl);
				await expect(participantRows.filter({ hasText: guestName })).toHaveCount(1);

				await openMeeting(secondTab, accessUrl);
				await expect(firstTab.locator('#layout-container')).toHaveCount(0, { timeout: 10_000 });
				await expectEndScreen(
					firstTab,
					'Disconnected from Meeting',
					'This meeting was closed because you joined it from another tab or device'
				);
				await expect(participantRows.filter({ hasText: guestName })).toHaveCount(1);
				await expect(participantRows.filter({ hasText: `${guestName}_` })).toHaveCount(0);
			} finally {
				await firstTab.close();
				await secondTab.close();
				await removeAllParticipants();
			}
		});
	});

	test.describe('Reserved name', () => {
		test('should show a participant who joins as Meeting as Meeting_1', async ({ browser }) => {
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId,
				accessUrl: room.access.anonymous.speaker.url,
				mode: 'sequential',
				participants: [{ name: moderatorName }, { name: 'Meeting' }]
			});

			try {
				const moderatorPage = byName[moderatorName];
				const participantRows = moderatorPage.locator('[data-participant-id]');
				await toggleParticipantsPanel(moderatorPage);

				await expect(participantRows.filter({ hasText: 'Meeting_1' })).toHaveCount(1);
				await expect(participantRows.filter({ hasText: /^\s*Meeting\s*$/ })).toHaveCount(0);
			} finally {
				await removeAllParticipants();
			}
		});
	});

	test.describe('Mute participant media (participantMute)', () => {
		const joinModeratorAndSpeaker = (browser: Browser, speaker: Partial<ParticipantConfig> = {}) =>
			joinParticipants(browser, {
				roomId,
				participants: [
					{ name: moderatorName, baseRole: MeetRoomMemberRole.MODERATOR },
					{ name: speakerName, baseRole: MeetRoomMemberRole.SPEAKER, headless: true, ...speaker }
				]
			});

		test('should notify, let the muted participant recover and turn off a participant microphone and camera from the participants panel', async ({
			browser
		}) => {
			const { byName, removeAllParticipants } = await joinModeratorAndSpeaker(browser);

			try {
				const moderatorPage = byName[moderatorName];
				const speakerPage = byName[speakerName];

				await toggleParticipantsPanel(moderatorPage);
				const speakerId = await getParticipantIdByName(moderatorPage, speakerName);

				await test.step('should notify the muted participant with a notification', async () => {
					await muteParticipantMedia(moderatorPage, speakerId, 'audio');
					await expect(speakerPage.locator('#mic-btn #mic_off')).toBeVisible({ timeout: 15_000 });

					await expectMutedByModeratorNotification(speakerPage);
				});

				await test.step('should let the muted participant turn the microphone back on', async () => {
					// A mute, not a lock: the participant keeps the permission to publish audio.
					await toggleMicrophone(speakerPage);
					await expect(speakerPage.locator('#mic-btn #mic')).toBeVisible({ timeout: 10_000 });

					// And nothing latched — the moderator can mute the re-enabled device again.
					await expectMuteButton(moderatorPage, speakerId, 'audio');
					await muteParticipantMedia(moderatorPage, speakerId, 'audio');
					await expect(speakerPage.locator('#mic-btn #mic_off')).toBeVisible({ timeout: 15_000 });
				});

				await test.step('should turn off a participant microphone and camera from the participants panel', async () => {
					await toggleMicrophone(speakerPage);
					await expect(speakerPage.locator('#mic-btn #mic')).toBeVisible({ timeout: 10_000 });

					await expectMuteButton(moderatorPage, speakerId, 'audio');
					await muteParticipantMedia(moderatorPage, speakerId, 'audio');
					await expect(speakerPage.locator('#mic-btn #mic_off')).toBeVisible({ timeout: 15_000 });

					// A device that is off cannot be turned back on by anyone, so its button reports the state
					// and stops being actionable.
					await expectNoMuteButton(moderatorPage, speakerId, 'audio');

					await muteParticipantMedia(moderatorPage, speakerId, 'video');
					await expect(speakerPage.locator('#camera-btn #videocam_off')).toBeVisible({ timeout: 15_000 });
					await expectNoMuteButton(moderatorPage, speakerId, 'video');
				});
			} finally {
				await removeAllParticipants();
			}
		});

		test('should stop a participant screen share', async ({ browser }) => {
			const { byName, removeAllParticipants } = await joinModeratorAndSpeaker(browser, { screenShare: true });

			try {
				const moderatorPage = byName[moderatorName];
				const speakerPage = byName[speakerName];

				await toggleParticipantsPanel(moderatorPage);
				const speakerId = await getParticipantIdByName(moderatorPage, speakerName);

				await expectMuteButton(moderatorPage, speakerId, 'screenShare');
				await muteParticipantMedia(moderatorPage, speakerId, 'screenShare');

				// Muting the track alone would leave the publication — and every UI saying "sharing".
				await expect(speakerPage.locator('.OV_screen .local')).toHaveCount(0, { timeout: 15_000 });
				await expectNoMediaReport(moderatorPage, speakerId, 'screenShare');
			} finally {
				await removeAllParticipants();
			}
		});

		test('should not offer the mute controls to a participant without participantMute', async ({ browser }) => {
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId,
				participants: [
					{
						name: moderatorName,
						baseRole: MeetRoomMemberRole.MODERATOR,
						customPermissions: { participantMute: false }
					},
					{ name: speakerName, baseRole: MeetRoomMemberRole.SPEAKER, headless: true }
				]
			});

			try {
				const moderatorPage = byName[moderatorName];
				await toggleParticipantsPanel(moderatorPage);
				const speakerId = await getParticipantIdByName(moderatorPage, speakerName);

				// The rest of the moderation controls are still there, so the absence is the permission
				// and not an unrendered panel item.
				await expectKickButton(moderatorPage, speakerId);
				await expectNoMuteButton(moderatorPage, speakerId, 'audio');
				await expectNoMuteButton(moderatorPage, speakerId, 'video');
				await expectNoMuteAllButton(moderatorPage);
			} finally {
				await removeAllParticipants();
			}
		});

		test('should not offer the mute controls for another moderator', async ({ browser }) => {
			const otherModeratorName = 'Other Moderator';
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId,
				participants: [
					{ name: moderatorName, baseRole: MeetRoomMemberRole.MODERATOR },
					{ name: otherModeratorName, baseRole: MeetRoomMemberRole.MODERATOR, headless: true }
				]
			});

			try {
				const moderatorPage = byName[moderatorName];
				await toggleParticipantsPanel(moderatorPage);
				const otherModeratorId = await getParticipantIdByName(moderatorPage, otherModeratorName);

				await expectParticipantBadge(moderatorPage, otherModeratorId, MeetRoomMemberUIBadge.MODERATOR);
				await expectNoMuteButton(moderatorPage, otherModeratorId, 'audio');
				await expectNoMuteButton(moderatorPage, otherModeratorId, 'video');
			} finally {
				await removeAllParticipants();
			}
		});

		test('should mute every participant microphone via the mute-all button, leaving the caller alone', async ({
			browser
		}) => {
			const secondSpeakerName = 'Second Speaker';
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId,
				participants: [
					{ name: moderatorName, baseRole: MeetRoomMemberRole.MODERATOR },
					{ name: speakerName, baseRole: MeetRoomMemberRole.SPEAKER, headless: true },
					{ name: secondSpeakerName, baseRole: MeetRoomMemberRole.SPEAKER, headless: true }
				]
			});

			try {
				const moderatorPage = byName[moderatorName];
				const speakerPage = byName[speakerName];
				const secondSpeakerPage = byName[secondSpeakerName];

				await toggleParticipantsPanel(moderatorPage);
				await expectMuteAllButton(moderatorPage);
				await muteAllParticipantsMedia(moderatorPage);

				await expect(speakerPage.locator('#mic-btn #mic_off')).toBeVisible({ timeout: 15_000 });
				await expect(secondSpeakerPage.locator('#mic-btn #mic_off')).toBeVisible({ timeout: 15_000 });

				// The backend excludes the caller from a bulk mute: muting everyone else must not
				// reach back to the moderator's own microphone.
				await expect(moderatorPage.locator('#mic-btn #mic')).toBeVisible();
			} finally {
				await removeAllParticipants();
			}
		});
	});

	test.describe('Raise hand (participantLowerHand)', () => {
		// Not "Second Speaker": the row lookup matches names by text, and the local row comes first.
		const secondSpeakerName = 'Observer';

		const joinModeratorAndSpeakers = (browser: Browser, speakers = [speakerName]) =>
			joinParticipants(browser, {
				roomId,
				participants: [
					{ name: moderatorName, baseRole: MeetRoomMemberRole.MODERATOR },
					...speakers.map((name) => ({ name, baseRole: MeetRoomMemberRole.SPEAKER }))
				]
			});

		test('should raise, list, lower and announce the hands of a moderator and a speaker', async ({ browser }) => {
			const { byName, removeAllParticipants } = await joinModeratorAndSpeakers(browser);

			try {
				const moderatorPage = byName[moderatorName];
				const speakerPage = byName[speakerName];

				await test.step('should toggle the hand once per press of the R key, announcing it only while it is up', async () => {
					const handRequests: (string | null)[] = [];
					speakerPage.on('request', (request) => {
						if (request.url().endsWith('/hand')) handRequests.push(request.postData());
					});

					await speakerPage.locator('#raise-hand-button').hover();
					await expect(speakerPage.locator('.mat-mdc-tooltip')).toHaveText('Raise hand (R)');
					await speakerPage.mouse.move(0, 0);

					// Held down, the key repeats.
					await speakerPage.keyboard.down('r');
					await expectHandRaised(speakerPage, true);
					await expectHandRaisedNotice(moderatorPage, `${speakerName} raised their hand`);
					await speakerPage.keyboard.down('r');
					await speakerPage.keyboard.up('r');

					await speakerPage.keyboard.press('r');
					await expectHandRaised(speakerPage, false);
					await expectHandRaisedNotice(moderatorPage, false);
					expect(handRequests).toEqual(['{"handRaised":true}', '{"handRaised":false}']);
				});

				await test.step('should show a raised hand to everyone, in the panel and on the tile, in queue order', async () => {
					await toggleHand(speakerPage);
					await expectHandRaised(speakerPage, true);
					await expectRaisedHandsChip(moderatorPage, 1);

					await moderatorPage.locator('#raised-hands-chip').click();
					const speakerId = await getParticipantIdByName(moderatorPage, speakerName);
					await expectHandBadge(moderatorPage, speakerId);
					await expectTileHandPosition(moderatorPage, speakerName, 1);

					// The queue is ordered by raise time: the moderator's hand goes up second.
					await toggleHand(moderatorPage);
					const moderatorId = await getLocalParticipantId(moderatorPage);
					await expectHandBadge(moderatorPage, moderatorId);
					await expectTileHandPosition(moderatorPage, moderatorName, 2);
					await expectRaisedHandsChip(speakerPage, 2);

					await toggleHand(speakerPage);
					await expectHandRaised(speakerPage, false);
					await expectNoHandBadge(moderatorPage, speakerId);
					await expectTileHandPosition(moderatorPage, moderatorName, 1);
					await expectRaisedHandsChip(moderatorPage, 1);

					await toggleHand(moderatorPage);
					await expectHandRaised(moderatorPage, false);
				});

				await test.step('should let a moderator lower a participant hand from the row menu, notifying them', async () => {
					await toggleHand(speakerPage);
					const speakerId = await getParticipantIdByName(moderatorPage, speakerName);
					await expectHandBadge(moderatorPage, speakerId);

					await lowerParticipantHand(moderatorPage, speakerId);

					await expectHandRaised(speakerPage, false);
					await expectHandLoweredByModeratorNotification(speakerPage);
					await expectNoHandBadge(moderatorPage, speakerId);
				});

				await test.step('should head the panel with the lower-all strip only once someone else raises a hand', async () => {
					await toggleHand(moderatorPage);
					await expect(moderatorPage.locator('#lower-own-hand-btn')).toBeVisible({ timeout: 10_000 });
					await expect(moderatorPage.locator('#panel-hand-actions')).toHaveCount(0);

					await toggleHand(speakerPage);
					const strip = moderatorPage.locator('#panel-hand-actions');
					await expect(strip).toContainText('(2)', { timeout: 10_000 });
					const stripTop = (await strip.boundingBox())!.y;
					const localTop = (await moderatorPage.locator('.local-participant-container').boundingBox())!.y;
					expect(stripTop).toBeLessThan(localTop);

					await moderatorPage.locator('#lower-own-hand-btn').click();
					await expectHandRaised(moderatorPage, false);
					await expect(moderatorPage.locator('#lower-own-hand-btn')).toHaveCount(0);
					await expect(strip).toContainText('(1)', { timeout: 10_000 });
					await expectHandRaised(speakerPage, true);
				});
			} finally {
				await removeAllParticipants();
			}
		});

		test('should gather, order, lower and withhold the hands of two speakers watched by a moderator', async ({
			browser
		}) => {
			const { byName, removeAllParticipants } = await joinModeratorAndSpeakers(browser, [
				speakerName,
				secondSpeakerName
			]);

			try {
				const moderatorPage = byName[moderatorName];
				const speakerPage = byName[speakerName];
				const otherSpeakerPage = byName[secondSpeakerName];

				await test.step('should gather the hands raised together into one notice', async () => {
					await toggleHand(speakerPage);
					await expectHandRaisedNotice(moderatorPage, `${speakerName} raised their hand`);
					await toggleHand(otherSpeakerPage);
					await expectHandRaisedNotice(moderatorPage, `${speakerName} and 1 more raised their hand`);

					await toggleHand(speakerPage);
					await expectHandRaisedNotice(moderatorPage, `${secondSpeakerName} raised their hand`);

					await toggleHand(otherSpeakerPage);
					await expectHandRaised(otherSpeakerPage, false);
				});

				await test.step('should list the raised hands first in the participants panel', async () => {
					await toggleHand(otherSpeakerPage);

					await toggleParticipantsPanel(moderatorPage);
					const rows = moderatorPage.locator('#remote-participants-container [data-participant-name]');
					await expect(rows.first()).toHaveAttribute('data-participant-name', secondSpeakerName, {
						timeout: 10_000
					});

					await toggleHand(otherSpeakerPage);
					await expectHandRaised(otherSpeakerPage, false);
				});

				await test.step('should not offer lowering hands to a participant without participantLowerHand', async () => {
					await toggleHand(speakerPage);
					await toggleParticipantsPanel(otherSpeakerPage);
					const speakerId = await getParticipantIdByName(otherSpeakerPage, speakerName);
					await expectHandBadge(otherSpeakerPage, speakerId);

					await expectNoLowerHandButton(otherSpeakerPage, speakerId);
					await expect(otherSpeakerPage.locator('#lower-all-hands-btn')).toHaveCount(0);

					await toggleHand(speakerPage);
					await expectHandRaised(speakerPage, false);
				});

				await test.step('should lower every hand at once from the participants panel', async () => {
					await toggleHand(speakerPage);
					await toggleHand(otherSpeakerPage);
					await expectHandBadge(
						moderatorPage,
						await getParticipantIdByName(moderatorPage, secondSpeakerName)
					);

					await lowerAllHands(moderatorPage);

					await expectHandRaised(speakerPage, false);
					await expectHandRaised(otherSpeakerPage, false);
					await expect(moderatorPage.locator('#lower-all-hands-btn')).toHaveCount(0, { timeout: 10_000 });
					await expectRaisedHandsChip(moderatorPage, 0);
				});
			} finally {
				await removeAllParticipants();
			}
		});

		test('should hide the raise hand button when the room has the feature off', async ({ browser }) => {
			const roomWithoutHands = await createRoom({
				config: { raiseHand: { enabled: false } } as MeetRoom['config']
			});
			createdRoomIds.push(roomWithoutHands.roomId);
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId: roomWithoutHands.roomId,
				participants: [{ name: speakerName, baseRole: MeetRoomMemberRole.SPEAKER }]
			});

			try {
				await expect(byName[speakerName].locator('#raise-hand-button')).toHaveCount(0);
			} finally {
				await removeAllParticipants();
			}
		});
	});

	test.describe('Reactions (participantSendReaction)', () => {
		const joinModeratorAndSpeaker = (browser: Browser) =>
			joinParticipants(browser, {
				roomId,
				participants: [
					{ name: moderatorName, baseRole: MeetRoomMemberRole.MODERATOR },
					{ name: speakerName, baseRole: MeetRoomMemberRole.SPEAKER }
				]
			});

		test('should show a reaction to everyone, on the tile, in the panel and in the pulse, until it fades', async ({
			browser
		}) => {
			const { byName, removeAllParticipants } = await joinModeratorAndSpeaker(browser);

			try {
				const moderatorPage = byName[moderatorName];
				const speakerPage = byName[speakerName];

				await sendReaction(speakerPage, MeetReaction.THUMBS_UP);

				await expectTileReaction(moderatorPage, speakerName, '👍');
				await expectTileReaction(speakerPage, speakerName, '👍');
				await expect(speakerPage.locator('#reactions-button')).toHaveClass(/active/);
				await expectReactionPulse(moderatorPage, ['👍1']);

				await moderatorPage.locator('#reaction-pulse').click();
				await expectPanelReaction(
					moderatorPage,
					await getParticipantIdByName(moderatorPage, speakerName),
					'👍'
				);

				await expectTileReaction(moderatorPage, speakerName, false);
				await expectReactionPulse(moderatorPage, false);
				await expect(speakerPage.locator('#reactions-button')).not.toHaveClass(/active/);
			} finally {
				await removeAllParticipants();
			}
		});

		test('should replace a reaction with the next one of the same participant', async ({ browser }) => {
			const { byName, removeAllParticipants } = await joinModeratorAndSpeaker(browser);

			try {
				const moderatorPage = byName[moderatorName];
				const speakerPage = byName[speakerName];

				await sendReaction(speakerPage, MeetReaction.FACE_WITH_OPEN_MOUTH);
				await expectTileReaction(moderatorPage, speakerName, '😮');
				await sendReaction(moderatorPage, MeetReaction.FACE_WITH_OPEN_MOUTH);
				await expectReactionPulse(speakerPage, ['😮2']);

				await sendReaction(speakerPage, MeetReaction.CLAPPING_HANDS);
				await expectTileReaction(moderatorPage, speakerName, '👏');
				await expectReactionPulse(speakerPage, ['😮1', '👏1']);
			} finally {
				await removeAllParticipants();
			}
		});

		test('should not show a participant who joins later the reactions sent before they joined', async ({
			browser
		}) => {
			const { byName, removeAllParticipants } = await joinModeratorAndSpeaker(browser);
			const latePage = await browser.newPage();

			try {
				const moderatorPage = byName[moderatorName];
				await openPrejoin(latePage, room.access.anonymous.speaker.url, { name: 'Late Joiner' });

				await sendReaction(byName[speakerName], MeetReaction.THUMBS_UP);
				await expectTileReaction(moderatorPage, speakerName, '👍');
				await clickJoinMeeting(latePage);
				await expect(latePage.locator('#participant-name', { hasText: speakerName })).toBeVisible({
					timeout: 15_000
				});

				await expect(latePage.locator('.tile-reaction')).toHaveCount(0);
				await expect(latePage.locator('#reaction-pulse')).toHaveCount(0);
				await expectTileReaction(moderatorPage, speakerName, '👍');
			} finally {
				await latePage.close();
				await removeAllParticipants();
			}
		});

		test('should keep the status rail of a phone in one row until its chips no longer fit, then move the hands and reactions below', async ({
			browser
		}) => {
			const { byName, removeAllParticipants } = await joinModeratorAndSpeaker(browser);

			try {
				const moderatorPage = byName[moderatorName];
				const speakerPage = byName[speakerName];
				const chipBoxes = () =>
					Promise.all(
						['#meeting-elapsed-time', '#raised-hands-chip', '#reaction-pulse'].map(
							async (chip) => (await moderatorPage.locator(chip).boundingBox())!
						)
					);
				await moderatorPage.setViewportSize({ width: 390, height: 700 });

				await toggleHand(speakerPage);
				await sendReaction(speakerPage, MeetReaction.THUMBS_UP);
				await expectRaisedHandsChip(moderatorPage, 1);
				await expectReactionPulse(moderatorPage, ['👍1']);

				const [clock, hand, pulse] = await chipBoxes();
				expect(Math.abs(hand.y - clock.y)).toBeLessThan(2);
				expect(Math.abs(pulse.y - clock.y)).toBeLessThan(2);

				await moderatorPage.setViewportSize({ width: 220, height: 700 });

				await expect
					.poll(async () => {
						const [narrowClock, narrowHand] = await chipBoxes();
						return narrowHand.y > narrowClock.y + narrowClock.height;
					})
					.toBe(true);
				const [, narrowHand, narrowPulse] = await chipBoxes();
				expect(Math.abs(narrowPulse.y - narrowHand.y)).toBeLessThan(2);
				expect(narrowHand.x + narrowHand.width).toBeLessThanOrEqual(narrowPulse.x);
			} finally {
				await removeAllParticipants();
			}
		});

		test('should send reactions by key, by hover and by a quick burst of clicks', async ({ browser }) => {
			const { byName, removeAllParticipants } = await joinModeratorAndSpeaker(browser);

			try {
				const speakerPage = byName[speakerName];
				const option = (reaction: MeetReaction) =>
					speakerPage.locator(`.reaction-row .reaction-option[data-reaction="${reaction}"]`);

				await test.step('should open the picker with the E key and send the reaction of the digit pressed', async () => {
					await speakerPage.keyboard.press('e');
					await expect(speakerPage.locator('.reaction-row')).toBeVisible({ timeout: 10_000 });
					await speakerPage.keyboard.press('5');

					await expect(speakerPage.locator('.reaction-row')).toHaveCount(0);
					await expectTileReaction(byName[moderatorName], speakerName, '😕');
				});

				await test.step('should open the picker on hover and close it once the pointer leaves', async () => {
					await speakerPage.locator('#reactions-button').hover();
					await expect(speakerPage.locator('.reaction-row')).toBeVisible({ timeout: 5_000 });
					await option(MeetReaction.CLAPPING_HANDS).click();
					await expectTileReaction(byName[moderatorName], speakerName, '👏');
					await expect(speakerPage.locator('.reaction-row')).toBeVisible();

					await speakerPage.mouse.move(10, 10);
					await expect(speakerPage.locator('.reaction-row')).toHaveCount(0, { timeout: 5_000 });
				});

				await test.step('should show a quick burst of reactions at once and send only the last one', async () => {
					await speakerPage.locator('#reactions-button').click();
					await option(MeetReaction.THUMBS_UP).click();
					await option(MeetReaction.GRINNING_FACE).click();
					await option(MeetReaction.RED_HEART).click();
					await expectTileReaction(speakerPage, speakerName, '❤️');

					await expectTileReaction(byName[moderatorName], speakerName, '❤️');
					await expectReactionPulse(byName[moderatorName], ['❤️1']);
				});
			} finally {
				await removeAllParticipants();
			}
		});

		test('should leave the digits to the chat once the picker goes away with the desktop toolbar', async ({
			browser
		}) => {
			const { byName, removeAllParticipants } = await joinModeratorAndSpeaker(browser);

			try {
				const speakerPage = byName[speakerName];

				await speakerPage.keyboard.press('e');
				await expect(speakerPage.locator('.reaction-row')).toBeVisible({ timeout: 10_000 });
				// Too narrow for the full toolbar, so it turns compact and the desktop reactions button goes.
				await speakerPage.setViewportSize({ width: 390, height: 900 });
				await expect(speakerPage.locator('#reactions-button')).toHaveCount(0);
				await speakerPage.setViewportSize({ width: 1366, height: 900 });

				await toggleChatPanel(speakerPage);
				await speakerPage.locator('#chat-input').pressSequentially('room 101');

				await expect(speakerPage.locator('#chat-input')).toHaveValue('room 101');
				await expect(speakerPage.locator('#reactions-button')).not.toHaveClass(/active/);
			} finally {
				await removeAllParticipants();
			}
		});

		test('should leave out the picker without participantSendReaction, still showing the reactions of others', async ({
			browser
		}) => {
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId,
				participants: [
					{ name: moderatorName, baseRole: MeetRoomMemberRole.MODERATOR },
					{
						name: speakerName,
						baseRole: MeetRoomMemberRole.SPEAKER,
						customPermissions: { participantSendReaction: false }
					}
				]
			});

			try {
				const speakerPage = byName[speakerName];

				await expect(speakerPage.locator('#reactions-button')).toHaveCount(0);

				await sendReaction(byName[moderatorName], MeetReaction.RED_HEART);
				await expectTileReaction(speakerPage, moderatorName, '❤️');
			} finally {
				await removeAllParticipants();
			}
		});

		test('should leave out the picker when the room has reactions off', async ({ browser }) => {
			const roomWithoutReactions = await createRoom({
				config: { reactions: { enabled: false } } as MeetRoom['config']
			});
			createdRoomIds.push(roomWithoutReactions.roomId);
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId: roomWithoutReactions.roomId,
				participants: [{ name: moderatorName, baseRole: MeetRoomMemberRole.MODERATOR }]
			});

			try {
				await expect(byName[moderatorName].locator('#reactions-button')).toHaveCount(0);
			} finally {
				await removeAllParticipants();
			}
		});
	});

	test.describe('Original moderator protection', () => {
		test('should not let a promoted moderator demote or kick an original moderator', async ({ browser }) => {
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId,
				participants: [
					{ name: moderatorName, baseRole: MeetRoomMemberRole.MODERATOR },
					{ name: speakerName, baseRole: MeetRoomMemberRole.SPEAKER, headless: true }
				]
			});

			try {
				const originalModeratorPage = byName[moderatorName];
				const promotedModeratorPage = byName[speakerName];

				// The original moderator promotes the regular participant to moderator.
				await toggleParticipantsPanel(originalModeratorPage);
				const promotedId = await getParticipantIdByName(originalModeratorPage, speakerName);
				await makeParticipantModerator(originalModeratorPage, promotedId);
				await expectParticipantBadge(originalModeratorPage, promotedId, MeetRoomMemberUIBadge.MODERATOR);

				// The promoted moderator has full moderator permissions but must not be able to demote
				// or kick the original moderator (protection is based on the target, not the actor).
				await toggleParticipantsPanel(promotedModeratorPage);
				const originalModeratorId = await getParticipantIdByName(promotedModeratorPage, moderatorName);

				await expectParticipantBadge(
					promotedModeratorPage,
					originalModeratorId,
					MeetRoomMemberUIBadge.MODERATOR
				);
				await expectNoRemoveModeratorButton(promotedModeratorPage, originalModeratorId);
				await expectNoKickButton(promotedModeratorPage, originalModeratorId);
				await expectNoModerationControls(promotedModeratorPage, originalModeratorId);
			} finally {
				await removeAllParticipants();
			}
		});
	});

	test.describe('Participant Panel Indicators', () => {
		test('should reactively toggle screen-share, camera-off, and mic-off indicators while the panel is open', async ({
			browser
		}) => {
			const { pages, removeAllParticipants } = await joinParticipants(browser, {
				roomId,
				participants: [{ name: 'participant-0' }, { name: 'participant-1', headless: true }]
			});
			const [pageA, pageB] = pages;

			try {
				// A opens the participants panel BEFORE B's state changes — the panel must react in place.
				await toggleParticipantsPanel(pageA);
				await expect(pageA.locator('.local-participant-container')).toBeVisible({ timeout: 5_000 });

				const remoteId = await getParticipantIdByName(pageA, 'participant-1');

				// Initially: camera on, mic on, not sharing.
				await expectMediaState(pageA, remoteId, 'video', 'active');
				await expectMediaState(pageA, remoteId, 'audio', 'active');
				await expectNoMediaReport(pageA, remoteId, 'screenShare');

				// B turns their camera off, then back on.
				await toggleCamera(pageB);
				await expectMediaState(pageA, remoteId, 'video', 'off');

				await toggleCamera(pageB);
				await expectMediaState(pageA, remoteId, 'video', 'active');

				// B starts screen sharing.
				await startScreensharing(pageB);
				await expectMediaState(pageA, remoteId, 'screenShare', 'active');

				// B mutes their mic; the screen share keeps reporting independently.
				await toggleMicrophone(pageB);
				await expectMediaState(pageA, remoteId, 'audio', 'off');
				await expectMediaState(pageA, remoteId, 'screenShare', 'active');

				// B un-mutes.
				await toggleMicrophone(pageB);
				await expectMediaState(pageA, remoteId, 'audio', 'active');

				// B stops screen sharing.
				await stopScreensharing(pageB);
				await expectNoMediaReport(pageA, remoteId, 'screenShare');
			} finally {
				await removeAllParticipants();
			}
		});
	});

	test.describe('Mute remote participant audio', () => {
		test('should toggle muting a remote participant audio from the participants panel', async ({ browser }) => {
			const { byName, removeAllParticipants } = await joinParticipants(browser, {
				roomId,
				participants: [{ name: 'participant-0' }, { name: 'participant-1', headless: true }]
			});

			try {
				const localPage = byName['participant-0'];
				const remoteName = 'participant-1';

				await toggleParticipantsPanel(localPage);

				// The remote participant starts unmuted; the local user mutes and then unmutes them.
				await expectParticipantPanelUnmuted(localPage, remoteName);

				await toggleParticipantPanelMute(localPage, remoteName);
				await expectParticipantPanelMuted(localPage, remoteName);

				await toggleParticipantPanelMute(localPage, remoteName);
				await expectParticipantPanelUnmuted(localPage, remoteName);
			} finally {
				await removeAllParticipants();
			}
		});
	});
});
