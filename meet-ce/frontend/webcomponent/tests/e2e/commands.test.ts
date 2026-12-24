import {
	EmbeddedCommandErrorCode,
	EmbeddedEventName,
	LeftEventReason,
	MeetEventOrigin,
	MeetWaitingParticipantStatus,
	MeetParticipantModerationAction,
	MeetReaction,
	MeetRecordingInfo,
	MeetRecordingStatus,
	MeetRoomMemberRole,
	MeetRoomOptions,
	MeetWebhookEventType
} from '@openvidu-meet/typings';
import { Browser, BrowserContext, expect, Page, test } from '@playwright/test';
import { INTEGRATIONS, meetLocator, wcLocator } from '../helpers/webcomponent.helper';
import { createRtmpSink, deleteRtmpSinks } from '../helpers/broadcast-sink.helper';
import {
	createRoom,
	decideOnWaitingParticipants,
	getChatHistory,
	sendChatSystemMessage,
	deleteRooms,
	getWaitingParticipants,
	getRecording,
	listMeetingParticipants
} from '../helpers/meet-api.helper';
import {
	expectPrejoinCameraEnabled,
	expectPrejoinMicEnabled,
	expectToolbarCameraEnabled,
	expectToolbarMicEnabled
} from '../helpers/media-controls.helper';
import {
	askToJoin,
	broadcastStartCommand,
	chatMessageId,
	chatDeleteMessageCommand,
	chatEditMessageCommand,
	chatMessageDeletedLocator,
	chatMessageReactionsChangedLocator,
	chatMessageReceivedLocator,
	chatMessageUpdatedLocator,
	chatPanelRow,
	chatAddReactionCommand,
	chatRemoveReactionCommand,
	reactFromChatPanel,
	chatReplyQuote,
	chatSendMessageCommand,
	openChatPanel,
	sendChatFromPanel,
	broadcastStartToCommand,
	broadcastStopAllCommand,
	broadcastStopCommand,
	endMeetingCommand,
	endMeetingLegacyCommand,
	eventLocator,
	eventPayloadField,
	eventPayloads,
	expectEvent,
	expectWebhook,
	participantHandChangedLocator,
	participantLowerAllHandsCommand,
	participantLowerHandCommand,
	participantRaiseHandCommand,
	joinedParticipantIdentity,
	kickParticipantCommand,
	kickParticipantLegacyCommand,
	leaveMeeting,
	leaveRoomCommand,
	leaveRoomLegacyCommand,
	waitingParticipantAdmitAllCommand,
	waitingParticipantAdmitCommand,
	waitingParticipantRejectAllCommand,
	waitingParticipantRejectCommand,
	mediaToggleAudioCommand,
	mediaToggleScreenShareCommand,
	mediaToggleVideoCommand,
	openMeeting,
	openMeetingAtMediaSetup,
	participantMuteAllCommand,
	participantMuteCommand,
	participantSendReactionCommand,
	participantReactionSentLocator,
	participantUpdateRoleCommand,
	pdfFile,
	recordingStartCommand,
	recordingEventLocator,
	recordingStopCommand,
	removeEmbeddedMeeting,
	resultOf
} from '../helpers/testapp.helper';
import { getWebhookFromStorage } from '../helpers/ui-utils.helper';

/** The console warnings the page logs from now on. */
const collectWarnings = (page: Page): string[] => {
	const warnings: string[] = [];
	page.on('console', (message) => {
		if (message.type() === 'warning') warnings.push(message.text());
	});
	return warnings;
};

