import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ParticipantInfo_Kind } from '@livekit/protocol';
import { MeetEventOrigin, MeetParticipantAttribute } from '@openvidu-meet/typings';
import type { ParticipantInfo, Room } from 'livekit-server-sdk';
import { errorRoomNotFound } from '../../../src/models/error.model.js';
import type { BroadcastService } from '../../../src/services/broadcast.service.js';
import type { FrontendEventService } from '../../../src/services/frontend-event.service.js';
import type { LiveKitService } from '../../../src/services/livekit.service.js';
import type { LoggerService } from '../../../src/services/logger.service.js';
import { MeetingService } from '../../../src/services/meeting.service.js';
import type { MutexService } from '../../../src/services/mutex.service.js';
import type { ParticipantTokenRevocationService } from '../../../src/services/participant-token-revocation.service.js';
import type { RecordingService } from '../../../src/services/recording.service.js';
import type { RequestSessionService } from '../../../src/services/request-session.service.js';
import type { RoomService } from '../../../src/services/room.service.js';
import type { WaitingParticipantService } from '../../../src/services/waiting-participants/waiting-participant.service.js';
import type { WebhookDispatcherService } from '../../../src/services/webhook-dispatcher.service.js';

const ROOM_ID = 'room-abc';
const OWN = 'own-1';
const OTHER = 'other-1';

const participant = (identity: string, raisedAt?: number, kind = ParticipantInfo_Kind.STANDARD) =>
	({
		identity,
		name: identity,
		kind,
		attributes: raisedAt ? { [MeetParticipantAttribute.HAND_RAISE_DATE]: String(raisedAt) } : {},
		tracks: [],
		metadata: '{}'
	}) as unknown as ParticipantInfo;

