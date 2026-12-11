import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { MeetingEndAction, MeetRoomStatus, MeetWebhookEventType } from '@openvidu-meet/typings';
import type { Room } from 'livekit-server-sdk';
import { container } from '../../../../src/config/dependency-injector.config.js';
import { RoomRepository } from '../../../../src/repositories/room.repository.js';
import { LivekitWebhookService } from '../../../../src/services/livekit-webhook.service.js';
import { LiveKitService } from '../../../../src/services/livekit.service.js';
import { RoomService } from '../../../../src/services/room.service.js';
import {
	createRoom,
	createWebhook,
	deleteAllRooms,
	deleteAllWebhooks,
	getRoom,
	startTestServer
} from '../../../helpers/request-helpers.js';
import { startWebhookServer, stopWebhookServer } from '../../../helpers/test-scenarios.js';
import { ReceivedWebhook, waitForWebhookCount } from '../../../helpers/wait-helpers.js';

/**
 * The media server does not promise that the end of a meeting reaches Meet before the start of the next one,
 * nor before its own start. Each test replays the webhooks of a real LiveKit room in the order that breaks a
 * room that knows only its status. The deployment's own backend also receives the real ones, so every
 * assertion holds whichever of the two processes handles an event first.
 */
describe('Meetings of a room that follow each other closely', () => {
	let receivedWebhooks: ReceivedWebhook[] = [];
	let webhookUrl: string;
	let livekitService: LiveKitService;
	let livekitWebhookService: LivekitWebhookService;
	let roomRepository: RoomRepository;
	let roomService: RoomService;

	const meetingOf = (roomId: string, sid: string) => ({ name: roomId, sid }) as unknown as Room;

	const countOf = (roomId: string, event: MeetWebhookEventType) =>
		receivedWebhooks.filter((w) => w.body.event === event && (w.body.data as { roomId: string }).roomId === roomId)
			.length;

	const waitForCount = (roomId: string, event: MeetWebhookEventType, count: number) =>
		waitForWebhookCount(
			receivedWebhooks,
			(w) => w.body.event === event && (w.body.data as { roomId: string }).roomId === roomId,
			count,
			{ errorMessage: `Expected ${count} '${event}' webhooks of room '${roomId}'` }
		);

	/** Meeting A of a room starts while the media server still lists it, as it did when its start was processed. */
	const startMeetingA = async (roomId: string) => {
		jest.spyOn(livekitService, 'findRoom').mockResolvedValueOnce(meetingOf(roomId, 'RM_A'));
		await livekitWebhookService.handleRoomStarted(meetingOf(roomId, 'RM_A'));
		jest.restoreAllMocks();
	};

	beforeAll(async () => {
		await startTestServer();
		livekitService = container.get(LiveKitService);
		livekitWebhookService = container.get(LivekitWebhookService);
		roomRepository = container.get(RoomRepository);
		roomService = container.get(RoomService);
		webhookUrl = await startWebhookServer((req) => {
			receivedWebhooks.push({ headers: req.headers, body: req.body, rawBody: req.rawBody });
		});
	});

	beforeEach(async () => {
		receivedWebhooks = [];
		await deleteAllWebhooks();
		await createWebhook({ url: webhookUrl });
	});

	afterEach(async () => {
		jest.restoreAllMocks();
		await deleteAllRooms();
	});

	afterAll(async () => {
		await stopWebhookServer();
		await deleteAllWebhooks();
	});

	it('ends the previous meeting and starts the next one when the start is processed before the end', async () => {
		const { roomId } = await createRoom({ roomName: 'order-start-before-end' });
		await startMeetingA(roomId);
		const meetingB = await roomService.createLivekitRoom(roomId);

		await livekitWebhookService.handleRoomStarted(meetingB);
		await livekitWebhookService.handleRoomFinished(meetingOf(roomId, 'RM_A'));

		const response = await getRoom(roomId);
		expect(response.body.status).toBe(MeetRoomStatus.ACTIVE_MEETING);
		expect(response.body).not.toHaveProperty('meetingId');

		await livekitService.deleteRoom(roomId);
		await livekitWebhookService.handleRoomFinished(meetingB);

		await waitForCount(roomId, MeetWebhookEventType.MEETING_STARTED, 2);
		await waitForCount(roomId, MeetWebhookEventType.MEETING_ENDED, 2);
		expect(countOf(roomId, MeetWebhookEventType.MEETING_STARTED)).toBe(2);
		expect(countOf(roomId, MeetWebhookEventType.MEETING_ENDED)).toBe(2);
		expect((await getRoom(roomId)).body.status).toBe(MeetRoomStatus.OPEN);
		const started = receivedWebhooks.find((w) => w.body.event === MeetWebhookEventType.MEETING_STARTED)!;
		expect(started.body.data).not.toHaveProperty('meetingId');
	});

	it('settles at once a meeting whose end was processed before its start', async () => {
		const { roomId } = await createRoom({ roomName: 'order-end-before-start' });
		const meeting = await roomService.createLivekitRoom(roomId);
		await livekitService.deleteRoom(roomId);

		await livekitWebhookService.handleRoomFinished(meeting);
		await livekitWebhookService.handleRoomStarted(meeting);

		await waitForCount(roomId, MeetWebhookEventType.MEETING_STARTED, 1);
		await waitForCount(roomId, MeetWebhookEventType.MEETING_ENDED, 1);
		expect(countOf(roomId, MeetWebhookEventType.MEETING_STARTED)).toBe(1);
		expect(countOf(roomId, MeetWebhookEventType.MEETING_ENDED)).toBe(1);
		expect((await getRoom(roomId)).body.status).toBe(MeetRoomStatus.OPEN);
	});

	it('closes the room and ends the next meeting at once when the previous one ends with a close', async () => {
		const { roomId } = await createRoom({ roomName: 'order-close' });
		await startMeetingA(roomId);
		await roomRepository.scheduleMeetingEndAction(roomId, MeetingEndAction.CLOSE);
		const meetingB = await roomService.createLivekitRoom(roomId);

		await livekitWebhookService.handleRoomStarted(meetingB);

		await waitForCount(roomId, MeetWebhookEventType.MEETING_ENDED, 1);
		expect((await getRoom(roomId)).body.status).toBe(MeetRoomStatus.CLOSED);
		expect(await livekitService.roomExists(roomId)).toBe(false);
		expect(countOf(roomId, MeetWebhookEventType.MEETING_STARTED)).toBe(1);
		expect(countOf(roomId, MeetWebhookEventType.MEETING_ENDED)).toBe(1);
	});

	it('deletes the room and ends the next meeting at once when the previous one ends with a deletion', async () => {
		const { roomId } = await createRoom({ roomName: 'order-delete' });
		await startMeetingA(roomId);
		await roomRepository.scheduleMeetingEndAction(roomId, MeetingEndAction.DELETE);
		const meetingB = await roomService.createLivekitRoom(roomId);

		await livekitWebhookService.handleRoomStarted(meetingB);

		await waitForCount(roomId, MeetWebhookEventType.MEETING_ENDED, 1);
		expect((await getRoom(roomId)).status).toBe(404);
		expect(await livekitService.roomExists(roomId)).toBe(false);
		expect(countOf(roomId, MeetWebhookEventType.MEETING_STARTED)).toBe(1);
		expect(countOf(roomId, MeetWebhookEventType.MEETING_ENDED)).toBe(1);
	});
});
