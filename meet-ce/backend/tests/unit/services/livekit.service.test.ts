import { describe, expect, it, jest } from '@jest/globals';
import { ParticipantInfo_Kind } from '@livekit/protocol';
import { MEET_CHAT_SAVER_IDENTITY } from '@openvidu-meet/typings';
import type { EgressInfo } from 'livekit-server-sdk';
import { StartEgressRequest, TwirpError } from 'livekit-server-sdk';
import type { OpenViduMeetError } from '../../../src/models/error.model.js';
import { errorLivekitNotAvailable } from '../../../src/models/error.model.js';
import { LiveKitService } from '../../../src/services/livekit.service.js';
import type { LoggerService } from '../../../src/services/logger.service.js';

const logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {}, verbose: () => {} };
const egress = { egressId: 'EG_1' } as EgressInfo;
const twirp = (status: number) => Object.assign(new Error(`twirp error ${status}`), { status, code: 'unknown' });
const timeout = () => new DOMException('The operation was aborted due to timeout', 'TimeoutError');
const request = new StartEgressRequest({ roomName: 'room-1' });

/** A LiveKitService whose egress client answers every call with the egress, or fails with the given error. */
const answering = (failure?: unknown) => {
	const service = new LiveKitService(logger as unknown as LoggerService);
	const answer = async () => {
		if (failure) throw failure;

		return egress;
	};
	(service as unknown as { lk: unknown }).lk = {
		egress: { updateStream: answer, startEgress: answer }
	};
	return service;
};

const outcome = (call: Promise<unknown>) =>
	call.then(
		(value) => value ?? 'nothing',
		(error: OpenViduMeetError) => `${error.statusCode} ${error.message}`
	);

/**
 * LiveKit answers 503 when no egress service takes a call to an egress, and for a start only after
 * this client gave up waiting; an egress that ended answers 404 or 412. What Meet answers its own
 * callers, and whether it takes an egress for lost, rests on telling those apart.
 */
describe('LiveKitService calls to an egress', () => {
	it('answers 503 for a start no egress service takes, whether LiveKit says so or the call times out', async () => {
		const start = (failure?: unknown) => outcome(answering(failure).startEgress(request));

		expect(await start()).toBe(egress);
		expect(await start(twirp(503))).toBe('503 No egress service is available');
		expect(await start(timeout())).toBe('503 No egress service is available');
		expect(await start(twirp(500))).toMatch(/^500 /);
	});

	it('answers 422 for a start whose options the egress cannot use', async () => {
		const invalid = Object.assign(new Error('request has missing or invalid field: width'), {
			status: 400,
			code: 'invalid_argument'
		});

		expect(await outcome(answering(invalid).startEgress(request))).toBe(
			'422 The media server refused the egress options as invalid'
		);
	});

	it('keeps a stream key out of the log and the answer of a failed call', async () => {
		const key = 'live_123456_SeCrEtKeY';
		const echoing = Object.assign(new Error(`invalid url rtmp://live.example.com/app/${key}`), {
			status: 400,
			code: 'invalid_argument'
		});
		const errorLog = jest.spyOn(logger, 'error');

		const start = await outcome(answering(echoing).startEgress(request));
		const update = await outcome(answering(echoing).updateStream('EG_1', ['url'], []));

		const logged = (errorLog.mock.calls.flat() as unknown[]).map((arg) =>
			arg instanceof Error ? arg.message : String(arg)
		);
		expect([start, update, ...logged].join('\n')).not.toContain(key);
		errorLog.mockRestore();
	});

	it('takes an update of an egress that already ended as nothing to update, and maps no egress service to 503', async () => {
		const update = (failure?: unknown) => outcome(answering(failure).updateStream('EG_1', ['url'], []));

		expect(await update()).toBe(egress);
		expect(await update(twirp(404))).toBe('nothing');
		expect(await update(twirp(412))).toBe('nothing');
		expect(await update(twirp(503))).toBe('503 No egress service is available');
		expect(await update(timeout())).toBe('503 No egress service is available');
		expect(await update(twirp(500))).toMatch(/^500 /);
	});

	it('takes an egress for lost only when no egress service answers for it', async () => {
		const reachable = (failure?: unknown) => answering(failure).isEgressReachable('EG_1');

		expect(await reachable()).toBe(true);
		expect(await reachable(twirp(400))).toBe(true);
		expect(await reachable(twirp(404))).toBe(true);
		expect(await reachable(twirp(412))).toBe(true);
		expect(await reachable(twirp(503))).toBe(false);
	});
});

describe('LiveKitService.getInProgressRecordingsEgress', () => {
	it('asks LiveKit for the active egress of the room and keeps the recordings', async () => {
		const service = new LiveKitService(logger as unknown as LoggerService);
		const recording = { egressId: 'EG_FILE', fileResults: [{}] } as unknown as EgressInfo;
		const broadcast = { egressId: 'EG_STREAM', streamResults: [{}] } as unknown as EgressInfo;
		const listEgress = jest.fn(async (_options: unknown) => [recording, broadcast]);
		(service as unknown as { lk: unknown }).lk = { egress: { listEgress } };

		expect(await service.getInProgressRecordingsEgress('room-1')).toEqual([recording]);
		expect(listEgress).toHaveBeenCalledWith({ roomName: 'room-1', egressId: undefined, active: true });
	});
});

