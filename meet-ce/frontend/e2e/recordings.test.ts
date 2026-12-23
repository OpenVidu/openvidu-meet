import { MeetRecordingAutoStartMode, MeetRecordingStatus, MeetRoomMemberRole } from '@openvidu-meet/typings';
import { expect, test, type Page } from '@playwright/test';
import {
	listenFromModifiedClient,
	receivedDataChannelText,
	sendFromModifiedClient,
	toggleChatPanel,
	trackLiveKitConnection
} from './helpers/chat.helper';
import {
	createRoomAndGetAnonymousAccessUrl,
	createRoomMember,
	deleteRooms,
	getRoomRecordings,
	requestRecording,
	stopStartingRecording,
	updateRoomAccess
} from './helpers/meet-api.helper';
import { openMeeting } from './helpers/meeting-navigation.helper';
import { openRecording, toIndividualRecordingUrl } from './helpers/recordings-navigation.helper';
import {
	clickViewRecordingsButton,
	dismissRecordingNotice,
	expectNoContextMenuOnVideo,
	expectNoRecordingBadge,
	expectNoRecordingNotice,
	expectRecordingBadgeStarting,
	expectPublicRecordingUrlGenerated,
	expectRecordingBadgeVisible,
	expectRecordingDownloadOffered,
	expectRecordingNotice,
	expectRecordingViewShown,
	expectRoomRecordingsListShown,
	expectStartRecordingButtonVisible,
	expectStartRecordingDisabledForAutoStartRoom,
	expectStopRecordingButtonVisible,
	expectViewRecordingsButtonVisible,
	generatePublicRecordingUrl,
	openShareDialogFromRecordingView,
	recordRoom,
	startStopRecordingFromActivitiesPanel,
	startStopRecordingFromToolbar,
	stopRecordingIfActive,
	waitForRecordingStarted
} from './helpers/recordings.helper';