// The command/event API is identical across embedding transports — only the
// delivery differs (element methods/DOM events vs. postMessage). Each spec runs
// against both, selecting the integration through the testapp's UI. The primary
// page uses the parametrized integration; secondary (speaker) pages always use
// the webcomponent, since they only need to be a second participant.
for (const integration of INTEGRATIONS) {
	test.describe(`WebComponent Commands E2E Tests [${integration}]`, () => {
		const createdRoomIds: string[] = [];
		let roomId: string;

		test.beforeEach(async () => {
			({ roomId } = await createRoom());
			createdRoomIds.push(roomId);
		});

		test.afterAll(async () => {
			await deleteRooms(createdRoomIds);
			await deleteRtmpSinks();
		});

		test.describe('LEAVE_ROOM Command', () => {
			test('should disconnect speaker from the room', async ({ page }) => {
				await openMeeting(page, roomId, { integration, role: 'speaker' });
				await expectEvent(page, EmbeddedEventName.JOINED);

				await leaveRoomCommand(page);

				const left = await expectEvent(page, EmbeddedEventName.LEFT);
				await expect(left).toContainText(LeftEventReason.VOLUNTARY_LEAVE);
			});

			test('should not end the meeting when moderator leaves via leaveRoom', async ({ page, browser }) => {
				await openMeeting(page, roomId, { integration, role: 'moderator' });
				await expectEvent(page, EmbeddedEventName.JOINED);

				const speakerContext = await browser.newContext();
				const speakerPage = await speakerContext.newPage();
				await openMeeting(speakerPage, roomId, { role: 'speaker' });
				await expectEvent(speakerPage, EmbeddedEventName.JOINED);

				await expect(meetLocator(page, integration, '.OV_stream.remote')).toBeVisible({ timeout: 10_000 });

				await leaveRoomCommand(page);
				await expectEvent(page, EmbeddedEventName.LEFT);

				// Speaker should still be in the meeting. Assert the live stage: `ov-meeting-view` is the
				// host component and stays mounted through the disconnected phase too.
				await expect(wcLocator(speakerPage, '#layout-container')).toBeVisible();
				await expect(eventLocator(speakerPage, EmbeddedEventName.LEFT)).toHaveCount(0);

				await leaveMeeting(speakerPage);
				await speakerContext.close();
			});
		});

		test.describe('END_MEETING Command', () => {
			test('should end the meeting and emit left event with meeting_ended_by_self reason', async ({ page }) => {
				await openMeeting(page, roomId, { integration, role: 'moderator' });
				await expectEvent(page, EmbeddedEventName.JOINED);

				await endMeetingCommand(page);

				const left = await expectEvent(page, EmbeddedEventName.LEFT);
				expect(await eventPayloadField(left, 'reason')).toBe(LeftEventReason.MEETING_ENDED_BY_SELF);
			});

			test('should disconnect all participants when moderator ends the meeting', async ({ page, browser }) => {
				await openMeeting(page, roomId, { integration, role: 'moderator' });
				await expectEvent(page, EmbeddedEventName.JOINED);

				const speakerContext = await browser.newContext();
				const speakerPage = await speakerContext.newPage();
				await openMeeting(speakerPage, roomId, { role: 'speaker' });
				await expectEvent(speakerPage, EmbeddedEventName.JOINED);

				await expect(meetLocator(page, integration, '.OV_stream.remote')).toBeVisible({ timeout: 10_000 });
				await expect(meetLocator(page, integration, '.OV_stream.local')).toBeVisible();
				await expect(wcLocator(speakerPage, '.OV_stream.local')).toBeVisible();
				await expect(wcLocator(speakerPage, '.OV_stream.remote')).toBeVisible();

				await endMeetingCommand(page);

				const moderatorLeft = await expectEvent(page, EmbeddedEventName.LEFT);
				expect(await eventPayloadField(moderatorLeft, 'reason')).toBe(LeftEventReason.MEETING_ENDED_BY_SELF);

				const speakerLeft = await expectEvent(speakerPage, EmbeddedEventName.LEFT);
				expect(await eventPayloadField(speakerLeft, 'reason')).toBe(LeftEventReason.MEETING_ENDED);

				await speakerContext.close();
			});
		});

		test.describe('KICK_PARTICIPANT Command', () => {
			test('should kick a speaker from the room, tell the kicked participant and keep the moderator in', async ({
				page,
				browser
			}) => {
				await openMeeting(page, roomId, { integration, role: 'moderator' });
				await expectEvent(page, EmbeddedEventName.JOINED);

				const speakerContext = await browser.newContext();
				const speakerPage = await speakerContext.newPage();
				await openMeeting(speakerPage, roomId, { role: 'speaker', name: 'Speaker' });

				const speakerIdentity = await joinedParticipantIdentity(speakerPage);

				await expect(meetLocator(page, integration, '.OV_stream.remote')).toBeVisible({ timeout: 10_000 });

				await kickParticipantCommand(page, speakerIdentity);

				const speakerLeft = await expectEvent(speakerPage, EmbeddedEventName.LEFT);

				await test.step('should kick a speaker from the room', async () => {
					await expect(speakerLeft).toContainText(LeftEventReason.PARTICIPANT_KICKED);

					const left = await expectEvent(page, EmbeddedEventName.PARTICIPANT_LEFT);
					await expect(left).toContainText(`"participantIdentity":"${speakerIdentity}"`);
					await expect(left).toContainText(`"leaveReason":"${LeftEventReason.PARTICIPANT_KICKED}"`);
				});

				await test.step('should not disconnect the moderator who kicks a participant', async () => {
					await expect(meetLocator(page, integration, '#layout-container')).toBeVisible();
					await expect(eventLocator(page, EmbeddedEventName.LEFT)).toHaveCount(0);
				});

				await test.step('should emit left event with participant_kicked reason on the kicked participant', async () => {
					await expect(speakerLeft).toContainText('"reason"');
					await expect(speakerLeft).toContainText(LeftEventReason.PARTICIPANT_KICKED);
					await expect(speakerLeft).toContainText('"roomId"');
					await expect(speakerLeft).toContainText(roomId);
				});

				await leaveMeeting(page, { integration, role: 'moderator' });
				await speakerContext.close();
			});
		});

		// The mute commands are the only ones whose effect lands on ANOTHER participant's browser, so
		// every assertion here reads the target page's real device state — the toolbar buttons bind
		// straight off the track state, which a client-side-only "please mute" could not move.
		test.describe('PARTICIPANT_MUTE Command', () => {
			test('should turn off a speaker microphone, camera and screen share, and let them turn the microphone back on', async ({
				page,
				browser
			}) => {
				await openMeeting(page, roomId, { integration, role: 'moderator' });
				await expectEvent(page, EmbeddedEventName.JOINED);

				const speakerContext = await browser.newContext();
				const speakerPage = await speakerContext.newPage();
				await openMeeting(speakerPage, roomId, { role: 'speaker', name: 'Speaker' });
				const speakerIdentity = await joinedParticipantIdentity(speakerPage);

				await expect(meetLocator(page, integration, '.OV_stream.remote')).toBeVisible({ timeout: 10_000 });

				await test.step('should turn off a speaker microphone and camera in one command', async () => {
					await participantMuteCommand(page, speakerIdentity, ['audio', 'video']);
					await expectToolbarMicEnabled(speakerPage, 'webcomponent', false, { timeout: 15_000 });
					await expectToolbarCameraEnabled(speakerPage, 'webcomponent', false, { timeout: 15_000 });
				});

				// A mute, not a lock: the speaker keeps their publish permission, so the toolbar must let
				// them back on, and a second mute must land on a device that was re-enabled.
				await test.step('should let the muted speaker turn the microphone back on', async () => {
					await wcLocator(speakerPage, '#mic-btn').click();
					await expectToolbarMicEnabled(speakerPage, 'webcomponent', true, { timeout: 10_000 });

					await participantMuteCommand(page, speakerIdentity, 'audio');
					await expectToolbarMicEnabled(speakerPage, 'webcomponent', false, { timeout: 15_000 });
				});

				// A LiveKit mute leaves the publication in place and the UI reads sharing off publication
				// presence, so this is the one device whose mute is only honest if the client unpublishes.
				await test.step('should stop a speaker screen share', async () => {
					await mediaToggleScreenShareCommand(speakerPage, true);
					const speakerScreenShare = wcLocator(speakerPage, '.OV_stream.screen-source.local');
					await expect(speakerScreenShare).toBeVisible({ timeout: 15_000 });

					await participantMuteCommand(page, speakerIdentity, 'screenShare');

					await expect(speakerScreenShare).toHaveCount(0, { timeout: 15_000 });
					const screenShareStatus = await expectEvent(
						speakerPage,
						EmbeddedEventName.MEDIA_SCREEN_SHARE_STATUS_CHANGED,
						{ count: 2 }
					);
					await expect(screenShareStatus.nth(1)).toContainText('"active":false');
					await expect(screenShareStatus.nth(1)).toContainText(MeetEventOrigin.MODERATOR);
				});

				await speakerContext.close();
			});

			// The permission is editable per role, so a speaker can be handed a command without being
			// handed the permission. A later moderator mute is the barrier: it reaches the target after
			// anything the speaker's earlier attempts could have caused.
			test('should not mute a speaker, nor change their role, when the caller lacks the participantMute and participantPromote permissions', async ({
				page,
				browser
			}) => {
				await openMeeting(page, roomId, { integration, role: 'speaker', name: 'Actor' });
				await expectEvent(page, EmbeddedEventName.JOINED);

				const targetContext = await browser.newContext();
				const targetPage = await targetContext.newPage();
				await openMeeting(targetPage, roomId, { role: 'speaker', name: 'Target' });
				const targetIdentity = await joinedParticipantIdentity(targetPage);

				const moderatorContext = await browser.newContext();
				const moderatorPage = await moderatorContext.newPage();
				await openMeeting(moderatorPage, roomId, { role: 'moderator' });
				await expectEvent(moderatorPage, EmbeddedEventName.JOINED);

				await participantMuteCommand(page, targetIdentity, 'audio');
				await participantUpdateRoleCommand(page, targetIdentity, MeetParticipantModerationAction.UPGRADE);

				await participantMuteCommand(moderatorPage, targetIdentity, 'video');
				await expectToolbarCameraEnabled(targetPage, 'webcomponent', false, { timeout: 15_000 });

				await test.step('should not mute a speaker who lacks the participantMute permission', async () => {
					await expectToolbarMicEnabled(targetPage, 'webcomponent', true);
					await expect(eventLocator(targetPage, EmbeddedEventName.MEDIA_AUDIO_STATUS_CHANGED)).toHaveCount(0);
				});

				await test.step('should not change the role when the caller lacks the participantPromote permission', async () => {
					await expect(eventLocator(targetPage, EmbeddedEventName.PARTICIPANT_ROLE_CHANGED)).toHaveCount(0);
				});

				await moderatorContext.close();
				await targetContext.close();
			});
		});

		test.describe('PARTICIPANT_UPDATE_ROLE Command', () => {
			test('should promote a speaker to moderator and demote them back', async ({ page, browser }) => {
				await openMeeting(page, roomId, { integration, role: 'moderator' });
				await expectEvent(page, EmbeddedEventName.JOINED);

				const speakerContext = await browser.newContext();
				const speakerPage = await speakerContext.newPage();
				await openMeeting(speakerPage, roomId, { role: 'speaker', name: 'Speaker' });
				const speakerIdentity = await joinedParticipantIdentity(speakerPage);

				await participantUpdateRoleCommand(page, speakerIdentity, MeetParticipantModerationAction.UPGRADE);
				const roleChanged = eventLocator(speakerPage, EmbeddedEventName.PARTICIPANT_ROLE_CHANGED);
				await expect(roleChanged).toHaveCount(1, { timeout: 10_000 });
				await expect(roleChanged.first()).toContainText(`"role":"${MeetRoomMemberRole.MODERATOR}"`);

				await participantUpdateRoleCommand(page, speakerIdentity, MeetParticipantModerationAction.DOWNGRADE);
				await expect(roleChanged).toHaveCount(2, { timeout: 10_000 });
				await expect(roleChanged.nth(1)).toContainText(`"role":"${MeetRoomMemberRole.SPEAKER}"`);

				await speakerContext.close();
			});

			// The event promises the new role is in effect: a command only a moderator may send is
			// accepted as soon as the promoted participant is told.
			test('should let the promoted participant end the meeting right after being told', async ({
				page,
				browser
			}) => {
				await openMeeting(page, roomId, { integration, role: 'moderator' });
				await expectEvent(page, EmbeddedEventName.JOINED);

				const speakerContext = await browser.newContext();
				const speakerPage = await speakerContext.newPage();
				await openMeeting(speakerPage, roomId, { role: 'speaker', name: 'Speaker' });
				const speakerIdentity = await joinedParticipantIdentity(speakerPage);

				await participantUpdateRoleCommand(page, speakerIdentity, MeetParticipantModerationAction.UPGRADE);
				await expectEvent(speakerPage, EmbeddedEventName.PARTICIPANT_ROLE_CHANGED);

				await endMeetingCommand(speakerPage);

				const moderatorLeft = await expectEvent(page, EmbeddedEventName.LEFT);
				expect(await eventPayloadField(moderatorLeft, 'reason')).toBe(LeftEventReason.MEETING_ENDED);

				await speakerContext.close();
			});
		});

		// Muting everyone is one signal addressed to the participants it names, so the interesting
		// assertions are the exclusions: the other moderators and the caller must be left alone.
		test.describe('PARTICIPANT_MUTE_ALL Command', () => {
			test('should mute the speakers and leave the moderators and the caller untouched', async ({
				page,
				browser
			}) => {
				await openMeeting(page, roomId, { integration, role: 'moderator' });
				await expectEvent(page, EmbeddedEventName.JOINED);

				const speakerContext = await browser.newContext();
				const speakerPage = await speakerContext.newPage();
				await openMeeting(speakerPage, roomId, { role: 'speaker', name: 'Speaker' });
				await expectEvent(speakerPage, EmbeddedEventName.JOINED);

				const moderatorContext = await browser.newContext();
				const moderatorPage = await moderatorContext.newPage();
				await openMeeting(moderatorPage, roomId, { role: 'moderator' });
				await expectEvent(moderatorPage, EmbeddedEventName.JOINED);

				await participantMuteAllCommand(page, 'audio');

				// The speaker's mute is the round trip: the same signal would already have reached the
				// moderators, so their microphones being on is an exclusion and not a race.
				await expectToolbarMicEnabled(speakerPage, 'webcomponent', false, { timeout: 15_000 });
				await expectToolbarMicEnabled(moderatorPage, 'webcomponent', true);
				await expectToolbarMicEnabled(page, integration, true);

				await moderatorContext.close();
				await speakerContext.close();
			});
		});

		test.describe('RECORDING_START / RECORDING_STOP Commands', () => {
			test('should start and stop a recording, reporting its start and its end to the host and in its webhooks', async ({
				page
			}) => {
				await openMeeting(page, roomId, { integration, role: 'moderator' });
				await expectEvent(page, EmbeddedEventName.JOINED);

				let recordingId = '';

				await test.step('should start a recording, reporting its start to the host', async () => {
					await recordingStartCommand(page);

					const started = await expectEvent(page, EmbeddedEventName.RECORDING_STARTED, { timeout: 20_000 });
					recordingId = await eventPayloadField(started, 'recordingId');
					expect((await getRecording(recordingId)).roomId).toBe(roomId);
					await expect(
						recordingEventLocator(page, EmbeddedEventName.RECORDING_UPDATED, MeetRecordingStatus.ACTIVE)
					).toHaveCount(1, { timeout: 20_000 });
				});

				await test.step('should receive recordingStarted and recordingUpdated webhooks', async () => {
					const recordingStartedWebhook = await getWebhookFromStorage(
						page,
						roomId,
						MeetWebhookEventType.RECORDING_STARTED
					);
					expect(recordingStartedWebhook.event).toBe(MeetWebhookEventType.RECORDING_STARTED);
					expect(recordingStartedWebhook.data).toBeDefined();

					const startedRecording = recordingStartedWebhook.data as MeetRecordingInfo;
					expect(startedRecording.recordingId).toBe(recordingId);

					// startDate is compared apart: a recording still starting has not recorded anything yet,
					// so it carries no startDate while the one read back may already be active
					const { startDate: _startDate, ...actualRecording } = await getRecording(recordingId);
					expect(startedRecording).toMatchObject({
						...actualRecording,
						status: expect.stringMatching(/active|starting/)
					});

					if (startedRecording.status === MeetRecordingStatus.ACTIVE) {
						expect(startedRecording.startDate).toEqual(expect.any(Number));
					} else {
						expect(startedRecording.startDate).toBeUndefined();
					}

					const recordingUpdatedWebhook = await getWebhookFromStorage(
						page,
						roomId,
						MeetWebhookEventType.RECORDING_UPDATED
					);
					expect(recordingUpdatedWebhook.event).toBe(MeetWebhookEventType.RECORDING_UPDATED);
					expect(recordingUpdatedWebhook.data).toBeDefined();
					expect((recordingUpdatedWebhook.data as MeetRecordingInfo).recordingId).toBe(recordingId);
					expect(recordingUpdatedWebhook.data).toMatchObject((await getRecording(recordingId)) as any);
				});

				await test.step('should stop a recording, reporting its end to the host', async () => {
					await recordingStopCommand(page);

					const complete = recordingEventLocator(
						page,
						EmbeddedEventName.RECORDING_ENDED,
						MeetRecordingStatus.COMPLETE
					);
					await expect(complete).toHaveCount(1, { timeout: 20_000 });
					await expect(complete).toContainText(recordingId);
				});

				await test.step('should receive recordingEnded webhook', async () => {
					await expectWebhook(page, MeetWebhookEventType.RECORDING_ENDED);

					const recordingEndedWebhook = await getWebhookFromStorage(
						page,
						roomId,
						MeetWebhookEventType.RECORDING_ENDED
					);
					expect(recordingEndedWebhook.event).toBe(MeetWebhookEventType.RECORDING_ENDED);
					expect(recordingEndedWebhook.data).toBeDefined();
					expect((recordingEndedWebhook.data as MeetRecordingInfo).recordingId).toBe(recordingId);
					expect(recordingEndedWebhook.data).toMatchObject((await getRecording(recordingId)) as any);
				});
			});

			// The server reports a new recording some time after accepting it: a stop sent before that
			// must still end the recording the start created, which LiveKit aborts when it has captured
			// nothing yet.
			test('should stop a recording asked to stop right after starting', async ({ page }) => {
				await openMeeting(page, roomId, { integration, role: 'moderator' });
				await expectEvent(page, EmbeddedEventName.JOINED);

				await recordingStartCommand(page);
				await recordingStopCommand(page);

				const ended = eventLocator(page, EmbeddedEventName.RECORDING_ENDED).filter({
					hasText: /"status":"(complete|aborted)"/
				});
				await expect(ended).toHaveCount(1, { timeout: 30_000 });
				await expectWebhook(page, MeetWebhookEventType.RECORDING_ENDED);
			});
		});

		// The media commands are the first ones meant to work BEFORE the room is
		// connected too (the prejoin screen has real local tracks), and the first with an
		// optional boolean: omitted = toggle, provided = set. Both halves of that contract
		// are asserted here against the participant's real device state.
		test.describe('PARTICIPANT_RAISE_HAND / PARTICIPANT_LOWER_HAND / PARTICIPANT_LOWER_ALL_HANDS Commands', () => {
			test('should let a moderator lower another participant hand, attributed to the moderator', async ({
				page,
				browser
			}) => {
				await openMeeting(page, roomId, { integration, role: 'moderator' });
				await expectEvent(page, EmbeddedEventName.JOINED);

				const speakerContext = await browser.newContext();
				const speakerPage = await speakerContext.newPage();
				await openMeeting(speakerPage, roomId, { role: 'speaker', name: 'Speaker' });
				const speakerIdentity = await joinedParticipantIdentity(speakerPage);

				await participantRaiseHandCommand(speakerPage);
				await expect(participantHandChangedLocator(page, speakerIdentity, true)).toHaveCount(1, {
					timeout: 15_000
				});

				await participantLowerHandCommand(page, speakerIdentity);

				const lowered = participantHandChangedLocator(speakerPage, speakerIdentity, false);
				await expect(lowered).toHaveCount(1, { timeout: 15_000 });
				await expect(lowered).toContainText(MeetEventOrigin.MODERATOR);
				await expect(participantHandChangedLocator(page, speakerIdentity, false)).toContainText(
					MeetEventOrigin.MODERATOR
				);

				await speakerContext.close();
			});

			test('should not lower another participant hand for a speaker who lacks participantLowerHand', async ({
				page,
				browser
			}) => {
				await openMeeting(page, roomId, { integration, role: 'speaker', name: 'Actor' });
				const actorIdentity = await joinedParticipantIdentity(page);

				const targetContext = await browser.newContext();
				const targetPage = await targetContext.newPage();
				await openMeeting(targetPage, roomId, { role: 'speaker', name: 'Target' });
				const targetIdentity = await joinedParticipantIdentity(targetPage);

				await participantRaiseHandCommand(targetPage);
				await expect(participantHandChangedLocator(page, targetIdentity, true)).toHaveCount(1, {
					timeout: 15_000
				});

				await participantLowerHandCommand(page, targetIdentity);
				// The actor's own hand is the round trip the rejected command never made.
				await participantRaiseHandCommand(page);
				await expect(participantHandChangedLocator(page, actorIdentity, true)).toHaveCount(1, {
					timeout: 15_000
				});

				await expect(participantHandChangedLocator(targetPage, targetIdentity, false)).toHaveCount(0);

				await targetContext.close();
			});

			test('should lower every raised hand at once', async ({ page, browser }) => {
				await openMeeting(page, roomId, { integration, role: 'moderator' });
				await expectEvent(page, EmbeddedEventName.JOINED);

				const contexts = [];
				const identities: string[] = [];

				for (const name of ['First', 'Second']) {
					const context = await browser.newContext();
					const speakerPage = await context.newPage();
					await openMeeting(speakerPage, roomId, { role: 'speaker', name });
					identities.push(await joinedParticipantIdentity(speakerPage));
					await participantRaiseHandCommand(speakerPage);
					contexts.push(context);
				}

				for (const identity of identities) {
					await expect(participantHandChangedLocator(page, identity, true)).toHaveCount(1, {
						timeout: 15_000
					});
				}

				await participantLowerAllHandsCommand(page);

				for (const identity of identities) {
					const lowered = participantHandChangedLocator(page, identity, false);
					await expect(lowered).toHaveCount(1, { timeout: 15_000 });
					await expect(lowered).toContainText(MeetEventOrigin.MODERATOR);
				}

				for (const context of contexts) {
					await context.close();
				}
			});
		});

		test.describe('PARTICIPANT_SEND_REACTION Command', () => {
			test('should raise and lower the own hand and send a reaction, telling everyone who did it', async ({
				page,
				browser
			}) => {
				await openMeeting(page, roomId, { integration, role: 'speaker', name: 'Raiser' });
				const raiserIdentity = await joinedParticipantIdentity(page);

				const observerContext = await browser.newContext();
				const observerPage = await observerContext.newPage();
				await openMeeting(observerPage, roomId, { role: 'speaker', name: 'Observer' });
				await expectEvent(observerPage, EmbeddedEventName.JOINED);

				await test.step('should raise and lower the own hand, telling everyone', async () => {
					await participantRaiseHandCommand(page);

					const raised = participantHandChangedLocator(page, raiserIdentity, true);
					await expect(raised).toHaveCount(1, { timeout: 15_000 });
					await expect(raised).toContainText('"handRaiseDate":');
					await expect(raised).toContainText(MeetEventOrigin.PARTICIPANT);
					await expect(participantHandChangedLocator(observerPage, raiserIdentity, true)).toHaveCount(1, {
						timeout: 15_000
					});
					await expect(meetLocator(page, integration, '#raise-hand-button')).toHaveClass(/active/);

					await participantLowerHandCommand(page);

					const lowered = participantHandChangedLocator(page, raiserIdentity, false);
					await expect(lowered).toHaveCount(1, { timeout: 15_000 });
					await expect(lowered).toContainText(MeetEventOrigin.PARTICIPANT);
					await expect(lowered).not.toContainText('handRaiseDate');
					await expect(meetLocator(page, integration, '#raise-hand-button')).not.toHaveClass(/active/);
				});

				await test.step('should send a reaction, telling everyone who sent it', async () => {
					await participantSendReactionCommand(page, MeetReaction.CLAPPING_HANDS);

					const sent = participantReactionSentLocator(page, raiserIdentity, MeetReaction.CLAPPING_HANDS);
					await expect(sent).toHaveCount(1, { timeout: 15_000 });
					await expect(sent).toContainText('"participantName":"Raiser"');
					await expect(
						participantReactionSentLocator(observerPage, raiserIdentity, MeetReaction.CLAPPING_HANDS)
					).toHaveCount(1, {
						timeout: 15_000
					});
					await expect(meetLocator(page, integration, '#reactions-button')).toHaveClass(/active/);
				});

				await observerContext.close();
			});
		});

		test.describe('CHAT_SEND_MESSAGE Command with files', () => {
			const joinParticipant = async (
				browser: Browser,
				room: string,
				options: Parameters<typeof openMeeting>[2]
			): Promise<{ page: Page; context: BrowserContext }> => {
				const context = await browser.newContext();
				const participantPage = await context.newPage();
				await openMeeting(participantPage, room, options);
				await expectEvent(participantPage, EmbeddedEventName.MEETING_JOINED);
				return { page: participantPage, context };
			};

			const fileNamesIn = (page: Page, text: string) =>
				chatPanelRow(page, 'webcomponent', text).locator('ov-chat-file-card .file-name');

			test('should send the text and the file in one message, and tell the host with its files', async ({
				page,
				browser
			}) => {
				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				const reader = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Reader' });
				await openChatPanel(reader.page, 'webcomponent');

				await chatSendMessageCommand(page, 'the plan', '', '', [pdfFile('plan.pdf')]);

				await expect(chatPanelRow(reader.page, 'webcomponent', 'the plan')).toBeVisible({ timeout: 15_000 });
				await expect(fileNamesIn(reader.page, 'the plan')).toHaveText(['plan.pdf']);
				const received = chatMessageReceivedLocator(page, 'the plan');
				await expect(received).toHaveCount(1, { timeout: 15_000 });
				expect(JSON.parse((await received.textContent()) ?? '{}').files).toEqual([
					expect.objectContaining({ name: 'plan.pdf', fileId: expect.any(String) })
				]);

				await reader.context.close();
			});

			test('should send only files as one message without text, in the order given', async ({
				page,
				browser
			}) => {
				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				const reader = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Reader' });
				await openChatPanel(reader.page, 'webcomponent');

				await chatSendMessageCommand(page, '', '', '', [pdfFile('slides.pdf'), pdfFile('notes.pdf')]);

				const names = meetLocator(reader.page, 'webcomponent', 'ov-chat-file-card .file-name');
				await expect(names).toHaveText(['slides.pdf', 'notes.pdf'], { timeout: 15_000 });
				await expect(
					meetLocator(reader.page, 'webcomponent', 'ov-chat-message-actions').filter({
						has: reader.page.locator('ov-chat-file-card')
					})
				).toHaveCount(1);
				const received = eventLocator(page, EmbeddedEventName.CHAT_MESSAGE_RECEIVED).filter({
					hasText: '"slides.pdf"'
				});
				await expect(received).toHaveCount(1, { timeout: 15_000 });
				const message = JSON.parse((await received.textContent()) ?? '{}');
				expect(message.text).toBe('');
				expect(message.files.map(({ name }: { name: string }) => name)).toEqual(['slides.pdf', 'notes.pdf']);

				await reader.context.close();
			});

			test('should send the files to the moderators chat, which the speakers do not receive', async ({
				page,
				browser
			}) => {
				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				const moderator = await joinParticipant(browser, roomId, { role: 'moderator', name: 'Moderator' });
				const speaker = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Speaker' });
				await openChatPanel(moderator.page, 'webcomponent', 'moderators');

				await chatSendMessageCommand(page, '', '', 'moderators', [pdfFile('plan.pdf')]);

				await expect(meetLocator(moderator.page, 'webcomponent', 'ov-chat-file-card .file-name')).toHaveText(
					['plan.pdf'],
					{ timeout: 15_000 }
				);
				await expect(
					eventLocator(speaker.page, EmbeddedEventName.CHAT_MESSAGE_RECEIVED).filter({ hasText: 'plan.pdf' })
				).toHaveCount(0);

				await moderator.context.close();
				await speaker.context.close();
			});

			test('should leave the text and the files of the chat input as they were', async ({ page, browser }) => {
				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				const reader = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Reader' });
				await openChatPanel(reader.page, 'webcomponent');
				await openChatPanel(page, integration);
				await meetLocator(page, integration, '#chat-input').fill('see you');
				await meetLocator(page, integration, '#attach-input').setInputFiles(pdfFile('notes.pdf'));
				const draft = meetLocator(page, integration, 'ov-chat-attachments .attachment');
				await expect(draft).toHaveAttribute('data-status', 'uploaded', { timeout: 15_000 });

				await chatSendMessageCommand(page, '', '', '', [pdfFile('plan.pdf')]);

				await expect(meetLocator(reader.page, 'webcomponent', 'ov-chat-file-card .file-name')).toHaveText(
					['plan.pdf'],
					{ timeout: 15_000 }
				);
				await expect(meetLocator(page, integration, '#chat-input')).toHaveValue('see you');
				await expect(draft).toHaveCount(1);
				await expect(draft).toContainText('notes.pdf');

				await reader.context.close();
			});
		});

		test.describe('CHAT_SEND_MESSAGE Command', () => {
			const joinParticipant = async (
				browser: Browser,
				room: string,
				options: Parameters<typeof openMeeting>[2]
			): Promise<{ page: Page; context: BrowserContext }> => {
				const context = await browser.newContext();
				const participantPage = await context.newPage();
				await openMeeting(participantPage, room, options);
				await expectEvent(participantPage, EmbeddedEventName.MEETING_JOINED);
				return { page: participantPage, context };
			};

			/** Sends `control` from a participant who may and waits until `reader`'s host has it, so what was sent before it has arrived by now. */
			const expectControlMessage = async (sender: Page, reader: Page, control = 'control message') => {
				await chatSendMessageCommand(sender, control);
				await expect(chatMessageReceivedLocator(reader, control)).toHaveCount(1, { timeout: 15_000 });
			};

			test('should send the text to everyone holding chatRead as the local participant, and tell the host', async ({
				page,
				browser
			}) => {
				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				const hostIdentity = await joinedParticipantIdentity(page);
				const reader = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Reader' });
				await openChatPanel(reader.page, 'webcomponent');

				await chatSendMessageCommand(page, '  hello  ');

				const line = meetLocator(reader.page, 'webcomponent', '.message').filter({ hasText: 'hello' });
				await expect(line).toHaveCount(1, { timeout: 15_000 });
				await expect(line.locator('.participant-name-container')).toContainText('Host');
				await expect(line.locator('.chat-message')).toHaveText('hello');
				const received = chatMessageReceivedLocator(page, 'hello');
				await expect(received).toHaveCount(1, { timeout: 15_000 });
				expect(JSON.parse((await received.textContent()) ?? '{}').sender.participantIdentity).toBe(
					hostIdentity
				);

				await reader.context.close();
			});

			test('should save the first message of the host when meetingLeave follows at once', async ({
				page,
				browser
			}) => {
				let roomMemberToken: string | undefined;
				const readerContext = await browser.newContext();
				const readerPage = await readerContext.newPage();
				readerPage.on('request', (request) => {
					roomMemberToken =
						request.headers()['x-room-member-token']?.replace(/^Bearer\s+/i, '') ?? roomMemberToken;
				});
				await openMeeting(readerPage, roomId, { role: 'speaker', name: 'Reader' });
				await expectEvent(readerPage, EmbeddedEventName.MEETING_JOINED);
				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);

				await chatSendMessageCommand(page, 'bye');
				await leaveRoomCommand(page);

				await expectEvent(page, EmbeddedEventName.MEETING_LEFT);
				await expect
					.poll(
						async () =>
							(await getChatHistory(roomId, roomMemberToken!).catch(() => [])).map(({ text }) => text),
						{ timeout: 15_000 }
					)
					.toEqual(['bye']);

				await readerContext.close();
			});

			test('should send the text as a reply to the message of the chat, quoting it for the others, and tell the host', async ({
				page,
				browser
			}) => {
				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const writer = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Writer' });
				const writerIdentity = await joinedParticipantIdentity(writer.page);
				await sendChatFromPanel(writer.page, 'webcomponent', 'ready?');
				const messageId = await chatMessageId(page, 'ready?');
				await openChatPanel(page, integration);
				await expect(meetLocator(page, integration, '#chat-input')).toBeFocused();

				await chatSendMessageCommand(page, 'yes, at ten', messageId);

				const quote = chatReplyQuote(writer.page, 'webcomponent', 'yes, at ten');
				await expect(quote).toContainText('Writer', { timeout: 15_000 });
				await expect(quote).toContainText('ready?');
				const received = chatMessageReceivedLocator(page, 'yes, at ten');
				await expect(received).toHaveCount(1, { timeout: 15_000 });
				expect(JSON.parse((await received.textContent()) ?? '{}').replyTo).toEqual({
					messageId,
					participantIdentity: writerIdentity
				});

				await writer.context.close();
			});

			test('should write the identity the host names as the participant name, notifying them and highlighting it for everyone', async ({
				page,
				browser
			}) => {
				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const sara = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Sara Díaz' });
				const saraIdentity = await joinedParticipantIdentity(sara.page);

				await chatSendMessageCommand(page, `@${saraIdentity} please check`);

				const notice = meetLocator(sara.page, 'webcomponent', '.ov-notification[data-kind="chat-mention"]');
				await expect(notice).toBeVisible({ timeout: 15_000 });
				await expect(notice.locator('.notification-title')).toHaveText('Host mentioned you');
				const received = chatMessageReceivedLocator(page, '@Sara Díaz please check');
				await expect(received).toHaveCount(1, { timeout: 15_000 });
				expect(JSON.parse((await received.textContent()) ?? '{}').mentions).toEqual([
					{ type: 'participant', participantIdentity: saraIdentity, participantName: 'Sara Díaz' }
				]);

				await openChatPanel(sara.page, 'webcomponent');
				const line = chatPanelRow(sara.page, 'webcomponent', '@Sara Díaz please check');
				await expect(line.locator('.chat-message.mentioned')).toHaveCount(1);
				await expect(line.locator('.mention')).toHaveText('@Sara Díaz');

				await openChatPanel(page, integration);
				await expect(chatPanelRow(page, integration, '@Sara Díaz please check').locator('.mention')).toHaveText(
					'@Sara Díaz'
				);

				await sara.context.close();
			});

			test('should mention the whole meeting with @all, as written', async ({ page, browser }) => {
				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const reader = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Reader' });

				await chatSendMessageCommand(page, '@all we start in 5 minutes');

				const received = chatMessageReceivedLocator(page, '@all we start in 5 minutes');
				await expect(received).toHaveCount(1, { timeout: 15_000 });
				expect(JSON.parse((await received.textContent()) ?? '{}').mentions).toEqual([{ type: 'all' }]);
				await openChatPanel(reader.page, 'webcomponent');
				await expect(
					chatPanelRow(reader.page, 'webcomponent', '@all we start in 5 minutes').locator('.mention')
				).toHaveText('@all', { timeout: 15_000 });

				await reader.context.close();
			});

			test('should send a text with an @ that names nobody as written, mentioning nobody', async ({
				page,
				browser
			}) => {
				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const reader = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Reader' });

				await chatSendMessageCommand(page, 'hi @ there, @Ana');

				const received = chatMessageReceivedLocator(page, 'hi @ there, @Ana');
				await expect(received).toHaveCount(1, { timeout: 15_000 });
				expect(JSON.parse((await received.textContent()) ?? '{}')).not.toHaveProperty('mentions');
				await openChatPanel(reader.page, 'webcomponent');
				const line = chatPanelRow(reader.page, 'webcomponent', 'hi @ there, @Ana');
				await expect(line).toBeVisible({ timeout: 15_000 });
				await expect(line.locator('.mention')).toHaveCount(0);

				await reader.context.close();
			});

			test('should leave the identity of a participant who left as written, mentioning nobody', async ({
				page,
				browser
			}) => {
				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const dave = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Dave' });
				const daveIdentity = await joinedParticipantIdentity(dave.page);
				await leaveMeeting(dave.page);
				await dave.context.close();
				await expect(eventLocator(page, EmbeddedEventName.PARTICIPANT_LEFT)).toHaveCount(1, {
					timeout: 15_000
				});

				await chatSendMessageCommand(page, `@${daveIdentity} are you there?`);

				const received = chatMessageReceivedLocator(page, `@${daveIdentity} are you there?`);
				await expect(received).toHaveCount(1, { timeout: 15_000 });
				expect(JSON.parse((await received.textContent()) ?? '{}')).not.toHaveProperty('mentions');
			});

			test('should leave the own identity of the host as written, mentioning nobody', async ({ page }) => {
				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				const hostIdentity = await joinedParticipantIdentity(page);

				await chatSendMessageCommand(page, `@${hostIdentity} hi`);

				const received = chatMessageReceivedLocator(page, `@${hostIdentity} hi`);
				await expect(received).toHaveCount(1, { timeout: 15_000 });
				expect(JSON.parse((await received.textContent()) ?? '{}')).not.toHaveProperty('mentions');
			});

			test('should reject a text of 500 characters that is longer once its identity is written as a name, with a console warning, sending nothing', async ({
				page,
				browser
			}) => {
				const warnings: string[] = [];
				page.on('console', (message) => {
					if (message.type() === 'warning') warnings.push(message.text());
				});
				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const longName = await joinParticipant(browser, roomId, { role: 'speaker', name: '李'.repeat(50) });
				const identity = await joinedParticipantIdentity(longName.page);
				const text = `@${identity} `.padEnd(500, 'a');

				await chatSendMessageCommand(page, text);
				await expect.poll(() => warnings.some((warning) => warning.includes('chatSendMessage'))).toBe(true);
				await expectControlMessage(longName.page, page);

				await expect(chatMessageReceivedLocator(page, 'aaaa')).toHaveCount(0);
				await expect(chatMessageReceivedLocator(longName.page, 'aaaa')).toHaveCount(0);

				await longName.context.close();
			});

			test('should not add the message of the host to its unread count while the chat panel is closed', async ({
				page,
				browser
			}) => {
				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const reader = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Reader' });
				await sendChatFromPanel(reader.page, 'webcomponent', 'first');
				await sendChatFromPanel(reader.page, 'webcomponent', 'second');
				const unread = meetLocator(page, integration, '#chat-panel-btn .mat-badge-content:visible');
				await expect(unread).toHaveText('2', { timeout: 15_000 });

				await chatSendMessageCommand(page, 'hello');

				await expect(chatMessageReceivedLocator(page, 'hello')).toHaveCount(1, { timeout: 15_000 });
				await expect(unread).toHaveText('2');

				await reader.context.close();
			});

			test('should reject a reply to a message the chat does not show, with a console warning, sending nothing', async ({
				page,
				browser
			}) => {
				const warnings: string[] = [];
				page.on('console', (message) => {
					if (message.type() === 'warning') warnings.push(message.text());
				});
				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const reader = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Reader' });

				await chatSendMessageCommand(page, 'lost reply', 'not-a-message');
				await expect.poll(() => warnings.some((warning) => warning.includes('chatSendMessage'))).toBe(true);
				await expectControlMessage(reader.page, page);

				await expect(chatMessageReceivedLocator(page, 'lost reply')).toHaveCount(0);
				await expect(chatMessageReceivedLocator(reader.page, 'lost reply')).toHaveCount(0);

				await reader.context.close();
			});

			test('should reject a reply to a system message, with a console warning, sending nothing', async ({
				page,
				browser
			}) => {
				const warnings: string[] = [];
				page.on('console', (message) => {
					if (message.type() === 'warning') warnings.push(message.text());
				});
				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const reader = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Reader' });
				await sendChatSystemMessage(roomId, 'The session ends in 5 minutes');
				const noticeId = await chatMessageId(page, 'The session ends in 5 minutes');
				await openChatPanel(page, integration);
				await expect(meetLocator(page, integration, '#chat-input')).toBeFocused();

				await chatSendMessageCommand(page, 'reply to a notice', noticeId);
				await expect.poll(() => warnings.some((warning) => warning.includes('chatSendMessage'))).toBe(true);
				await expectControlMessage(reader.page, page);

				await expect(chatMessageReceivedLocator(page, 'reply to a notice')).toHaveCount(0);
				await expect(chatMessageReceivedLocator(reader.page, 'reply to a notice')).toHaveCount(0);

				await reader.context.close();
			});

			test('should reject the command of a participant without chatWrite, sending nothing', async ({
				page,
				browser
			}) => {
				const { roomId: readOnlyRoomId } = await createRoom({
					roles: { speaker: { permissions: { chatWrite: false } } }
				});
				createdRoomIds.push(readOnlyRoomId);
				await openMeeting(page, readOnlyRoomId, { integration, role: 'speaker', name: 'Read only' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const moderator = await joinParticipant(browser, readOnlyRoomId, {
					role: 'moderator',
					name: 'Moderator'
				});

				await chatSendMessageCommand(page, 'blocked');
				await expectControlMessage(moderator.page, page);

				await expect(chatMessageReceivedLocator(page, 'blocked')).toHaveCount(0);
				await expect(chatMessageReceivedLocator(moderator.page, 'blocked')).toHaveCount(0);

				await moderator.context.close();
			});

			test('should reject a text of 501 characters with a console warning, sending nothing', async ({
				page,
				browser
			}) => {
				const warnings: string[] = [];
				page.on('console', (message) => {
					if (message.type() === 'warning') warnings.push(message.text());
				});
				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const reader = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Reader' });

				await chatSendMessageCommand(page, 'a'.repeat(501));
				await expect.poll(() => warnings.some((warning) => warning.includes('chatSendMessage'))).toBe(true);
				await expectControlMessage(reader.page, page);

				await expect(eventLocator(page, EmbeddedEventName.CHAT_MESSAGE_RECEIVED)).toHaveCount(1);
				await expect(eventLocator(reader.page, EmbeddedEventName.CHAT_MESSAGE_RECEIVED)).toHaveCount(1);

				await reader.context.close();
			});

			/** What the command resolved with, which only the element gives: the command of the iframe has no result. */
			const sendResult = async (page: Page, text: string, replyToMessageId: string, channel: string) => {
				if (integration === 'webcomponent') {
					return resultOf(page, 'chatSendMessage', () =>
						chatSendMessageCommand(page, text, replyToMessageId, channel)
					);
				}

				await chatSendMessageCommand(page, text, replyToMessageId, channel);

				return undefined;
			};

			/** Sends the command and expects the console warning and, where there is a result, `code`. */
			const expectRefused = async (
				page: Page,
				warnings: string[],
				code: EmbeddedCommandErrorCode,
				text: string,
				replyToMessageId: string,
				channel: string
			) => {
				const result = await sendResult(page, text, replyToMessageId, channel);

				if (result) expect(result).toEqual({ success: false, error: expect.objectContaining({ code }) });

				await expect
					.poll(() => warnings.filter((warning) => warning.includes('chatSendMessage')).length)
					.toBe(1);
			};

			test('should send the text to the moderators chat, resolving with the message, which the other moderators read and no speaker receives', async ({
				page,
				browser
			}) => {
				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const ana = await joinParticipant(browser, roomId, { role: 'moderator', name: 'Ana' });
				const lucia = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Lucia' });

				const result = await sendResult(page, 'ready', '', 'moderators');

				const received = chatMessageReceivedLocator(ana.page, 'ready');
				await expect(received).toHaveCount(1, { timeout: 15_000 });
				const message = JSON.parse((await received.textContent()) ?? '{}');
				expect(message.channel).toBe('moderators');

				if (result) {
					expect(result).toEqual({
						success: true,
						data: expect.objectContaining({
							messageId: message.messageId,
							text: 'ready',
							channel: 'moderators',
							sender: expect.objectContaining({ participantName: 'Host' })
						})
					});
				}

				await openChatPanel(ana.page, 'webcomponent', 'moderators');
				await expect(chatPanelRow(ana.page, 'webcomponent', 'ready')).toBeVisible();
				await expectControlMessage(page, lucia.page);
				await expect(chatMessageReceivedLocator(lucia.page, 'ready')).toHaveCount(0);
				await expect(eventLocator(lucia.page, EmbeddedEventName.CHAT_MESSAGE_RECEIVED)).toHaveCount(1);

				await ana.context.close();
				await lucia.context.close();
			});

			test('should refuse the command of a speaker for the moderators chat with permission_denied, with a console warning, sending nothing', async ({
				page,
				browser
			}) => {
				const warnings = collectWarnings(page);
				await openMeeting(page, roomId, { integration, role: 'speaker', name: 'Speaker' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const moderator = await joinParticipant(browser, roomId, { role: 'moderator', name: 'Moderator' });

				await expectRefused(
					page,
					warnings,
					EmbeddedCommandErrorCode.PERMISSION_DENIED,
					'ready',
					'',
					'moderators'
				);
				await expectControlMessage(page, moderator.page);

				await expect(chatMessageReceivedLocator(page, 'ready')).toHaveCount(0);
				await expect(chatMessageReceivedLocator(moderator.page, 'ready')).toHaveCount(0);

				await moderator.context.close();
			});

			test('should refuse a chat that is neither with invalid_parameters, with a console warning, sending nothing', async ({
				page,
				browser
			}) => {
				const warnings = collectWarnings(page);
				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const ana = await joinParticipant(browser, roomId, { role: 'moderator', name: 'Ana' });
				const lucia = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Lucia' });

				await expectRefused(
					page,
					warnings,
					EmbeddedCommandErrorCode.INVALID_PARAMETERS,
					'lost',
					'',
					'speakers'
				);
				await chatSendMessageCommand(page, 'control in moderators', '', 'moderators');
				await expect(chatMessageReceivedLocator(ana.page, 'control in moderators')).toHaveCount(1, {
					timeout: 15_000
				});
				await expectControlMessage(page, lucia.page);

				await expect(chatMessageReceivedLocator(ana.page, 'lost')).toHaveCount(0);
				await expect(chatMessageReceivedLocator(lucia.page, 'lost')).toHaveCount(0);
				await expect(chatMessageReceivedLocator(page, 'lost')).toHaveCount(0);

				await ana.context.close();
				await lucia.context.close();
			});

			test('should refuse a reply to a message of the chat with everyone in the moderators chat with invalid_parameters, with a console warning, sending nothing', async ({
				page,
				browser
			}) => {
				const warnings = collectWarnings(page);
				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const ana = await joinParticipant(browser, roomId, { role: 'moderator', name: 'Ana' });
				const lucia = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Lucia' });
				await sendChatFromPanel(lucia.page, 'webcomponent', 'shall we start?');
				const messageId = await chatMessageId(page, 'shall we start?');

				await expectRefused(
					page,
					warnings,
					EmbeddedCommandErrorCode.INVALID_PARAMETERS,
					'lost reply',
					messageId,
					'moderators'
				);
				await chatSendMessageCommand(page, 'control in moderators', '', 'moderators');
				await expect(chatMessageReceivedLocator(ana.page, 'control in moderators')).toHaveCount(1, {
					timeout: 15_000
				});

				await expect(chatMessageReceivedLocator(ana.page, 'lost reply')).toHaveCount(0);
				await expect(chatMessageReceivedLocator(page, 'lost reply')).toHaveCount(0);

				await ana.context.close();
				await lucia.context.close();
			});

			test('should write the identity of a speaker as written in the moderators chat, mentioning nobody', async ({
				page,
				browser
			}) => {
				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const ana = await joinParticipant(browser, roomId, { role: 'moderator', name: 'Ana' });
				const lucia = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Lucia' });
				const luciaIdentity = await joinedParticipantIdentity(lucia.page);
				const text = `@${luciaIdentity} please check`;

				const result = await sendResult(page, text, '', 'moderators');

				if (result?.success) expect(result.data).not.toHaveProperty('mentions');

				const received = chatMessageReceivedLocator(ana.page, text);
				await expect(received).toHaveCount(1, { timeout: 15_000 });
				expect(JSON.parse((await received.textContent()) ?? '{}')).not.toHaveProperty('mentions');
				await openChatPanel(ana.page, 'webcomponent', 'moderators');
				const line = chatPanelRow(ana.page, 'webcomponent', text);
				await expect(line).toBeVisible();
				await expect(line.locator('.mention')).toHaveCount(0);
				await expectControlMessage(page, lucia.page);
				await expect(eventLocator(lucia.page, EmbeddedEventName.CHAT_MESSAGE_RECEIVED)).toHaveCount(1);
				await expect(
					meetLocator(lucia.page, 'webcomponent', '.ov-notification[data-kind="chat-mention"]')
				).toHaveCount(0);

				await ana.context.close();
				await lucia.context.close();
			});
		});

		test.describe('CHAT_ADD_REACTION and CHAT_REMOVE_REACTION Commands', () => {
			const joinParticipant = async (
				browser: Browser,
				room: string,
				options: Parameters<typeof openMeeting>[2]
			): Promise<{ page: Page; context: BrowserContext }> => {
				const context = await browser.newContext();
				const participantPage = await context.newPage();
				await openMeeting(participantPage, room, options);
				await expectEvent(participantPage, EmbeddedEventName.MEETING_JOINED);
				await openChatPanel(participantPage, 'webcomponent');
				await expect(meetLocator(participantPage, 'webcomponent', '#chat-container')).toBeVisible();
				return { page: participantPage, context };
			};

			const chip = (page: Page, panelIntegration: typeof integration, text: string, reaction = 'thumbs_up') =>
				chatPanelRow(page, panelIntegration, text).locator(`.reaction-chip[data-reaction="${reaction}"]`);

			/** The host and a participant who wrote `ready?`, which the host's chat shows. */
			const hostWithMessage = async (page: Page, browser: Browser, room = roomId) => {
				await openMeeting(page, room, { integration, role: 'moderator', name: 'Host' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const writer = await joinParticipant(browser, room, { role: 'speaker', name: 'Writer' });
				await sendChatFromPanel(writer.page, 'webcomponent', 'ready?');
				const messageId = await chatMessageId(page, 'ready?');
				await openChatPanel(page, integration);
				await expect(meetLocator(page, integration, '#chat-input')).toBeFocused();

				return { writer, messageId };
			};

			test('should add the reaction of the local participant to the message and tell the host', async ({
				page,
				browser
			}) => {
				const { writer, messageId } = await hostWithMessage(page, browser);

				await chatAddReactionCommand(page, messageId, MeetReaction.THUMBS_UP);

				await expect(chip(writer.page, 'webcomponent', 'ready?')).toContainText('1', { timeout: 15_000 });
				await expect(chip(page, integration, 'ready?')).toHaveClass(/mine/);
				await expect(chatMessageReactionsChangedLocator(page, messageId)).toHaveCount(1, { timeout: 15_000 });

				await writer.context.close();
			});

			test('should add the reaction to the message the panel loaded from the history, and to no other', async ({
				page,
				browser
			}) => {
				let roomMemberToken: string | undefined;
				const writerContext = await browser.newContext();
				const writerPage = await writerContext.newPage();
				writerPage.on('request', (request) => {
					roomMemberToken =
						request.headers()['x-room-member-token']?.replace(/^Bearer\s+/i, '') ?? roomMemberToken;
				});
				await openMeeting(writerPage, roomId, { role: 'speaker', name: 'Writer' });
				await expectEvent(writerPage, EmbeddedEventName.MEETING_JOINED);
				await sendChatFromPanel(writerPage, 'webcomponent', 'first old');
				await sendChatFromPanel(writerPage, 'webcomponent', 'second old');
				await expect
					.poll(
						async () =>
							(await getChatHistory(roomId, roomMemberToken!).catch(() => [])).map(({ text }) => text),
						{ timeout: 45_000 }
					)
					.toEqual(['second old', 'first old']);
				const history = await getChatHistory(roomId, roomMemberToken!);
				const firstOldId = history.find(({ text }) => text === 'first old')!.messageId;

				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				await openChatPanel(page, integration);
				await expect(chatPanelRow(page, integration, 'first old')).toBeVisible({ timeout: 15_000 });
				await expect(eventLocator(page, EmbeddedEventName.CHAT_MESSAGE_RECEIVED)).toHaveCount(0);

				await chatAddReactionCommand(page, firstOldId, MeetReaction.THUMBS_UP);

				await expect(chip(page, integration, 'first old')).toHaveClass(/mine/, { timeout: 15_000 });
				await expect(chatPanelRow(page, integration, 'second old').locator('.reaction-chip')).toHaveCount(0);

				await writerContext.close();
			});

			test("should remove the local participant's reaction with chatRemoveReaction, keeping the others'", async ({
				page,
				browser
			}) => {
				const { writer, messageId } = await hostWithMessage(page, browser);
				await reactFromChatPanel(writer.page, 'webcomponent', 'ready?', MeetReaction.THUMBS_UP);
				await chatAddReactionCommand(page, messageId, MeetReaction.THUMBS_UP);
				await expect(chip(writer.page, 'webcomponent', 'ready?')).toContainText('2', { timeout: 15_000 });

				await chatRemoveReactionCommand(page, messageId, MeetReaction.THUMBS_UP);

				await expect(chip(writer.page, 'webcomponent', 'ready?')).toContainText('1', { timeout: 15_000 });
				await expect(chip(page, integration, 'ready?')).not.toHaveClass(/mine/);

				await writer.context.close();
			});

			test('should change nothing the second time the same command runs', async ({ page, browser }) => {
				const { writer, messageId } = await hostWithMessage(page, browser);

				await chatAddReactionCommand(page, messageId, MeetReaction.THUMBS_UP);
				await expect(chatMessageReactionsChangedLocator(page, messageId)).toHaveCount(1, { timeout: 15_000 });
				await chatAddReactionCommand(page, messageId, MeetReaction.THUMBS_UP);
				await chatAddReactionCommand(page, messageId, MeetReaction.RED_HEART);
				await expect(chatMessageReactionsChangedLocator(page, messageId)).toHaveCount(2, { timeout: 15_000 });

				await expect(chip(writer.page, 'webcomponent', 'ready?')).toContainText('1');
				await expect(chatMessageReactionsChangedLocator(page, messageId)).toHaveCount(2);

				await writer.context.close();
			});

			test('should reject a message the chat does not show and a value that is not a reaction, with a console warning', async ({
				page,
				browser
			}) => {
				const warnings = collectWarnings(page);
				const { writer, messageId } = await hostWithMessage(page, browser);

				await chatAddReactionCommand(page, 'not-a-message', MeetReaction.THUMBS_UP);
				await expect
					.poll(() => warnings.filter((warning) => warning.includes('chatAddReaction')).length)
					.toBe(1);

				await chatAddReactionCommand(page, messageId, '\u{1F44D}');
				await expect
					.poll(() => warnings.filter((warning) => warning.includes('chatAddReaction')).length)
					.toBe(2);

				await chatAddReactionCommand(page, messageId, MeetReaction.RED_HEART);
				await expect(chip(writer.page, 'webcomponent', 'ready?', 'red_heart')).toHaveCount(1, {
					timeout: 15_000
				});
				await expect(chatPanelRow(writer.page, 'webcomponent', 'ready?').locator('.reaction-chip')).toHaveCount(
					1
				);
				await expect(chatMessageReactionsChangedLocator(page, messageId)).toHaveCount(1);

				await writer.context.close();
			});

			test('should reject the command of a participant without chatRead, with a console warning', async ({
				page,
				browser
			}) => {
				const { roomId: noReadRoomId } = await createRoom({
					roles: { speaker: { permissions: { chatRead: false, chatWrite: true } } }
				});
				createdRoomIds.push(noReadRoomId);
				const warnings = collectWarnings(page);
				await openMeeting(page, noReadRoomId, { integration, role: 'speaker', name: 'No reader' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const moderator = await joinParticipant(browser, noReadRoomId, {
					role: 'moderator',
					name: 'Moderator'
				});
				await sendChatFromPanel(moderator.page, 'webcomponent', 'ready?');
				await expect(chatPanelRow(moderator.page, 'webcomponent', 'ready?')).toBeVisible({ timeout: 15_000 });

				await chatAddReactionCommand(page, 'any-message', MeetReaction.THUMBS_UP);

				await expect.poll(() => warnings.some((warning) => warning.includes('chatAddReaction'))).toBe(true);
				await expect(
					chatPanelRow(moderator.page, 'webcomponent', 'ready?').locator('.reaction-chip')
				).toHaveCount(0);

				await moderator.context.close();
			});

			test('should reject the command of a participant without chatWrite, adding no reaction', async ({
				page,
				browser
			}) => {
				const { roomId: readOnlyRoomId } = await createRoom({
					roles: { speaker: { permissions: { chatWrite: false } } }
				});
				createdRoomIds.push(readOnlyRoomId);
				await openMeeting(page, readOnlyRoomId, { integration, role: 'speaker', name: 'Read only' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const moderator = await joinParticipant(browser, readOnlyRoomId, {
					role: 'moderator',
					name: 'Moderator'
				});
				await sendChatFromPanel(moderator.page, 'webcomponent', 'ready?');
				const messageId = await chatMessageId(page, 'ready?');
				await openChatPanel(page, integration);

				await chatAddReactionCommand(page, messageId, MeetReaction.THUMBS_UP);
				await sendChatFromPanel(moderator.page, 'webcomponent', 'control message');
				await expect(chatMessageReceivedLocator(page, 'control message')).toHaveCount(1, { timeout: 15_000 });

				await expect(
					chatPanelRow(moderator.page, 'webcomponent', 'ready?').locator('.reaction-chip')
				).toHaveCount(0);
				await expect(chatPanelRow(page, integration, 'ready?').locator('.reaction-chip')).toHaveCount(0);
				await expect(chatMessageReactionsChangedLocator(page, messageId)).toHaveCount(0);

				await moderator.context.close();
			});
		});

		test.describe('CHAT_EDIT_MESSAGE Command', () => {
			const joinParticipant = async (
				browser: Browser,
				room: string,
				options: Parameters<typeof openMeeting>[2]
			): Promise<{ page: Page; context: BrowserContext }> => {
				const context = await browser.newContext();
				const participantPage = await context.newPage();
				await openMeeting(participantPage, room, options);
				await expectEvent(participantPage, EmbeddedEventName.MEETING_JOINED);
				await openChatPanel(participantPage, 'webcomponent');
				await expect(meetLocator(participantPage, 'webcomponent', '#chat-container')).toBeVisible();
				return { page: participantPage, context };
			};

			const editedMark = (page: Page, panelIntegration: typeof integration, text: string) =>
				chatPanelRow(page, panelIntegration, text).locator('.edited-mark');

			const warningsAbout = (warnings: string[]) =>
				warnings.filter((warning) => warning.includes('chatEditMessage'));

			/** The host, who sent `ready?`, and a participant who reads it. */
			const hostWithOwnMessage = async (page: Page, browser: Browser, room = roomId) => {
				await openMeeting(page, room, { integration, role: 'moderator', name: 'Host' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const reader = await joinParticipant(browser, room, { role: 'speaker', name: 'Reader' });
				await chatSendMessageCommand(page, 'ready?');
				const messageId = await chatMessageId(page, 'ready?');
				await expect(chatPanelRow(reader.page, 'webcomponent', 'ready?')).toBeVisible({ timeout: 15_000 });

				return { reader, messageId };
			};

			test('should edit the message of the host for everyone and tell the host', async ({ page, browser }) => {
				const { reader, messageId } = await hostWithOwnMessage(page, browser);

				await chatEditMessageCommand(page, messageId, 'see you at 6');

				await expect(chatPanelRow(reader.page, 'webcomponent', 'see you at 6')).toBeVisible({
					timeout: 15_000
				});
				await expect(editedMark(reader.page, 'webcomponent', 'see you at 6')).toHaveText('edited');
				await expect(chatMessageUpdatedLocator(page, messageId)).toHaveCount(1, { timeout: 15_000 });

				await reader.context.close();
			});

			test('should replace the mentions of the message with the identities the new text names, notifying nobody', async ({
				page,
				browser
			}) => {
				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const luis = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Luis Pérez' });
				const sara = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Sara Díaz' });
				const luisIdentity = await joinedParticipantIdentity(luis.page);
				const saraIdentity = await joinedParticipantIdentity(sara.page);
				const mentionNotices = (reader: Page) =>
					meetLocator(reader, 'webcomponent', '.ov-notification[data-kind="chat-mention"]');
				const highlighted = (reader: Page, text: string) =>
					chatPanelRow(reader, 'webcomponent', text).locator('.chat-message.mentioned');

				await chatSendMessageCommand(page, `@${luisIdentity} can you check?`);
				const messageId = await chatMessageId(page, '@Luis Pérez can you check?');
				await expect(highlighted(luis.page, '@Luis Pérez can you check?')).toHaveCount(1, { timeout: 15_000 });
				await expect(highlighted(sara.page, '@Luis Pérez can you check?')).toHaveCount(0);

				for (const mentioned of [luis, sara]) {
					const panelButton = meetLocator(mentioned.page, 'webcomponent', '#chat-panel-btn');
					await panelButton.click();
					await panelButton.click();
				}

				await chatEditMessageCommand(page, messageId, `@${saraIdentity} can you check?`);

				await expect(chatMessageUpdatedLocator(page, messageId)).toHaveCount(1, { timeout: 15_000 });
				const updated = await chatMessageUpdatedLocator(page, messageId).first().textContent();
				expect(JSON.parse(updated ?? '{}').mentions).toEqual([
					{ type: 'participant', participantIdentity: saraIdentity, participantName: 'Sara Díaz' }
				]);
				await expect(chatPanelRow(sara.page, 'webcomponent', '@Sara Díaz can you check?')).toHaveCount(1, {
					timeout: 15_000
				});
				await expect(highlighted(sara.page, '@Sara Díaz can you check?')).toHaveCount(1, { timeout: 15_000 });
				await expect(highlighted(luis.page, '@Sara Díaz can you check?')).toHaveCount(0);
				await expect(mentionNotices(luis.page)).toHaveCount(0);
				await expect(mentionNotices(sara.page)).toHaveCount(0);

				await luis.context.close();
				await sara.context.close();
			});

			test('should keep the mentions whose name the new text still holds, notifying nobody', async ({
				page,
				browser
			}) => {
				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const luis = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Luis Pérez' });
				const luisIdentity = await joinedParticipantIdentity(luis.page);
				await chatSendMessageCommand(page, `@${luisIdentity} can you check?`);
				const messageId = await chatMessageId(page, '@Luis Pérez can you check?');
				await expect(
					chatPanelRow(luis.page, 'webcomponent', '@Luis Pérez can you check?').locator(
						'.chat-message.mentioned'
					)
				).toHaveCount(1, { timeout: 15_000 });
				await meetLocator(luis.page, 'webcomponent', '#chat-panel-btn').click();
				await meetLocator(luis.page, 'webcomponent', '#chat-panel-btn').click();

				await chatEditMessageCommand(page, messageId, '@Luis Pérez can you check it today?');

				await expect(chatMessageUpdatedLocator(page, messageId)).toHaveCount(1, { timeout: 15_000 });
				const updated = await chatMessageUpdatedLocator(page, messageId).first().textContent();
				expect(JSON.parse(updated ?? '{}').mentions).toEqual([
					{ type: 'participant', participantIdentity: luisIdentity, participantName: 'Luis Pérez' }
				]);
				await expect(
					chatPanelRow(luis.page, 'webcomponent', '@Luis Pérez can you check it today?').locator(
						'.chat-message.mentioned'
					)
				).toHaveCount(1, { timeout: 15_000 });
				await expect(
					meetLocator(luis.page, 'webcomponent', '.ov-notification[data-kind="chat-mention"]')
				).toHaveCount(0);

				await luis.context.close();
			});

			test('should change nothing, and tell no host, when the text is the one the message has', async ({
				page,
				browser
			}) => {
				const warnings = collectWarnings(page);
				const { reader, messageId } = await hostWithOwnMessage(page, browser);

				await chatEditMessageCommand(page, messageId, 'ready?');
				await chatEditMessageCommand(page, messageId, 'ready now');
				await expect(chatMessageUpdatedLocator(page, messageId)).toHaveCount(1, { timeout: 15_000 });

				await expect(chatPanelRow(reader.page, 'webcomponent', 'ready now')).toBeVisible();
				expect(warningsAbout(warnings)).toEqual([]);

				await reader.context.close();
			});

			test('should reject the message of another participant, a message the chat does not show and a text over 500 characters, with a console warning', async ({
				page,
				browser
			}) => {
				const warnings = collectWarnings(page);
				const { reader, messageId } = await hostWithOwnMessage(page, browser);
				await sendChatFromPanel(reader.page, 'webcomponent', 'from the reader');
				const readerMessageId = await chatMessageId(page, 'from the reader');

				await chatEditMessageCommand(page, readerMessageId, 'hijacked');
				await expect.poll(() => warningsAbout(warnings).length).toBe(1);

				await chatEditMessageCommand(page, 'not-a-message', 'see you at 6');
				await expect.poll(() => warningsAbout(warnings).length).toBe(2);

				await chatEditMessageCommand(page, messageId, 'a'.repeat(501));
				await expect.poll(() => warningsAbout(warnings).length).toBe(3);

				await chatEditMessageCommand(page, messageId, 'ready now');
				await expect(chatMessageUpdatedLocator(page, messageId)).toHaveCount(1, { timeout: 15_000 });
				await expect(chatPanelRow(reader.page, 'webcomponent', 'from the reader')).toBeVisible();
				await expect(editedMark(reader.page, 'webcomponent', 'from the reader')).toHaveCount(0);
				await expect(eventLocator(page, EmbeddedEventName.CHAT_MESSAGE_UPDATED)).toHaveCount(1);

				await reader.context.close();
			});

			test('should reject the command of a participant without chatRead, with a console warning', async ({
				page
			}) => {
				const { roomId: noReadRoomId } = await createRoom({
					roles: { speaker: { permissions: { chatRead: false, chatWrite: true } } }
				});
				createdRoomIds.push(noReadRoomId);
				const warnings = collectWarnings(page);
				await openMeeting(page, noReadRoomId, { integration, role: 'speaker', name: 'No reader' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);

				await chatEditMessageCommand(page, 'any-message', 'see you at 6');

				await expect.poll(() => warningsAbout(warnings).length).toBe(1);
				await expect(eventLocator(page, EmbeddedEventName.CHAT_MESSAGE_UPDATED)).toHaveCount(0);
			});

			test('should reject the command of a participant without chatWrite on a message they did not send, changing nothing', async ({
				page,
				browser
			}) => {
				const { roomId: readOnlyRoomId } = await createRoom({
					roles: { speaker: { permissions: { chatWrite: false } } }
				});
				createdRoomIds.push(readOnlyRoomId);
				await openMeeting(page, readOnlyRoomId, { integration, role: 'speaker', name: 'Read only' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const moderator = await joinParticipant(browser, readOnlyRoomId, {
					role: 'moderator',
					name: 'Moderator'
				});
				await sendChatFromPanel(moderator.page, 'webcomponent', 'ready?');
				const messageId = await chatMessageId(page, 'ready?');

				await chatEditMessageCommand(page, messageId, 'hijacked');
				await sendChatFromPanel(moderator.page, 'webcomponent', 'control message');
				await expect(chatMessageReceivedLocator(page, 'control message')).toHaveCount(1, { timeout: 15_000 });

				await expect(chatPanelRow(moderator.page, 'webcomponent', 'ready?')).toBeVisible();
				await expect(editedMark(moderator.page, 'webcomponent', 'ready?')).toHaveCount(0);
				await expect(eventLocator(page, EmbeddedEventName.CHAT_MESSAGE_UPDATED)).toHaveCount(0);

				await moderator.context.close();
			});
		});

		test.describe('CHAT_DELETE_MESSAGE Command', () => {
			const joinParticipant = async (
				browser: Browser,
				room: string,
				options: Parameters<typeof openMeeting>[2]
			): Promise<{ page: Page; context: BrowserContext }> => {
				const context = await browser.newContext();
				const participantPage = await context.newPage();
				await openMeeting(participantPage, room, options);
				await expectEvent(participantPage, EmbeddedEventName.MEETING_JOINED);
				await openChatPanel(participantPage, 'webcomponent');
				await expect(meetLocator(participantPage, 'webcomponent', '#chat-container')).toBeVisible();
				return { page: participantPage, context };
			};

			const warningsAbout = (warnings: string[], command = 'chatDeleteMessage') =>
				warnings.filter((warning) => warning.includes(command));

			const deletedLine = (page: Page, panelIntegration: typeof integration) =>
				meetLocator(page, panelIntegration, '.deleted-message span');

			/** The host, who sent `ready?`, and a participant who reads it. */
			const hostWithOwnMessage = async (
				page: Page,
				browser: Browser,
				options: { room?: string; role?: 'moderator' | 'speaker' } = {}
			) => {
				const room = options.room ?? roomId;
				await openMeeting(page, room, { integration, role: options.role ?? 'moderator', name: 'Host' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const reader = await joinParticipant(browser, room, { role: 'speaker', name: 'Reader' });
				await chatSendMessageCommand(page, 'ready?');
				const messageId = await chatMessageId(page, 'ready?');
				await expect(chatPanelRow(reader.page, 'webcomponent', 'ready?')).toBeVisible({ timeout: 15_000 });

				return { reader, messageId };
			};

			test("should delete the host's own message for everyone and tell the host", async ({ page, browser }) => {
				const { reader, messageId } = await hostWithOwnMessage(page, browser);

				await chatDeleteMessageCommand(page, messageId);

				await expect(deletedLine(reader.page, 'webcomponent')).toHaveText('This message was deleted', {
					timeout: 15_000
				});
				await expect(chatMessageDeletedLocator(page, messageId)).toHaveCount(1, { timeout: 15_000 });

				await reader.context.close();
			});

			test("should delete another participant's message when the host holds chatAdmin, shown as deleted by a moderator", async ({
				page,
				browser
			}) => {
				await openMeeting(page, roomId, { integration, role: 'moderator', name: 'Host' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const reader = await joinParticipant(browser, roomId, { role: 'speaker', name: 'Reader' });
				await sendChatFromPanel(reader.page, 'webcomponent', 'spam');
				const messageId = await chatMessageId(page, 'spam');

				await chatDeleteMessageCommand(page, messageId);

				await expect(deletedLine(reader.page, 'webcomponent')).toHaveText('A moderator deleted this message', {
					timeout: 15_000
				});
				await expect(chatMessageDeletedLocator(page, messageId)).toHaveCount(1, { timeout: 15_000 });

				await reader.context.close();
			});

			test("should reject another participant's message without chatAdmin, with a console warning, deleting nothing", async ({
				page,
				browser
			}) => {
				const warnings = collectWarnings(page);
				await openMeeting(page, roomId, { integration, role: 'speaker', name: 'Host' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const moderator = await joinParticipant(browser, roomId, { role: 'moderator', name: 'Moderator' });
				await sendChatFromPanel(moderator.page, 'webcomponent', 'ready?');
				const messageId = await chatMessageId(page, 'ready?');

				await chatDeleteMessageCommand(page, messageId);

				await expect.poll(() => warningsAbout(warnings).length).toBe(1);
				await expect(chatPanelRow(moderator.page, 'webcomponent', 'ready?')).toBeVisible();
				await expect(deletedLine(moderator.page, 'webcomponent')).toHaveCount(0);
				await expect(eventLocator(page, EmbeddedEventName.CHAT_MESSAGE_DELETED)).toHaveCount(0);

				await moderator.context.close();
			});

			test('should do nothing, and warn of nothing, when the message is deleted already', async ({
				page,
				browser
			}) => {
				const warnings = collectWarnings(page);
				const { reader, messageId } = await hostWithOwnMessage(page, browser);

				await chatDeleteMessageCommand(page, messageId);
				await expect(chatMessageDeletedLocator(page, messageId)).toHaveCount(1, { timeout: 15_000 });
				await chatDeleteMessageCommand(page, messageId);
				await chatSendMessageCommand(page, 'control message');
				await expect(chatMessageReceivedLocator(page, 'control message')).toHaveCount(1, { timeout: 15_000 });

				await expect(chatMessageDeletedLocator(page, messageId)).toHaveCount(1);
				expect(warningsAbout(warnings)).toEqual([]);

				await reader.context.close();
			});

			test('should reject a message the chat does not show and a system message, with a console warning', async ({
				page,
				browser
			}) => {
				const warnings = collectWarnings(page);
				const { reader, messageId } = await hostWithOwnMessage(page, browser);
				await openChatPanel(page, integration);
				const system = await sendChatSystemMessage(roomId, 'The session ends in 5 minutes');
				await expect(meetLocator(page, integration, '.system-message')).toHaveCount(1, { timeout: 15_000 });

				await chatDeleteMessageCommand(page, 'not-a-message');
				await expect.poll(() => warningsAbout(warnings).length).toBe(1);

				await chatDeleteMessageCommand(page, system.messageId);
				await expect.poll(() => warningsAbout(warnings).length).toBe(2);

				await expect(eventLocator(page, EmbeddedEventName.CHAT_MESSAGE_DELETED)).toHaveCount(0);
				await chatDeleteMessageCommand(page, messageId);
				await expect(chatMessageDeletedLocator(page, messageId)).toHaveCount(1, { timeout: 15_000 });

				await reader.context.close();
			});

			test('should reject the command of a participant without chatRead, with a console warning', async ({
				page
			}) => {
				const { roomId: noReadRoomId } = await createRoom({
					roles: { speaker: { permissions: { chatRead: false, chatWrite: true } } }
				});
				createdRoomIds.push(noReadRoomId);
				const warnings = collectWarnings(page);
				await openMeeting(page, noReadRoomId, { integration, role: 'speaker', name: 'No reader' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);

				await chatDeleteMessageCommand(page, 'any-message');

				await expect.poll(() => warningsAbout(warnings).length).toBe(1);
				await expect(eventLocator(page, EmbeddedEventName.CHAT_MESSAGE_DELETED)).toHaveCount(0);
			});

			test('should reject the command of a participant without chatWrite, changing nothing', async ({
				page,
				browser
			}) => {
				const { roomId: readOnlyRoomId } = await createRoom({
					roles: { speaker: { permissions: { chatWrite: false } } }
				});
				createdRoomIds.push(readOnlyRoomId);
				await openMeeting(page, readOnlyRoomId, { integration, role: 'speaker', name: 'Read only' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				const moderator = await joinParticipant(browser, readOnlyRoomId, {
					role: 'moderator',
					name: 'Moderator'
				});
				await sendChatFromPanel(moderator.page, 'webcomponent', 'ready?');
				const messageId = await chatMessageId(page, 'ready?');

				await chatDeleteMessageCommand(page, messageId);
				await sendChatFromPanel(moderator.page, 'webcomponent', 'control message');
				await expect(chatMessageReceivedLocator(page, 'control message')).toHaveCount(1, { timeout: 15_000 });

				await expect(chatPanelRow(moderator.page, 'webcomponent', 'ready?')).toBeVisible();
				await expect(deletedLine(moderator.page, 'webcomponent')).toHaveCount(0);
				await expect(eventLocator(page, EmbeddedEventName.CHAT_MESSAGE_DELETED)).toHaveCount(0);

				await moderator.context.close();
			});

			test('should make chatAddReaction and chatEditMessage reject the deleted message, with a console warning', async ({
				page,
				browser
			}) => {
				const warnings = collectWarnings(page);
				const { reader, messageId } = await hostWithOwnMessage(page, browser);
				await chatDeleteMessageCommand(page, messageId);
				await expect(chatMessageDeletedLocator(page, messageId)).toHaveCount(1, { timeout: 15_000 });

				await chatAddReactionCommand(page, messageId, MeetReaction.THUMBS_UP);
				await expect.poll(() => warningsAbout(warnings, 'chatAddReaction').length).toBe(1);

				await chatEditMessageCommand(page, messageId, 'see you at 6');
				await expect.poll(() => warningsAbout(warnings, 'chatEditMessage').length).toBe(1);

				await expect(eventLocator(page, EmbeddedEventName.CHAT_MESSAGE_UPDATED)).toHaveCount(0);
				await expect(eventLocator(page, EmbeddedEventName.CHAT_MESSAGE_REACTIONS_CHANGED)).toHaveCount(0);
				await expect(deletedLine(reader.page, 'webcomponent')).toHaveCount(1);

				await reader.context.close();
			});
		});

		test.describe('MEDIA_TOGGLE Commands', () => {
			test('should mute and unmute the microphone through the command, once per transition, and keep toggling after the participant changed the state from the UI', async ({
				page
			}) => {
				await openMeeting(page, roomId, { integration, role: 'moderator' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				await expectToolbarMicEnabled(page, integration, true, { timeout: 10_000 });

				const audioStatus = eventLocator(page, EmbeddedEventName.MEDIA_AUDIO_STATUS_CHANGED);
				// Joining with the microphone on is the initial state, not a transition.
				await expect(audioStatus).toHaveCount(0);

				await test.step('should mute and unmute the microphone by setting active explicitly', async () => {
					await mediaToggleAudioCommand(page, false);
					await expectToolbarMicEnabled(page, integration, false, { timeout: 10_000 });

					await mediaToggleAudioCommand(page, true);
					await expectToolbarMicEnabled(page, integration, true, { timeout: 10_000 });
				});

				await test.step('should emit mediaAudioStatusChanged once per microphone transition', async () => {
					await expect(audioStatus).toHaveCount(2, { timeout: 10_000 });
					await expect(audioStatus.first()).toContainText('"active":false');
					await expect(audioStatus.first()).toContainText(MeetEventOrigin.PARTICIPANT);
					await expect(audioStatus.nth(1)).toContainText('"active":true');
				});

				await test.step('should invert the microphone state when active is omitted', async () => {
					await mediaToggleAudioCommand(page);
					await expectToolbarMicEnabled(page, integration, false, { timeout: 10_000 });

					// The second toggle must read the CURRENT state, not a stale snapshot.
					await mediaToggleAudioCommand(page);
					await expectToolbarMicEnabled(page, integration, true, { timeout: 10_000 });
				});

				// The host and the in-meeting UI must share one source of truth: a UI mute
				// followed by a host toggle has to unmute, not re-mute.
				await test.step('should keep toggling after the participant changed the state from the UI', async () => {
					await meetLocator(page, integration, '#mic-btn').click();
					await expectToolbarMicEnabled(page, integration, false, { timeout: 10_000 });

					await mediaToggleAudioCommand(page);
					await expectToolbarMicEnabled(page, integration, true, { timeout: 10_000 });
				});

				// Not command-specific: any real transition of the local device is notified.
				await test.step('should emit the audio event for a mute done from the in-meeting UI', async () => {
					await expect(audioStatus).toHaveCount(6, { timeout: 10_000 });
					await expect(audioStatus.nth(4)).toContainText('"active":false');
				});
			});

			test('should disable and enable the camera through the command, once per transition', async ({ page }) => {
				await openMeeting(page, roomId, { integration, role: 'moderator' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
				await expectToolbarCameraEnabled(page, integration, true, { timeout: 10_000 });

				const videoStatus = eventLocator(page, EmbeddedEventName.MEDIA_VIDEO_STATUS_CHANGED);
				await expect(videoStatus).toHaveCount(0);

				await test.step('should disable and enable the camera by setting active explicitly', async () => {
					await mediaToggleVideoCommand(page, false);
					await expectToolbarCameraEnabled(page, integration, false, { timeout: 10_000 });

					await mediaToggleVideoCommand(page, true);
					await expectToolbarCameraEnabled(page, integration, true, { timeout: 10_000 });
				});

				await test.step('should emit mediaVideoStatusChanged once per camera transition', async () => {
					await expect(videoStatus).toHaveCount(2, { timeout: 10_000 });
					await expect(videoStatus.first()).toContainText('"active":false');
					await expect(videoStatus.first()).toContainText(MeetEventOrigin.PARTICIPANT);
					await expect(videoStatus.nth(1)).toContainText('"active":true');
				});

				await test.step('should invert the camera state when active is omitted', async () => {
					await mediaToggleVideoCommand(page);
					await expectToolbarCameraEnabled(page, integration, false, { timeout: 10_000 });

					await mediaToggleVideoCommand(page);
					await expectToolbarCameraEnabled(page, integration, true, { timeout: 10_000 });
				});
			});

			test('should start and stop screen sharing through the command, once per transition', async ({ page }) => {
				await openMeeting(page, roomId, { integration, role: 'moderator' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);

				const screenShareStatus = eventLocator(page, EmbeddedEventName.MEDIA_SCREEN_SHARE_STATUS_CHANGED);
				await expect(screenShareStatus).toHaveCount(0);

				await test.step('should start and stop screen sharing by setting active explicitly', async () => {
					await mediaToggleScreenShareCommand(page, true);
					await expect(meetLocator(page, integration, '.OV_stream.screen-source.local')).toBeVisible({
						timeout: 15_000
					});

					await mediaToggleScreenShareCommand(page, false);
					await expect(meetLocator(page, integration, '.OV_stream.screen-source.local')).toHaveCount(0, {
						timeout: 15_000
					});
				});

				await test.step('should emit mediaScreenShareStatusChanged on start and stop', async () => {
					await expect(screenShareStatus).toHaveCount(2, { timeout: 15_000 });
					await expect(screenShareStatus.first()).toContainText('"active":true');
					await expect(screenShareStatus.first()).toContainText(MeetEventOrigin.PARTICIPANT);
					await expect(screenShareStatus.nth(1)).toContainText('"active":false');
				});

				await test.step('should toggle screen sharing on and off when active is omitted', async () => {
					await mediaToggleScreenShareCommand(page);
					await expect(meetLocator(page, integration, '.OV_stream.screen-source.local')).toBeVisible({
						timeout: 15_000
					});

					await mediaToggleScreenShareCommand(page);
					await expect(meetLocator(page, integration, '.OV_stream.screen-source.local')).toHaveCount(0, {
						timeout: 15_000
					});
				});
			});

			test('should invert the camera state correctly after a device was toggled across a leave and rejoin cycle', async ({
				page
			}) => {
				// Camera off in prejoin, join, leave.
				const first = await openMeetingAtMediaSetup(page, roomId, { integration, role: 'moderator' });
				await expectPrejoinCameraEnabled(page, integration, true, { timeout: 10_000 });
				await first.meet('#camera-button').click();
				await expectPrejoinCameraEnabled(page, integration, false, { timeout: 10_000 });
				await first.meet('#join-button').click();
				await first.meet('#layout-container').waitFor({ state: 'visible', timeout: 15_000 });
				await leaveMeeting(page, { integration });

				// Re-entering starts from the room's default again. Toggle the camera off and back on so a
				// latched flag would be stale, then join.
				const second = await openMeetingAtMediaSetup(page, roomId, { integration, role: 'moderator' });
				await expectPrejoinCameraEnabled(page, integration, true, { timeout: 10_000 });
				await second.meet('#camera-button').click();
				await expectPrejoinCameraEnabled(page, integration, false, { timeout: 10_000 });
				await second.meet('#camera-button').click();
				await expectPrejoinCameraEnabled(page, integration, true, { timeout: 10_000 });
				await second.meet('#join-button').click();
				await second.meet('#layout-container').waitFor({ state: 'visible', timeout: 15_000 });
				await expectToolbarCameraEnabled(page, integration, true, { timeout: 10_000 });

				// The omitted toggle must read the CURRENT (real) state and turn the camera off.
				await mediaToggleVideoCommand(page);
				await expectToolbarCameraEnabled(page, integration, false, { timeout: 10_000 });
			});

			// The commands are documented as controlling the local devices, and the prejoin
			// screen owns real local tracks — a host that mutes before the participant joins
			// must be obeyed on both transports, not silently dropped by one of them.
			test.describe('before joining the meeting (prejoin)', () => {
				/**
				 * Joins the rest of the way and reads the toolbar: the ground truth for what the command
				 * actually did to the real device. A command that depends on an earlier one (or on the
				 * participant's own click) is sent only once the prejoin indicator shows that one's effect,
				 * because the device state is applied asynchronously and a toggle reads the state as it is.
				 */
				const joinAndReadToolbar = async (
					meet: (selector: string) => import('@playwright/test').Locator
				): Promise<void> => {
					await meet('#join-button').click();
					await meet('#layout-container').waitFor({ state: 'visible', timeout: 15_000 });
				};

				test('should mute the microphone sent before joining the room, repaint its prejoin button and report it once', async ({
					page
				}) => {
					const { meet } = await openMeetingAtMediaSetup(page, roomId, { integration, role: 'moderator' });
					await expectPrejoinMicEnabled(page, integration, true, { timeout: 10_000 });

					const audioStatus = eventLocator(page, EmbeddedEventName.MEDIA_AUDIO_STATUS_CHANGED);
					await expect(audioStatus).toHaveCount(0);

					await mediaToggleAudioCommand(page, false);

					await test.step('should repaint the prejoin mic button when muted from outside', async () => {
						await expectPrejoinMicEnabled(page, integration, false, { timeout: 10_000 });
					});

					await test.step('should emit mediaAudioStatusChanged for a mute done before joining', async () => {
						await expect(audioStatus).toHaveCount(1, { timeout: 10_000 });
						await expect(audioStatus.first()).toContainText('"active":false');
						await expect(audioStatus.first()).toContainText(MeetEventOrigin.PARTICIPANT);
					});

					await joinAndReadToolbar(meet);

					await test.step('should mute the microphone sent before joining the room', async () => {
						await expectToolbarMicEnabled(page, integration, false, { timeout: 10_000 });
					});

					await test.step('should not repeat the prejoin state when the participant joins', async () => {
						await expectEvent(page, EmbeddedEventName.MEETING_JOINED);
						await expect(audioStatus).toHaveCount(1);
					});
				});

				test('should disable the camera sent before joining the room, repaint its prejoin button and report it', async ({
					page
				}) => {
					const { meet } = await openMeetingAtMediaSetup(page, roomId, { integration, role: 'moderator' });
					await expectPrejoinCameraEnabled(page, integration, true, { timeout: 10_000 });

					const videoStatus = eventLocator(page, EmbeddedEventName.MEDIA_VIDEO_STATUS_CHANGED);
					await expect(videoStatus).toHaveCount(0);

					await mediaToggleVideoCommand(page, false);

					await test.step('should repaint the prejoin camera button when disabled from outside', async () => {
						await expectPrejoinCameraEnabled(page, integration, false, { timeout: 10_000 });
					});

					await test.step('should emit mediaVideoStatusChanged for a camera disabled before joining', async () => {
						await expect(videoStatus).toHaveCount(1, { timeout: 10_000 });
						await expect(videoStatus.first()).toContainText('"active":false');
					});

					await joinAndReadToolbar(meet);

					await test.step('should disable the camera sent before joining the room', async () => {
						await expectToolbarCameraEnabled(page, integration, false, { timeout: 10_000 });
					});
				});

				test('should invert the microphone state when active is omitted before joining', async ({ page }) => {
					const { meet } = await openMeetingAtMediaSetup(page, roomId, { integration, role: 'moderator' });

					// An ODD number of toggles, all still in prejoin: a real toggle ends up flipped
					// from the start (active); a dropped/no-op command would leave it unchanged, so
					// this — unlike a round trip — can tell the two apart with a single join at the end.
					await mediaToggleAudioCommand(page);
					await expectPrejoinMicEnabled(page, integration, false, { timeout: 10_000 });
					await mediaToggleAudioCommand(page);
					await expectPrejoinMicEnabled(page, integration, true, { timeout: 10_000 });
					await mediaToggleAudioCommand(page);
					await joinAndReadToolbar(meet);

					await expectToolbarMicEnabled(page, integration, false, { timeout: 10_000 });
				});

				// The attribute only lowers the initial state (permissions still win, the control
				// stays live) — so the participant must be able to unmute from the prejoin screen and
				// have a later host toggle correctly mute them back, not just repeat "enable".
				test('should mute back a participant who unmuted from initial-audio-active=false, on a later omitted toggle', async ({
					page
				}) => {
					const { meet } = await openMeetingAtMediaSetup(page, roomId, {
						integration,
						role: 'moderator',
						initialAudioActive: false
					});

					await meet('#microphone-button').click(); // participant unmutes themselves
					// The device opens asynchronously: a toggle sent before it did would read the mic as OFF.
					await expectPrejoinMicEnabled(page, integration, true, { timeout: 10_000 });
					await mediaToggleAudioCommand(page); // host toggle: must read the mic as ON and mute it
					await joinAndReadToolbar(meet);

					await expectToolbarMicEnabled(page, integration, false, { timeout: 10_000 });
				});

				test('should turn the camera back off for a participant who unmuted from initial-video-active=false, on a later omitted toggle', async ({
					page
				}) => {
					const { meet } = await openMeetingAtMediaSetup(page, roomId, {
						integration,
						role: 'moderator',
						initialVideoActive: false
					});

					await meet('#camera-button').click();
					await expectPrejoinCameraEnabled(page, integration, true, { timeout: 10_000 });
					await mediaToggleVideoCommand(page);
					await joinAndReadToolbar(meet);

					await expectToolbarCameraEnabled(page, integration, false, { timeout: 10_000 });
				});
			});
		});

		// The btn-legacy-* testapp buttons exist since F4 but nothing exercised them
		// end-to-end until now: this closes that gap by pressing each deprecated
		// command name and asserting the same real behavior as its canonical twin.
		// The room streams to an RTMP ingress of the LiveKit deployment under test, the one sink the
		// egress can reach here; the stream key never comes back from the API.
		test.describe('BROADCAST Commands', () => {
			let broadcastRoomId: string;
			let sinkUrl: string;

			test.beforeEach(async () => {
				sinkUrl = await createRtmpSink(`commands-${integration}`);
				({ roomId: broadcastRoomId } = await createRoom({
					config: { broadcast: { enabled: true, destinations: [{ name: 'Sink', url: sinkUrl }] } }
				}));
				createdRoomIds.push(broadcastRoomId);
			});

			test('should start only the destinations named, and stop only the broadcast named', async ({ page }) => {
				const destinations = [
					{ name: 'Sink A', url: await createRtmpSink(`commands-a-${integration}`) },
					{ name: 'Sink B', url: await createRtmpSink(`commands-b-${integration}`) }
				];
				const { roomId } = await createRoom({ config: { broadcast: { enabled: true, destinations } } });
				createdRoomIds.push(roomId);
				await openMeeting(page, roomId, { integration, role: 'moderator' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);

				await broadcastStartToCommand(page, ['Sink B']);
				await expect(await expectEvent(page, EmbeddedEventName.BROADCAST_STARTED)).toContainText('Sink B');

				await broadcastStartCommand(page);
				const started = await expectEvent(page, EmbeddedEventName.BROADCAST_STARTED, { count: 2 });
				await expect(started.nth(1)).toContainText('Sink A');

				await broadcastStopCommand(page, 'Sink B');
				const ended = await expectEvent(page, EmbeddedEventName.BROADCAST_ENDED, { timeout: 30_000 });
				await expect(ended).toContainText('Sink B');

				await broadcastStopAllCommand(page);
				await expectEvent(page, EmbeddedEventName.BROADCAST_ENDED, { count: 2, timeout: 30_000 });
				await expect(ended.nth(1)).toContainText('Sink A');
			});

			test('should not start a broadcast for a speaker who lacks broadcastControl', async ({ page }) => {
				await openMeeting(page, broadcastRoomId, { integration, role: 'speaker' });
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED);

				await broadcastStartCommand(page);

				await page.waitForTimeout(3_000);
				await expect(eventLocator(page, EmbeddedEventName.BROADCAST_STARTED)).toHaveCount(0);
				await expect(meetLocator(page, integration, '#broadcast-tag')).toHaveCount(0);
			});
		});

		test.describe('Waiting participant commands', () => {
			const contexts: BrowserContext[] = [];
			let lockedRoomId: string;

			const createLockedRoom = async (options: MeetRoomOptions = {}): Promise<void> => {
				({ roomId: lockedRoomId } = await createRoom({
					...options,
					access: { lock: { enabled: true }, ...options.access }
				}));
				createdRoomIds.push(lockedRoomId);
			};

			/** Asks to join as `name` from a web component of its own browser context, closed after the test. */
			const waiter = async (browser: Browser, name: string): Promise<Page> => {
				const context = await browser.newContext();
				contexts.push(context);
				const waiterPage = await context.newPage();
				await askToJoin(waiterPage, lockedRoomId, { name });
				return waiterPage;
			};

			/** Who waits, by name, sorted: the list promises no order. */
			const waitingNames = async (): Promise<string[]> =>
				(await getWaitingParticipants(lockedRoomId)).participants
					.map(({ participantName }) => participantName)
					.sort();

			const identityOf = async (name: string): Promise<string> => {
				const { participants } = await getWaitingParticipants(lockedRoomId);
				return participants.find(({ participantName }) => participantName === name)!.participantIdentity;
			};

			const meetingNames = async (): Promise<string[]> =>
				(await listMeetingParticipants(lockedRoomId)).map(({ participantName }) => participantName).sort();
			const waitingStates = async (target: Page): Promise<MeetWaitingParticipantStatus[]> =>
				(
					await eventPayloads<{ status: MeetWaitingParticipantStatus }>(
						target,
						EmbeddedEventName.WAITING_PARTICIPANT_STATUS_CHANGED
					)
				).map(({ status }) => status);
			const expectRejected = (waiterPage: Page) =>
				expect(wcLocator(waiterPage, '#waiting-outcome-rejected')).toBeVisible({ timeout: 10_000 });

			test.afterEach(async () => {
				await Promise.all(contexts.splice(0).map((context) => context.close().catch(() => {})));
			});

			test('should admit with waitingParticipantAdmit the participant named', async ({ page, browser }) => {
				await createLockedRoom();
				await openMeeting(page, lockedRoomId, { integration, role: 'moderator', name: 'Host' });
				await waiter(browser, 'Zoe');
				await waiter(browser, 'Ana');

				await waitingParticipantAdmitCommand(page, await identityOf('Ana'));

				await expect.poll(waitingNames).toEqual(['Zoe']);
				await expect.poll(meetingNames, { timeout: 20_000 }).toEqual(['Ana', 'Host']);
			});

			test('should admit everyone waiting with waitingParticipantAdmitAll', async ({ page, browser }) => {
				await createLockedRoom({ config: { maxParticipants: 3 } });
				await openMeeting(page, lockedRoomId, { integration, role: 'moderator', name: 'Host' });
				await waiter(browser, 'Zoe');
				await waiter(browser, 'Ana');

				await waitingParticipantAdmitAllCommand(page);

				await expect.poll(waitingNames).toEqual([]);
				await expect.poll(meetingNames, { timeout: 20_000 }).toEqual(['Ana', 'Host', 'Zoe']);
			});

			test('should admit nobody with waitingParticipantAdmitAll when not everyone fits', async ({
				page,
				browser
			}) => {
				await createLockedRoom({ config: { maxParticipants: 2 } });
				await openMeeting(page, lockedRoomId, { integration, role: 'moderator', name: 'Host' });
				await waiter(browser, 'Zoe');
				await waiter(browser, 'Ana');

				await waitingParticipantAdmitAllCommand(page);

				await expect(
					meetLocator(
						page,
						integration,
						'.ov-notification[data-kind="waiting-participants-not-enough-places"]'
					)
				).toBeVisible({ timeout: 10_000 });
				expect(await waitingNames()).toEqual(['Ana', 'Zoe']);
				expect(await meetingNames()).toEqual(['Host']);
			});

			test('should reject with waitingParticipantReject the participant named', async ({ page, browser }) => {
				await createLockedRoom();
				await openMeeting(page, lockedRoomId, { integration, role: 'moderator' });
				await waiter(browser, 'Zoe');
				const ana = await waiter(browser, 'Ana');

				await waitingParticipantRejectCommand(page, await identityOf('Ana'));

				await expectRejected(ana);
				expect(await waitingNames()).toEqual(['Zoe']);
			});

			test('should reject everyone waiting with waitingParticipantRejectAll', async ({ page, browser }) => {
				await createLockedRoom();
				await openMeeting(page, lockedRoomId, { integration, role: 'moderator' });
				const zoe = await waiter(browser, 'Zoe');
				const ana = await waiter(browser, 'Ana');
				await expect
					.poll(
						async () =>
							(
								await eventPayloads<{ participants: unknown[] }>(
									page,
									EmbeddedEventName.WAITING_PARTICIPANT_LIST_UPDATED
								)
							).at(-1)?.participants.length,
						{ timeout: 10_000 }
					)
					.toBe(2);

				await waitingParticipantRejectAllCommand(page);

				await expectRejected(zoe);
				await expectRejected(ana);
				expect(await waitingNames()).toEqual([]);
			});

			test('should not decide on anyone when the caller lacks the waitingParticipantAdmin permission', async ({
				page,
				browser
			}) => {
				await createLockedRoom({ roles: { moderator: { permissions: { waitingParticipantAdmin: false } } } });
				await openMeeting(page, lockedRoomId, {
					integration,
					role: 'moderator',
					initialVideoActive: true
				});
				const zoe = await waiter(browser, 'Zoe');
				const zoeIdentity = await identityOf('Zoe');

				await waitingParticipantRejectCommand(page, zoeIdentity);
				await waitingParticipantAdmitAllCommand(page);
				// Commands run in order: once this one shows, the two before it were turned down.
				await mediaToggleVideoCommand(page, false);
				await expect(
					eventLocator(page, EmbeddedEventName.MEDIA_VIDEO_STATUS_CHANGED).filter({
						hasText: '"active":false'
					})
				).toHaveCount(1, { timeout: 10_000 });

				expect(await waitingNames()).toEqual(['Zoe']);
				await expect(wcLocator(zoe, '#waiting-screen')).toBeVisible();
				expect(await waitingStates(zoe)).toEqual([MeetWaitingParticipantStatus.WAITING]);
			});

			test('should stop waiting with meetingLeave, without meetingLeft', async ({ page }) => {
				await createLockedRoom();
				const { meet } = await askToJoin(page, lockedRoomId, { integration, name: 'Ben' });
				const ben = await identityOf('Ben');
				await expect.poll(() => waitingStates(page)).toEqual([MeetWaitingParticipantStatus.WAITING]);

				await leaveRoomCommand(page);

				await expect(meet('#waiting-outcome-left')).toBeVisible({ timeout: 10_000 });
				await expect
					.poll(() => waitingStates(page))
					.toEqual([MeetWaitingParticipantStatus.WAITING, MeetWaitingParticipantStatus.LEFT]);
				await expect.poll(waitingNames, { timeout: 5_000 }).toEqual([]);
				const left = await getWebhookFromStorage(
					page,
					lockedRoomId,
					MeetWebhookEventType.WAITING_PARTICIPANT_STATUS_CHANGED
				);
				expect(left.data).toMatchObject({
					status: MeetWaitingParticipantStatus.LEFT,
					origin: MeetEventOrigin.PARTICIPANT,
					participant: { participantIdentity: ben }
				});
				await expect(eventLocator(page, EmbeddedEventName.MEETING_LEFT)).toHaveCount(0);
			});

			if (integration === 'webcomponent') {
				test('should stop waiting with meetingLeave even when the host removes the element right after', async ({
					page
				}) => {
					await createLockedRoom();
					await askToJoin(page, lockedRoomId, { integration, name: 'Ben' });
					await expect.poll(() => waitingStates(page)).toEqual([MeetWaitingParticipantStatus.WAITING]);

					await leaveRoomCommand(page);
					await removeEmbeddedMeeting(page, integration);

					await expect.poll(waitingNames, { timeout: 5_000 }).toEqual([]);
					const left = await getWebhookFromStorage(
						page,
						lockedRoomId,
						MeetWebhookEventType.WAITING_PARTICIPANT_STATUS_CHANGED
					);
					expect(left.data).toMatchObject({
						status: MeetWaitingParticipantStatus.LEFT,
						origin: MeetEventOrigin.PARTICIPANT
					});
				});
			}

			test('should turn the camera off with mediaToggleVideo while waiting and join with it off', async ({
				page
			}) => {
				await createLockedRoom();
				await askToJoin(page, lockedRoomId, { integration, name: 'Ben', initialVideoActive: true });
				await expectPrejoinCameraEnabled(page, integration, true);

				await mediaToggleVideoCommand(page, false);
				await expectPrejoinCameraEnabled(page, integration, false);

				await decideOnWaitingParticipants(lockedRoomId, 'admit');
				await expectEvent(page, EmbeddedEventName.MEETING_JOINED, { timeout: 20_000 });
				await expectToolbarCameraEnabled(page, integration, false);
			});
		});

		test.describe('Deprecated Command Aliases', () => {
			test('should disconnect via the deprecated leaveRoom() alias', async ({ page }) => {
				await openMeeting(page, roomId, { integration, role: 'moderator' });
				await expectEvent(page, EmbeddedEventName.JOINED);

				await leaveRoomLegacyCommand(page);

				const left = await expectEvent(page, EmbeddedEventName.LEFT);
				await expect(left).toContainText(LeftEventReason.VOLUNTARY_LEAVE);
			});

			test('should end the meeting via the deprecated endMeeting() alias', async ({ page }) => {
				await openMeeting(page, roomId, { integration, role: 'moderator' });
				await expectEvent(page, EmbeddedEventName.JOINED);

				await endMeetingLegacyCommand(page);

				const left = await expectEvent(page, EmbeddedEventName.LEFT);
				expect(await eventPayloadField(left, 'reason')).toBe(LeftEventReason.MEETING_ENDED_BY_SELF);
			});

			test('should kick a participant via the deprecated kickParticipant() alias', async ({ page, browser }) => {
				await openMeeting(page, roomId, { integration, role: 'moderator' });
				await expectEvent(page, EmbeddedEventName.JOINED);

				const speakerContext = await browser.newContext();
				const speakerPage = await speakerContext.newPage();
				const speakerName = 'Speaker';
				await openMeeting(speakerPage, roomId, { role: 'speaker', name: speakerName });

				const speakerIdentity = await joinedParticipantIdentity(speakerPage);

				await expect(meetLocator(page, integration, '.OV_stream.remote')).toBeVisible({ timeout: 10_000 });

				await kickParticipantLegacyCommand(page, speakerIdentity);

				const speakerLeft = await expectEvent(speakerPage, EmbeddedEventName.LEFT);
				await expect(speakerLeft).toContainText(LeftEventReason.PARTICIPANT_KICKED);

				await speakerContext.close();
			});
		});
	});
}

// Not parametrized over INTEGRATIONS like the rest of this file: this is a lifecycle question
// specific to the webcomponent transport. Unmounting and remounting <openvidu-meet> on a host
// page keeps the same custom-element loader and the same root Angular injector alive across the
// two meetings — the iframe transport has no equivalent, since re-entering with it tears down and
// reloads the whole frame document.
test.describe('MEDIA_TOGGLE Commands After Remounting the WebComponent', () => {
	const integration = 'webcomponent';
	const createdRoomIds: string[] = [];
	let roomId: string;

	test.beforeEach(async () => {
		({ roomId } = await createRoom());
		createdRoomIds.push(roomId);
	});

	test.afterAll(async () => {
		await deleteRooms(createdRoomIds);
	});

	test('should disable the camera by setting active explicitly after a remount', async ({ page }) => {
		await openMeeting(page, roomId, { integration, role: 'moderator' });
		await leaveMeeting(page, { integration });

		await openMeeting(page, roomId, { integration, role: 'moderator' });
		await expectToolbarCameraEnabled(page, integration, true, { timeout: 10_000 });

		await mediaToggleVideoCommand(page, false);
		await expectToolbarCameraEnabled(page, integration, false, { timeout: 10_000 });
	});

	test('should invert the camera state when active is omitted after a remount', async ({ page }) => {
		await openMeeting(page, roomId, { integration, role: 'moderator' });
		await leaveMeeting(page, { integration });

		await openMeeting(page, roomId, { integration, role: 'moderator' });
		await expectToolbarCameraEnabled(page, integration, true, { timeout: 10_000 });

		await mediaToggleVideoCommand(page);
		await expectToolbarCameraEnabled(page, integration, false, { timeout: 10_000 });
	});
});