describe('LiveKitService.sendData', () => {
	const buildSendingService = (sendData: () => Promise<void>) => {
		const listRooms = jest.fn(async () => []);
		const service = Object.create(LiveKitService.prototype) as LiveKitService;
		Object.assign(service as object, { lk: { room: { sendData, listRooms } }, logger });
		return { service, listRooms };
	};

	it('sends without asking first whether the room exists', async () => {
		const { service, listRooms } = buildSendingService(() => Promise.resolve());

		await service.sendData('room-1', { a: 1 }, { topic: 't' });

		expect(listRooms).not.toHaveBeenCalled();
	});

	it('answers 500 when the media server does not deliver, as it does for a room it does not have', async () => {
		const { service } = buildSendingService(() =>
			Promise.reject(new TwirpError('unavailable', 'no response from servers', 503, 'unavailable'))
		);

		await expect(service.sendData('room-1', { a: 1 }, { topic: 't' })).rejects.toMatchObject({ statusCode: 500 });
	});
});

describe('LiveKitService.roomHasParticipants', () => {
	const buildListingService = (listParticipants: () => Promise<unknown[]>) => {
		const service = Object.create(LiveKitService.prototype) as LiveKitService;
		Object.assign(service as object, { lk: { room: { listParticipants } }, logger });
		return service;
	};

	it('tells whether the room has someone connected', async () => {
		await expect(buildListingService(() => Promise.resolve([{}])).roomHasParticipants('room-1')).resolves.toBe(
			true
		);
		await expect(buildListingService(() => Promise.resolve([])).roomHasParticipants('room-1')).resolves.toBe(false);
	});

	it('does not count the chat saver, though every other participant counts', async () => {
		const saver = {
			identity: MEET_CHAT_SAVER_IDENTITY,
			kind: ParticipantInfo_Kind.AGENT,
			permission: { hidden: true },
			attributes: { 'openvidu.internal': 'meet' }
		};
		const egress = { identity: 'EG_1', kind: ParticipantInfo_Kind.EGRESS };

		await expect(buildListingService(() => Promise.resolve([saver])).roomHasParticipants('room-1')).resolves.toBe(
			false
		);
		await expect(
			buildListingService(() => Promise.resolve([saver, egress])).roomHasParticipants('room-1')
		).resolves.toBe(true);
	});

	it('reports no participants for a room the media server does not have', async () => {
		const service = buildListingService(() =>
			Promise.reject(new TwirpError('not_found', 'requested room does not exist', 404, 'not_found'))
		);

		await expect(service.roomHasParticipants('room-1')).resolves.toBe(false);
	});

	it('answers 503 when the media server cannot be reached', async () => {
		const service = buildListingService(() =>
			Promise.reject(new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }))
		);

		await expect(service.roomHasParticipants('room-1')).rejects.toMatchObject({
			statusCode: 503,
			message: errorLivekitNotAvailable().message
		});
	});
});

describe('LiveKitService.isParticipantConnected', () => {
	const buildUpdatingService = (updateParticipant: () => Promise<unknown>) => {
		const service = Object.create(LiveKitService.prototype) as LiveKitService;
		Object.assign(service as object, { lk: { room: { updateParticipant } }, logger });
		return service;
	};

	it('asks with an update that changes nothing, and is true when the media server answers', async () => {
		const updateParticipant = jest.fn(async (..._args: unknown[]) => ({}));

		await expect(buildUpdatingService(updateParticipant).isParticipantConnected('room-1', 'ana')).resolves.toBe(
			true
		);
		expect(updateParticipant).toHaveBeenCalledWith('room-1', 'ana', {});
	});

	it.each([
		['does not know the participant', new TwirpError('not_found', 'participant does not exist', 404, 'not_found')],
		['lists it and no node holds it', new TwirpError('unavailable', 'no response from servers', 503, 'unavailable')]
	])('is false when the media server %s', async (_, failure) => {
		await expect(
			buildUpdatingService(() => Promise.reject(failure)).isParticipantConnected('room-1', 'ana')
		).resolves.toBe(false);
	});

	it.each([
		['the media server fails', new TwirpError('internal', 'boom', 500, 'internal')],
		['it cannot be reached', new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } })],
		['the call times out', timeout()]
	])('throws when %s, since that says nothing about the participant', async (_, failure) => {
		await expect(
			buildUpdatingService(() => Promise.reject(failure)).isParticipantConnected('room-1', 'ana')
		).rejects.toMatchObject({ statusCode: 500 });
	});
});