test.describe('Recordings E2E Tests', () => {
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
		await deleteRooms(createdRoomIds);
	});

	test('should start a recording from activities recording panel', async ({ page }) => {
		await openMeeting(page, accessUrl);

		await startStopRecordingFromActivitiesPanel(page, 'start');
		await waitForRecordingStarted(page);
		await expectStopRecordingButtonVisible(page);
		await expectRecordingBadgeVisible(page);
		await expectRecordingNotice(page, 'started');

		await startStopRecordingFromActivitiesPanel(page, 'stop');
		await expectRecordingNotice(page, 'stopped');
		await expectStartRecordingButtonVisible(page);
		await expectViewRecordingsButtonVisible(page);

		const newPage = await clickViewRecordingsButton(page);
		await expectRoomRecordingsListShown(newPage);
	});

	test('should start a recording from toolbar and open recording panel', async ({ page }) => {
		await openMeeting(page, accessUrl);

		await startStopRecordingFromToolbar(page);
		await waitForRecordingStarted(page);
		await expectStopRecordingButtonVisible(page);
		await expectRecordingBadgeVisible(page);
		await expectRecordingNotice(page, 'started');

		await startStopRecordingFromToolbar(page);
		await expectRecordingNotice(page, 'stopped');
		await expectStartRecordingButtonVisible(page);
		await expectViewRecordingsButtonVisible(page);

		const newPage = await clickViewRecordingsButton(page);
		await expectRoomRecordingsListShown(newPage);
	});

	test('should announce a finished recording in the chat and open it from its link', async ({ page }) => {
		test.setTimeout(120_000);
		await openMeeting(page, accessUrl);
		await startStopRecordingFromActivitiesPanel(page, 'start');
		await waitForRecordingStarted(page);
		await stopRecordingIfActive(page);

		await toggleChatPanel(page);
		const link = page.locator('.system-message a');
		await expect(link).toHaveCount(1, { timeout: 30_000 });

		const [recording] = await getRoomRecordings(roomId);
		expect(recording.status).toBe(MeetRecordingStatus.COMPLETE);

		const [viewPage] = await Promise.all([page.waitForEvent('popup'), link.click()]);
		await expect(viewPage).toHaveURL(new RegExp(`/recording/${recording.recordingId}`));
		await expectRecordingViewShown(viewPage);
		await expect
			.poll(() =>
				viewPage.locator('ov-recording-video-player video').evaluate((v: HTMLVideoElement) => v.readyState)
			)
			.toBeGreaterThanOrEqual(2);
	});

	test('should forward to nobody a recording update a participant publishes', async ({ browser }) => {
		const [listenerMember, forgerMember, viewerMember] = await Promise.all(
			['listener', 'forger', 'viewer'].map((name) =>
				createRoomMember(roomId, { name, baseRole: MeetRoomMemberRole.MODERATOR })
			)
		);
		const pages = await Promise.all([browser.newPage(), browser.newPage(), browser.newPage()]);
		const [listenerPage, forgerPage, viewerPage] = pages;

		try {
			const listenerLiveKit = trackLiveKitConnection(listenerPage);
			const forgerLiveKit = trackLiveKitConnection(forgerPage);
			await openMeeting(listenerPage, listenerMember.accessUrl);
			await openMeeting(forgerPage, forgerMember.accessUrl);
			await openMeeting(viewerPage, viewerMember.accessUrl);
			const listener = await listenFromModifiedClient(browser, await listenerLiveKit());
			pages.push(listener);
			const forged = JSON.stringify({
				roomId,
				recording: { recordingId: 'forged', roomId, roomName: roomId, status: MeetRecordingStatus.ACTIVE },
				timestamp: Date.now()
			});

			await sendFromModifiedClient(browser, await forgerLiveKit(), 'meet.all.recordingUpdated', forged, {
				asPacket: true
			});

			await listener.waitForTimeout(1_000);
			expect(await receivedDataChannelText(listener)).not.toContain('recordingUpdated');
			await expectNoRecordingBadge(viewerPage);
		} finally {
			await Promise.all(pages.map((page) => page.close()));
		}
	});

	test('should not let a participant start a recording in a room that records on its own', async ({ page }) => {
		const { room, accessUrl: autoStartUrl } = await createRoomAndGetAnonymousAccessUrl({
			config: {
				recording: { enabled: true, autoStart: MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS }
			}
		});
		createdRoomIds.push(room.roomId);

		await openMeeting(page, autoStartUrl);

		await expectStartRecordingDisabledForAutoStartRoom(page);
	});

	/**
	 * A room whose participants publish nothing keeps the composite recorder waiting for its first
	 * track, so the recording never starts on its own. The only way in is a participant that cannot
	 * publish: media permissions are denied here, and the fake media UI switch that grants them
	 * everywhere else is dropped for this block. The toolbar refuses to record such a room, so the
	 * recording is asked for over the API, the way a host application or an auto-start does.
	 */
	test.describe('a recording that has nothing to record', () => {
		/**
		 * Leaves the participant with no devices to publish, the way a browser does when the camera
		 * and microphone are denied or absent. The suite launches Chrome with fake media granted to
		 * everyone, so the refusal is installed in the page instead of in the browser.
		 */
		const denyMediaAccess = async (page: Page): Promise<void> => {
			await page.addInitScript(() => {
				navigator.mediaDevices.getUserMedia = () =>
					Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
			});
		};

		test('should announce that the recording is waiting for the room to publish something', async ({ page }) => {
			await denyMediaAccess(page);
			await openMeeting(page, accessUrl, { skipPrejoinMediaCheck: true });

			await requestRecording(roomId);

			await expectRecordingNotice(page, 'waiting-for-media');
			await expectRecordingBadgeStarting(page);

			const [recording] = await getRoomRecordings(roomId);
			expect(recording.status).toBe(MeetRecordingStatus.STARTING);
			expect(recording.startDate).toBeUndefined();

			// Once the recording gives up, what the notice promises cannot happen, so it goes away
			await stopStartingRecording(recording.recordingId);
			await expectNoRecordingNotice(page);
		});

		test('should let a moderator stop the recording while it waits, from the panel', async ({ page }) => {
			await denyMediaAccess(page);
			await openMeeting(page, accessUrl, { skipPrejoinMediaCheck: true });

			await requestRecording(roomId);

			await expectRecordingNotice(page, 'waiting-for-media');
			await startStopRecordingFromActivitiesPanel(page, 'stop');

			// Nothing was recorded, so the room is told nothing failed: the wait notice goes away
			// and the panel offers to start again
			await expectNoRecordingNotice(page);
			await expectStartRecordingButtonVisible(page);
			await expect
				.poll(async () => (await getRoomRecordings(roomId))[0]?.status)
				.toBe(MeetRecordingStatus.ABORTED);
		});

		test('should let a participant close the notice', async ({ page }) => {
			await denyMediaAccess(page);
			await openMeeting(page, accessUrl, { skipPrejoinMediaCheck: true });

			await requestRecording(roomId);

			await expectRecordingNotice(page, 'waiting-for-media');
			await dismissRecordingNotice(page);
			await expectNoRecordingNotice(page);

			const [recording] = await getRoomRecordings(roomId);
			await stopStartingRecording(recording.recordingId);
		});
	});

	test.describe('a recording link', () => {
		let linkRoomId: string;
		let linkAccessUrl: string;
		let recordingId: string;

		test.beforeAll(async ({ browser }) => {
			test.setTimeout(240_000);
			const { room, accessUrl: url } = await createRoomAndGetAnonymousAccessUrl();
			linkRoomId = room.roomId;
			linkAccessUrl = url;
			createdRoomIds.push(linkRoomId);
			recordingId = (await recordRoom(browser, linkRoomId)).recordingId;
		});

		test('shared by a member allowed to play but not to download only plays', async ({ browser, page }) => {
			const member = await createRoomMember(linkRoomId, {
				name: 'Play Only',
				baseRole: MeetRoomMemberRole.SPEAKER,
				customPermissions: { recordingPlay: true, recordingDownload: false }
			});

			await openRecording(page, toIndividualRecordingUrl(member.accessUrl, recordingId));
			await expectRecordingViewShown(page);
			await expectRecordingDownloadOffered(page, false);
			await openShareDialogFromRecordingView(page);
			await generatePublicRecordingUrl(page);
			await expectPublicRecordingUrlGenerated(page);
			const link = await page.locator('ov-share-recording-dialog .url-input').inputValue();

			const visitorContext = await browser.newContext();

			try {
				const visitorPage = await visitorContext.newPage();
				await openRecording(visitorPage, link);
				await expectRecordingViewShown(visitorPage);
				await expectRecordingDownloadOffered(visitorPage, false);
				await expectNoContextMenuOnVideo(visitorPage);
			} finally {
				await visitorContext.close();
			}
		});

		test('shared in a room without anonymous recording access is offered to OpenVidu Meet users only', async ({
			page
		}) => {
			const member = await createRoomMember(linkRoomId, {
				name: 'Sharer',
				baseRole: MeetRoomMemberRole.MODERATOR
			});
			await updateRoomAccess(linkRoomId, { anonymous: { recording: { enabled: false } } });

			try {
				await openRecording(page, toIndividualRecordingUrl(member.accessUrl, recordingId));
				await expectRecordingViewShown(page);
				await openShareDialogFromRecordingView(page);

				const dialog = page.locator('ov-share-recording-dialog');
				await expect(dialog.locator('mat-radio-button[value="public"] input')).toBeDisabled();
				await expect(dialog.locator('mat-radio-button[value="private"]')).not.toHaveClass(
					/mat-mdc-radio-disabled/
				);
				await expect(dialog.locator('mat-radio-button[value="private"] input')).toBeChecked();
			} finally {
				await updateRoomAccess(linkRoomId, { anonymous: { recording: { enabled: true } } });
			}
		});

		test('shared by a moderator also downloads', async ({ browser, page }) => {
			await openRecording(page, toIndividualRecordingUrl(linkAccessUrl, recordingId));
			await expectRecordingViewShown(page);
			await expectRecordingDownloadOffered(page, true);
			await openShareDialogFromRecordingView(page);
			await generatePublicRecordingUrl(page);
			await expectPublicRecordingUrlGenerated(page);
			const link = await page.locator('ov-share-recording-dialog .url-input').inputValue();

			const visitorContext = await browser.newContext();

			try {
				const visitorPage = await visitorContext.newPage();
				await openRecording(visitorPage, link);
				await expectRecordingViewShown(visitorPage);
				await expectRecordingDownloadOffered(visitorPage, true);
			} finally {
				await visitorContext.close();
			}
		});
	});
});
