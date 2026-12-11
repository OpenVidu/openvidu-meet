import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { MeetingEndAction, MeetRoomStatus } from '@openvidu-meet/typings';
import { container } from '../../../../src/config/dependency-injector.config.js';
import { RoomRepository } from '../../../../src/repositories/room.repository.js';
import { createRoom, deleteAllRooms, getRoom, startTestServer } from '../../../helpers/request-helpers.js';

describe('Meeting identity of a room', () => {
	let roomRepository: RoomRepository;
	const roomIds: string[] = [];

	const createActiveRoom = async (roomName: string, meetingId?: string) => {
		const { roomId } = await createRoom({ roomName });
		roomIds.push(roomId);

		if (meetingId) {
			await roomRepository.activateMeeting(roomId, meetingId);
		} else {
			await roomRepository.updatePartial(roomId, { status: MeetRoomStatus.ACTIVE_MEETING });
		}

		return roomId;
	};

	beforeAll(async () => {
		await startTestServer();
		roomRepository = container.get(RoomRepository);
	});

	afterAll(async () => {
		await Promise.all(roomIds.map((roomId) => roomRepository.finishMeeting(roomId)));
		await deleteAllRooms();
	});

	it('records the meeting a room starts without exposing it in any response', async () => {
		const roomId = await createActiveRoom('identity-hidden', 'RM_A');

		expect(await roomRepository.findMeetingState(roomId)).toEqual({
			status: MeetRoomStatus.ACTIVE_MEETING,
			meetingId: 'RM_A'
		});
		const response = await getRoom(roomId);
		expect(response.status).toBe(200);
		expect(response.body.status).toBe(MeetRoomStatus.ACTIVE_MEETING);
		expect(response.body).not.toHaveProperty('meetingId');
		expect(await roomRepository.findByRoomId(roomId)).not.toHaveProperty('meetingId');
	});

	it('claims nothing and returns for the end of a meeting the room does not record', async () => {
		const roomId = await createActiveRoom('identity-other-end', 'RM_B');
		await roomRepository.scheduleMeetingEndAction(roomId, MeetingEndAction.DELETE);

		expect(await roomRepository.finishMeeting(roomId, 'RM_A')).toBeNull();

		expect(await roomRepository.findMeetingState(roomId)).toEqual({
			status: MeetRoomStatus.ACTIVE_MEETING,
			meetingId: 'RM_B'
		});
	});

	it('claims the end of the recorded meeting once under two concurrent calls, and keeps its id', async () => {
		const roomId = await createActiveRoom('identity-concurrent-end', 'RM_A');

		const ends = await Promise.all([
			roomRepository.finishMeeting(roomId, 'RM_A'),
			roomRepository.finishMeeting(roomId, 'RM_A')
		]);

		expect(ends.filter((room) => room !== null)).toHaveLength(1);
		expect(await roomRepository.findMeetingState(roomId)).toEqual({
			status: MeetRoomStatus.OPEN,
			meetingId: 'RM_A'
		});
	});

	it('activates nothing for the meeting the room last ran, and starts the next one', async () => {
		const roomId = await createActiveRoom('identity-last-meeting', 'RM_A');
		await roomRepository.finishMeeting(roomId, 'RM_A');

		expect(await roomRepository.activateMeeting(roomId, 'RM_A')).toBeNull();
		expect((await roomRepository.findMeetingState(roomId))?.status).toBe(MeetRoomStatus.OPEN);

		expect(await roomRepository.activateMeeting(roomId, 'RM_B')).not.toBeNull();
		expect(await roomRepository.findMeetingState(roomId)).toEqual({
			status: MeetRoomStatus.ACTIVE_MEETING,
			meetingId: 'RM_B'
		});
	});

	it('activates the room for one of two concurrent starts of the same meeting', async () => {
		const { roomId } = await createRoom({ roomName: 'identity-concurrent-start' });
		roomIds.push(roomId);

		const starts = await Promise.all([
			roomRepository.activateMeeting(roomId, 'RM_A'),
			roomRepository.activateMeeting(roomId, 'RM_A')
		]);

		expect(starts.filter((room) => room !== null)).toHaveLength(1);
		expect(await roomRepository.findMeetingState(roomId)).toEqual({
			status: MeetRoomStatus.ACTIVE_MEETING,
			meetingId: 'RM_A'
		});
	});

	it('ends by status a room that was activated without an id, whichever meeting the end names', async () => {
		const roomId = await createActiveRoom('identity-without-id');

		expect(await roomRepository.finishMeeting(roomId, 'RM_X')).not.toBeNull();

		expect((await roomRepository.findMeetingState(roomId))?.status).toBe(MeetRoomStatus.OPEN);
	});

	it('claims by status the end that names no meeting', async () => {
		const roomId = await createActiveRoom('identity-end-without-id', 'RM_A');

		expect(await roomRepository.finishMeeting(roomId)).not.toBeNull();

		expect((await roomRepository.findMeetingState(roomId))?.status).toBe(MeetRoomStatus.OPEN);
	});
});