describe('MeetingService hand', () => {
	let participants: Map<string, ParticipantInfo>;
	let livekit: {
		getParticipant: jest.Mock<(roomId: string, identity: string) => Promise<ParticipantInfo>>;
		listRoomParticipants: jest.Mock<(roomId: string) => Promise<ParticipantInfo[]>>;
		updateParticipant: jest.Mock<(roomId: string, identity: string, o: any) => Promise<ParticipantInfo>>;
		getRoom: jest.Mock<(roomId: string) => Promise<Room>>;
	};
	let mutex: { withRetryLock: jest.Mock<(key: string, ttl: number, cb: () => Promise<unknown>) => Promise<unknown>> };
	let webhook: { sendParticipantHandChangedWebhook: jest.Mock<(payload: any) => void> };
	let roomService: { getRequestRoom: jest.Mock<(roomId: string, fields: string[]) => Promise<any>> };
	let warn: jest.Mock;
	let identityOfCaller: string;
	let service: MeetingService;

	beforeEach(() => {
		identityOfCaller = OWN;
		participants = new Map();
		livekit = {
			getParticipant: jest.fn(async (_r, id) => participants.get(id)!),
			listRoomParticipants: jest.fn(async () => [...participants.values()]),
			updateParticipant: jest.fn(async (_r, id, o) => {
				const updated = { ...participants.get(id)!, attributes: o.attributes } as ParticipantInfo;
				participants.set(id, updated);
				return updated;
			}),
			getRoom: jest.fn(async () => ({ name: ROOM_ID }) as Room)
		};
		mutex = { withRetryLock: jest.fn(async (_k, _t, cb) => cb()) };
		webhook = { sendParticipantHandChangedWebhook: jest.fn() };
		roomService = {
			getRequestRoom: jest.fn(async () => ({ roomName: 'Room', config: { raiseHand: { enabled: true } } }))
		};
		warn = jest.fn();
		service = new MeetingService(
			{ warn, debug: () => {}, info: () => {} } as unknown as LoggerService,
			livekit as unknown as LiveKitService,
			roomService as unknown as RoomService,
			{} as unknown as FrontendEventService,
			{ getParticipantIdentity: () => identityOfCaller } as unknown as RequestSessionService,
			webhook as unknown as WebhookDispatcherService,
			mutex as unknown as MutexService,
			{} as unknown as BroadcastService,
			{} as unknown as RecordingService,
			{} as unknown as ParticipantTokenRevocationService,
			{} as unknown as WaitingParticipantService
		);
	});

	it('answers 409 and writes nothing when the hand lock stays busy', async () => {
		participants.set(OWN, participant(OWN));
		mutex.withRetryLock.mockResolvedValue(null);

		await expect(service.updateParticipantHand(ROOM_ID, OWN, true)).rejects.toMatchObject({ statusCode: 409 });
		expect(livekit.updateParticipant).not.toHaveBeenCalled();
		expect(webhook.sendParticipantHandChangedWebhook).not.toHaveBeenCalled();
	});

	it('keeps the original raise date and sends no webhook on a repeated raise', async () => {
		participants.set(OWN, participant(OWN, 1000));

		await service.updateParticipantHand(ROOM_ID, OWN, true);

		expect(livekit.updateParticipant).not.toHaveBeenCalled();
		expect(webhook.sendParticipantHandChangedWebhook).not.toHaveBeenCalled();
	});

	it('lets a participant lower their own hand when the feature is disabled', async () => {
		participants.set(OWN, participant(OWN, 1000));
		roomService.getRequestRoom.mockImplementation(async (_r, fields) => {
			if (fields.includes('config')) throw new Error('config must not be read when lowering');
			return { roomName: 'Room' };
		});

		await service.updateParticipantHand(ROOM_ID, OWN, false);

		expect(webhook.sendParticipantHandChangedWebhook).toHaveBeenCalledTimes(1);
		expect(webhook.sendParticipantHandChangedWebhook.mock.calls[0][0]).toMatchObject({
			origin: MeetEventOrigin.PARTICIPANT
		});
	});

	it('answers 404 for a missing meeting before the 409 of raising someone else hand', async () => {
		livekit.getRoom.mockRejectedValue(errorRoomNotFound(ROOM_ID));

		await expect(service.updateParticipantHand(ROOM_ID, OTHER, true)).rejects.toMatchObject({ statusCode: 404 });
	});

	it('lowers every standard hand as moderator, one webhook each, and skips lowered and internal ones', async () => {
		participants.set('a', participant('a', 1000));
		participants.set('b', participant('b', 2000));
		participants.set('c', participant('c'));
		participants.set('agent', participant('agent', 3000, ParticipantInfo_Kind.AGENT));

		await service.lowerAllHands(ROOM_ID);

		expect(webhook.sendParticipantHandChangedWebhook).toHaveBeenCalledTimes(2);
		for (const [payload] of webhook.sendParticipantHandChangedWebhook.mock.calls) {
			expect(payload.origin).toBe(MeetEventOrigin.MODERATOR);
		}
		expect(livekit.updateParticipant.mock.calls.map(([, id]) => id).sort()).toEqual(['a', 'b']);
		expect(
			livekit.updateParticipant.mock.calls.every(
				([, , o]) => o.attributes[MeetParticipantAttribute.HAND_LOWERED_BY] === MeetEventOrigin.MODERATOR
			)
		).toBe(true);
	});

	it('answers the meeting-scoped 404 to lowering every hand of a room with no active meeting', async () => {
		livekit.getRoom.mockRejectedValue(errorRoomNotFound(ROOM_ID));

		await expect(service.lowerAllHands(ROOM_ID)).rejects.toMatchObject({
			statusCode: 404,
			message: `Room '${ROOM_ID}' has no active meeting`
		});
	});

	it('still lowers the other hands when one of them fails, warning instead of throwing', async () => {
		participants.set('a', participant('a', 1000));
		participants.set('b', participant('b', 2000));
		livekit.getParticipant.mockImplementation(async (_r, id) => {
			if (id === 'a') throw new Error('gone');
			return participants.get(id)!;
		});

		await expect(service.lowerAllHands(ROOM_ID)).resolves.toBeUndefined();
		expect(webhook.sendParticipantHandChangedWebhook).toHaveBeenCalledTimes(1);
		expect(warn).toHaveBeenCalled();
	});

	describe('when the room cannot be read', () => {
		const roomReadFailsOnce = () => {
			let failed = false;
			roomService.getRequestRoom.mockImplementation(async (_r, fields) => {
				if (!failed && fields.includes('roomName')) {
					failed = true;
					throw new Error('MongoDB is unreachable');
				}

				return { roomName: 'Room', config: { raiseHand: { enabled: true } } };
			});
		};

		it('reports a lowered hand once when the client retries the request', async () => {
			participants.set(OWN, participant(OWN, 1000));
			roomReadFailsOnce();

			await expect(service.updateParticipantHand(ROOM_ID, OWN, false)).rejects.toThrow();
			await service.updateParticipantHand(ROOM_ID, OWN, false);

			expect(webhook.sendParticipantHandChangedWebhook).toHaveBeenCalledTimes(1);
		});

		it('sends one webhook for every hand lowerAllHands lowers', async () => {
			participants.set('a', participant('a', 1000));
			participants.set('b', participant('b', 2000));
			roomReadFailsOnce();

			await service.lowerAllHands(ROOM_ID);

			const lowered = [...participants.values()].filter(
				(p) => !p.attributes[MeetParticipantAttribute.HAND_RAISE_DATE]
			);
			expect(webhook.sendParticipantHandChangedWebhook).toHaveBeenCalledTimes(lowered.length);
		});
	});
});