describe('LiveKitService.roomHasConnectedParticipant', () => {
	const standard = (identity: string, joinedAtMs: number) => ({
		identity,
		kind: ParticipantInfo_Kind.STANDARD,
		joinedAtMs: BigInt(joinedAtMs)
	});
	const saver = {
		identity: MEET_CHAT_SAVER_IDENTITY,
		kind: ParticipantInfo_Kind.AGENT,
		permission: { hidden: true },
		attributes: { 'openvidu.internal': 'meet' },
		joinedAtMs: 9000n
	};
	const egress = { identity: 'EG_1', kind: ParticipantInfo_Kind.EGRESS, joinedAtMs: 8000n };

	const build = (listed: () => Promise<unknown[]>, connected: string[] = []) => {
		const updateParticipant = jest.fn(async (_room: string, identity: string) => {
			if (!connected.includes(identity)) {
				throw new TwirpError('unavailable', 'no response from servers', 503, 'unavailable');
			}
		});
		const service = Object.create(LiveKitService.prototype) as LiveKitService;
		Object.assign(service as object, { lk: { room: { listParticipants: listed, updateParticipant } }, logger });
		return { service, updateParticipant };
	};

	it('asks about the person who joined last only, and is true when that one is connected', async () => {
		const { service, updateParticipant } = build(
			async () => [standard('old', 1000), standard('new', 2000)],
			['new']
		);

		await expect(service.roomHasConnectedParticipant('room-1')).resolves.toBe(true);
		expect(updateParticipant.mock.calls.map(([, identity]) => identity)).toEqual(['new']);
	});

	it('is false when the person who joined last is a participant LiveKit lists and no node holds', async () => {
		const { service } = build(async () => [standard('old', 1000), standard('new', 2000)], ['old']);

		await expect(service.roomHasConnectedParticipant('room-1')).resolves.toBe(false);
	});

	it('takes the saver and an egress for nobody in the meeting, whenever they joined', async () => {
		const { service, updateParticipant } = build(async () => [saver, egress, standard('ana', 1000)], ['ana']);

		await expect(service.roomHasConnectedParticipant('room-1')).resolves.toBe(true);
		expect(updateParticipant.mock.calls.map(([, identity]) => identity)).toEqual(['ana']);

		const onlyThose = build(async () => [saver, egress], [saver.identity, egress.identity]);

		await expect(onlyThose.service.roomHasConnectedParticipant('room-1')).resolves.toBe(false);
		expect(onlyThose.updateParticipant).not.toHaveBeenCalled();
	});

	it('is false for a room the media server does not have, and throws when it cannot list it', async () => {
		const missing = build(() =>
			Promise.reject(new TwirpError('not_found', 'room does not exist', 404, 'not_found'))
		);
		const failing = build(() => Promise.reject(new Error('boom')));

		await expect(missing.service.roomHasConnectedParticipant('room-1')).resolves.toBe(false);
		await expect(failing.service.roomHasConnectedParticipant('room-1')).rejects.toMatchObject({ statusCode: 500 });
	});
});

describe('LiveKitService.findParticipant', () => {
	const buildGettingService = (getParticipant: () => Promise<unknown>) => {
		const service = Object.create(LiveKitService.prototype) as LiveKitService;
		Object.assign(service as object, { lk: { room: { getParticipant } }, logger });
		return service;
	};

	it('returns the participant, or nothing only when the media server says it is not there', async () => {
		const participant = { identity: 'ana' };

		await expect(
			buildGettingService(() => Promise.resolve(participant)).findParticipant('room-1', 'ana')
		).resolves.toBe(participant);
		await expect(
			buildGettingService(() =>
				Promise.reject(new TwirpError('not_found', 'participant does not exist', 404, 'not_found'))
			).findParticipant('room-1', 'ana')
		).resolves.toBeUndefined();
	});

	it.each([
		['the media server cannot be reached', new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } })],
		['the media server fails', new TwirpError('unavailable', 'no response from servers', 503, 'unavailable')],
		['the call times out', timeout()]
	])('throws when %s, since that says nothing about whether the participant is there', async (_, failure) => {
		await expect(
			buildGettingService(() => Promise.reject(failure)).findParticipant('room-1', 'ana')
		).rejects.toMatchObject({ statusCode: 500 });
	});
});

describe('LiveKitService.participantExists', () => {
	const buildListingService = (listParticipants: () => Promise<unknown[]>) => {
		const service = Object.create(LiveKitService.prototype) as LiveKitService;
		Object.assign(service as object, { lk: { room: { listParticipants } }, logger });
		return service;
	};

	it('tells whether the participant is in the room', async () => {
		const service = buildListingService(() => Promise.resolve([{ identity: 'ana' }]));

		await expect(service.participantExists('room-1', 'ana')).resolves.toBe(true);
		await expect(service.participantExists('room-1', 'ben')).resolves.toBe(false);
	});

	it('reports no participant in a room the media server does not have', async () => {
		const service = buildListingService(() =>
			Promise.reject(new TwirpError('not_found', 'requested room does not exist', 404, 'not_found'))
		);

		await expect(service.participantExists('room-1', 'ana')).resolves.toBe(false);
	});

	it('answers 503 instead of a missing participant when the media server cannot be reached', async () => {
		const service = buildListingService(() =>
			Promise.reject(new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }))
		);

		await expect(service.participantExists('room-1', 'ana')).rejects.toMatchObject({ statusCode: 503 });
		await expect(service.deleteParticipant('room-1', 'ana')).rejects.toMatchObject({ statusCode: 503 });
	});
});
