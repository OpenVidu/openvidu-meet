import { afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { SpiedFunction } from 'jest-mock';
import { EgressInfo, EgressStatus } from 'livekit-server-sdk';
import ms, { type StringValue } from 'ms';
import { container } from '../../../../src/config/dependency-injector.config.js';
import { MeetLock } from '../../../../src/helpers/redis.helper.js';
import { LiveKitService } from '../../../../src/services/livekit.service.js';
import { MutexService } from '../../../../src/services/mutex.service.js';
import { RecordingScheduledTasksService } from '../../../../src/services/recording-scheduled-tasks.service.js';
import { RedisService } from '../../../../src/services/redis.service.js';
import { startTestServer } from '../../../helpers/request-helpers.js';

describe('Orphaned Active Recording Locks GC Tests', () => {
	const LOCK_TTL = ms('1m');
	const heldRooms: string[] = [];
	let recordingTaskScheduler: RecordingScheduledTasksService;
	let mutexService: MutexService;
	let redisService: RedisService;
	let getInProgressEgressMock: SpiedFunction<(roomName?: string) => Promise<EgressInfo[]>>;

	beforeAll(async () => {
		await startTestServer();
		recordingTaskScheduler = container.get(RecordingScheduledTasksService);
		mutexService = container.get(MutexService);
		redisService = container.get(RedisService);
		getInProgressEgressMock = jest.spyOn(container.get(LiveKitService), 'getInProgressRecordingsEgress');
	});

	afterEach(async () => {
		getInProgressEgressMock.mockReset();
		await Promise.all(
			heldRooms.splice(0).map(async (roomId) => {
				const lock = await mutexService.getRegistryEntry(MeetLock.getRecordingActiveLock(roomId));

				if (lock) await mutexService.releaseWithRegistry(lock);
			})
		);
	});

	const holdRoom = async (name: string, age: StringValue): Promise<string> => {
		const roomId = `${name}-${Date.now()}`;
		const lock = await mutexService.acquireWithRegistry(MeetLock.getRecordingActiveLock(roomId), LOCK_TTL);
		const { registryKey, data } = lock!;
		await redisService.set(registryKey, JSON.stringify({ ...data, createdAt: Date.now() - ms(age) }), LOCK_TTL);
		heldRooms.push(roomId);
		return roomId;
	};

	const isHeld = (roomId: string) => mutexService.lockExists(MeetLock.getRecordingActiveLock(roomId));

	const runGC = () => recordingTaskScheduler['performActiveRecordingLocksGC']();

	it('should release the lock of a room with no in-progress recording egress', async () => {
		const roomId = await holdRoom('orphaned', '5m');
		getInProgressEgressMock.mockResolvedValue([]);

		await runGC();

		expect(getInProgressEgressMock).toHaveBeenCalledWith(roomId);
		expect(await isHeld(roomId)).toBe(false);
	});

	it('should keep a lock that is too recent', async () => {
		const roomId = await holdRoom('recent', '20s');
		getInProgressEgressMock.mockResolvedValue([]);

		await runGC();

		expect(await isHeld(roomId)).toBe(true);
	});

	it('should keep the lock while a recording egress is in progress, even with nobody publishing', async () => {
		const roomId = await holdRoom('starting', '5m');
		getInProgressEgressMock.mockResolvedValue([
			new EgressInfo({
				egressId: 'EG_starting',
				roomName: roomId,
				status: EgressStatus.EGRESS_STARTING,
				fileResults: [{ filename: `${roomId}--uid.mp4` }]
			})
		]);

		await runGC();

		expect(await isHeld(roomId)).toBe(true);
	});

	it('should keep the lock of a room whose egresses cannot be listed and still process the other rooms', async () => {
		const unknownRoomId = await holdRoom('unknown', '5m');
		const orphanedRoomId = await holdRoom('orphaned', '5m');
		getInProgressEgressMock.mockImplementation(async (roomId) => {
			if (roomId === unknownRoomId) throw new Error('Failed to list egress');

			return [];
		});

		await runGC();

		expect(await isHeld(unknownRoomId)).toBe(true);
		expect(await isHeld(orphanedRoomId)).toBe(false);
	});

	it('should not throw when the locks cannot be listed', async () => {
		const getRegistryLocksByPrefixMock = jest
			.spyOn(mutexService, 'getRegistryLocksByPrefix')
			.mockRejectedValueOnce(new Error('Failed to retrieve locks'));

		await expect(runGC()).resolves.toBeUndefined();

		expect(getRegistryLocksByPrefixMock).toHaveBeenCalled();
	});
});
