import { describe, expect, it, jest } from '@jest/globals';
import type { ParticipantInfo } from '@livekit/protocol';
import type { LiveKitPermissions, MeetRoomMemberPermissions } from '@openvidu-meet/typings';
import { MEET_PERMISSION_KEYS, MeetRoomMemberUIBadge, TrackSource } from '@openvidu-meet/typings';
import { DATA_PERMISSIONS_ATTRIBUTE } from '../../../src/models/data-topic.model.js';
import { RoomMemberService } from '../../../src/services/room-member.service.js';

// getLiveKitPermissions is protected; this exposes it. The constructor body is empty (it only stores
// the injected dependencies), so the grant builder can be exercised with no real dependencies.
class TestableRoomMemberService extends RoomMemberService {
	buildGrant(
		roomId: string,
		permissions: MeetRoomMemberPermissions,
		chatEnabled = true,
		badge = MeetRoomMemberUIBadge.OTHER
	): LiveKitPermissions {
		return this.getLiveKitPermissions(roomId, { permissions, badge }, chatEnabled).livekitPermissions;
	}

	buildAttributes(
		permissions: MeetRoomMemberPermissions,
		chatEnabled = true,
		badge = MeetRoomMemberUIBadge.OTHER
	): Record<string, string> {
		return this.getLiveKitPermissions('room-abc', { permissions, badge }, chatEnabled).attributes;
	}

	buildLive(
		participant: object,
		permissions: MeetRoomMemberPermissions,
		chatEnabled = true,
		badge = MeetRoomMemberUIBadge.OTHER
	) {
		return this.buildLiveParticipantPermission(
			'room-abc',
			participant as ParticipantInfo,
			{ permissions, badge },
			chatEnabled
		);
	}

	countCaptionsOf(sessions: string[]) {
		const isParticipant = jest.fn(async (_roomId: string, _capability: string, member: string) =>
			sessions.includes(member)
		);
		this.aiAssistantStateService = { isParticipant } as unknown as typeof this.aiAssistantStateService;
		return isParticipant;
	}

	useRoom(participant: object | undefined, chatEnabled = true) {
		const updateParticipant = jest.fn(async (_roomId: string, _identity: string, _update: object) => ({}));
		this.roomService = {
			getMeetRoom: async () => ({ config: { chat: { enabled: chatEnabled } } })
		} as unknown as typeof this.roomService;
		this.livekitService = {
			findParticipant: async () => participant,
			updateParticipant
		} as unknown as typeof this.livekitService;
		this.mutexService = {
			withRetryLock: async <T>(_key: string, _ttl: number, callback: () => Promise<T>) => callback()
		} as unknown as typeof this.mutexService;
		return updateParticipant;
	}

	applyTopics(identity = 'ana') {
		return this.applyDataTopicsToLiveParticipant('room-abc', identity);
	}

	badgeFor(permissions: MeetRoomMemberPermissions, moderatorPermissions: MeetRoomMemberPermissions) {
		return this.resolveBadgeFromPermissions(permissions, moderatorPermissions);
	}
}

const service = new TestableRoomMemberService(
	...(Array.from({ length: 10 }, () => ({})) as unknown as ConstructorParameters<typeof RoomMemberService>)
);

const permissionsWith = (overrides: Partial<MeetRoomMemberPermissions>): MeetRoomMemberPermissions =>
	({
		...(Object.fromEntries(
			MEET_PERMISSION_KEYS.map((key) => [key, false])
		) as unknown as MeetRoomMemberPermissions),
		...overrides
	}) as MeetRoomMemberPermissions;

/**
 * The room-member join grant must not let a participant rewrite its own LiveKit metadata. Meet reads
 * that metadata server-side for a participant's role, externalId and application metadata (webhooks,
 * `GET /meetings/{roomId}/participants`) and for who is exempt from moderation — so a writable grant
 * lets any participant forge their own identity there (finding E1) and, through the token refresh
 * path, escalate to moderator (finding P1). The one legitimate client write, the display name, does
 * not need this grant: the name is carried in the signed token.
 */
describe('RoomMemberService LiveKit grant (identity cannot be self-forged)', () => {
	it('does not grant canUpdateOwnMetadata', () => {
		const grant = service.buildGrant('room-abc', permissionsWith({ mediaPublishAudio: true }));

		expect(grant.canUpdateOwnMetadata).toBe(false);
	});

	it('still grants the media capabilities the permissions imply', () => {
		// Pins that withholding the metadata write does not disturb the rest of the grant.
		const grant = service.buildGrant(
			'room-abc',
			permissionsWith({ mediaPublishVideo: true, chatRead: true, chatWrite: true })
		);

		expect(grant.roomJoin).toBe(true);
		expect(grant.canPublish).toBe(true);
		expect(grant.canPublishData).toBe(true);
		expect(grant.canSubscribe).toBe(true);
	});
});

describe('RoomMemberService LiveKit grant (chat)', () => {
	it('denies publishing data when the room has chat disabled, whatever the chat permissions say', () => {
		const grant = service.buildGrant('room-abc', permissionsWith({ chatRead: true, chatWrite: true }), false);

		expect(grant.canPublishData).toBe(false);
	});

	it('allows publishing data when the room has chat enabled and chatRead and chatWrite are granted', () => {
		const grant = service.buildGrant('room-abc', permissionsWith({ chatRead: true, chatWrite: true }), true);

		expect(grant.canPublishData).toBe(true);
	});

	it('denies publishing data to a participant who can write but not read the chat', () => {
		const grant = service.buildGrant('room-abc', permissionsWith({ chatWrite: true }), true);

		expect(grant.canPublishData).toBe(false);
	});
});

describe('RoomMemberService LiveKit grant (media sources)', () => {
	it.each([
		[{}, false, []],
		[{ mediaPublishAudio: true }, true, [TrackSource.MICROPHONE]],
		[{ mediaPublishVideo: true }, true, [TrackSource.CAMERA]],
		[{ mediaShareScreen: true }, true, [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO]],
		[
			{ mediaPublishAudio: true, mediaPublishVideo: true, mediaShareScreen: true },
			true,
			[TrackSource.MICROPHONE, TrackSource.CAMERA, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO]
		]
	])('lets permissions %j publish (%s) exactly the sources %j', (overrides, canPublish, sources) => {
		const grant = service.buildGrant('room-abc', permissionsWith(overrides));

		expect(grant.room).toBe('room-abc');
		expect(grant.canPublish).toBe(canPublish);
		expect(grant.canPublishSources).toEqual(sources);
	});
});

const topicsOf = (attributes: Record<string, string>) =>
	JSON.parse(attributes[DATA_PERMISSIONS_ATTRIBUTE]) as { publish: string[]; subscribe: string[] };

describe('RoomMemberService data topics', () => {
	const ALL_TOPICS = ['meet.all.*', 'meet.waitingAdmins.*', 'chat.all.*'];

	it.each([
		['nothing but the signals of the server', {}, true, [], ['meet.all.*']],
		[
			'the waiting signals with waitingParticipantAdmin',
			{ waitingParticipantAdmin: true },
			true,
			[],
			['meet.all.*', 'meet.waitingAdmins.*']
		],
		['the chat to read with chatRead', { chatRead: true }, true, [], ['meet.all.*', 'chat.all.*']],
		[
			'the chat to read and write with both',
			{ chatRead: true, chatWrite: true },
			true,
			['chat.all.*'],
			['meet.all.*', 'chat.all.*']
		],
		['no chat to write without chatRead', { chatWrite: true }, true, [], ['meet.all.*']],
		['no chat in a room that disabled it', { chatRead: true, chatWrite: true }, false, [], ['meet.all.*']],
		[
			'every topic, in a fixed order, with every permission',
			{ chatRead: true, chatWrite: true, waitingParticipantAdmin: true },
			true,
			['chat.all.*'],
			ALL_TOPICS
		]
	])('grants %s', (_, overrides, chatEnabled, publish, subscribe) => {
		const attributes = service.buildAttributes(permissionsWith(overrides), chatEnabled);

		expect(topicsOf(attributes)).toEqual({ publish, subscribe });
	});

	describe('moderators chat', () => {
		const { MODERATOR, OTHER, ADMIN, OWNER } = MeetRoomMemberUIBadge;
		const MODERATORS = 'chat.moderators.*';
		const chat = (overrides: Partial<MeetRoomMemberPermissions>) => permissionsWith({ ...overrides });

		it.each([
			[
				'a moderator with chatRead and chatWrite reads and writes it',
				MODERATOR,
				{ chatRead: true, chatWrite: true },
				true,
				['chat.all.*', MODERATORS],
				['meet.all.*', 'chat.all.*', MODERATORS]
			],
			[
				'a moderator with chatRead alone only reads it',
				MODERATOR,
				{ chatRead: true },
				true,
				[],
				['meet.all.*', 'chat.all.*', MODERATORS]
			],
			['a moderator without chatRead has neither chat', MODERATOR, { chatWrite: true }, true, [], ['meet.all.*']],
			[
				'a speaker with both permissions has only the chat with everyone',
				OTHER,
				{ chatRead: true, chatWrite: true },
				true,
				['chat.all.*'],
				['meet.all.*', 'chat.all.*']
			],
			[
				'an owner and an administrator have it as moderators do',
				OWNER,
				{ chatRead: true, chatWrite: true },
				true,
				['chat.all.*', MODERATORS],
				['meet.all.*', 'chat.all.*', MODERATORS]
			],
			[
				'a moderator of a room with the chat off has neither chat',
				MODERATOR,
				{ chatRead: true, chatWrite: true },
				false,
				[],
				['meet.all.*']
			]
		])('%s', (_, badge, overrides, chatEnabled, publish, subscribe) => {
			const attributes = service.buildAttributes(chat(overrides), chatEnabled, badge);

			expect(topicsOf(attributes)).toEqual({ publish, subscribe });
		});

		it('puts the moderators chat right after the chat with everyone, before the transcription', async () => {
			service.countCaptionsOf(['PA_1']);

			const live = await service.buildLive(
				{ sid: 'PA_1', identity: 'ana', permission: {} },
				chat({ chatRead: true, chatWrite: true, waitingParticipantAdmin: true }),
				true,
				ADMIN
			);

			expect(topicsOf(live.attributes).subscribe).toEqual([
				'meet.all.*',
				'meet.waitingAdmins.*',
				'chat.all.*',
				MODERATORS,
				'lk.transcription'
			]);
		});

		it('follows the badge a live push carries: the moderators topics go with the role, in the same update as the permissions', async () => {
			const participant = { sid: 'PA_1', identity: 'ana', permission: { canPublishData: false } };
			const reader = chat({ chatRead: true, chatWrite: true });
			service.countCaptionsOf([]);

			const promoted = await service.buildLive(participant, reader, true, MODERATOR);
			const demoted = await service.buildLive(participant, reader, true, OTHER);

			expect(topicsOf(promoted.attributes).subscribe).toContain(MODERATORS);
			expect(topicsOf(promoted.attributes).publish).toEqual(['chat.all.*', MODERATORS]);
			expect(topicsOf(demoted.attributes).subscribe).not.toContain(MODERATORS);
			expect(topicsOf(demoted.attributes).publish).toEqual(['chat.all.*']);
		});

		it('pushes the topics of the badge the participant has in LiveKit', async () => {
			const updateParticipant = service.useRoom({
				sid: 'PA_1',
				identity: 'ana',
				permission: {},
				metadata: JSON.stringify({
					iat: 1,
					roomId: 'room-abc',
					permissions: chat({ chatRead: true }),
					badge: MODERATOR
				})
			});
			service.countCaptionsOf([]);

			await service.applyTopics();

			expect(updateParticipant).toHaveBeenCalledWith('room-abc', 'ana', {
				attributes: {
					[DATA_PERMISSIONS_ATTRIBUTE]:
						'{"publish":[],"subscribe":["meet.all.*","chat.all.*","chat.moderators.*"]}'
				}
			});
		});
	});

	it('writes the attribute as the media server reads it, the same string for equal inputs', () => {
		const first = service.buildAttributes(permissionsWith({ chatRead: true, waitingParticipantAdmin: true }));
		const second = service.buildAttributes(permissionsWith({ waitingParticipantAdmin: true, chatRead: true }));

		expect(first).toEqual({
			[DATA_PERMISSIONS_ATTRIBUTE]:
				'{"publish":[],"subscribe":["meet.all.*","meet.waitingAdmins.*","chat.all.*"]}'
		});
		expect(second).toEqual(first);
	});

	it('never grants the transcription in a token', () => {
		const attributes = service.buildAttributes(
			permissionsWith(Object.fromEntries(MEET_PERMISSION_KEYS.map((key) => [key, true])))
		);

		expect(attributes[DATA_PERMISSIONS_ATTRIBUTE]).not.toContain('lk.transcription');
	});

	it('grants publishing data exactly when a topic can be published', () => {
		const writer = permissionsWith({ chatRead: true, chatWrite: true });

		expect(service.buildGrant('room-abc', writer).canPublishData).toBe(
			topicsOf(service.buildAttributes(writer)).publish.length > 0
		);
		expect(service.buildGrant('room-abc', writer, false).canPublishData).toBe(false);
	});

	describe('pushed to a participant in the meeting', () => {
		const participant = { sid: 'PA_1', identity: 'ana', permission: { canPublish: true, canPublishData: false } };
		const reader = permissionsWith({ chatRead: true, chatWrite: true });

		it('adds the transcription only while their session is counted as using captions', async () => {
			const isParticipant = service.countCaptionsOf(['PA_1']);

			const withCaptions = await service.buildLive(participant, reader);
			const otherSession = await service.buildLive({ ...participant, sid: 'PA_2' }, reader);

			expect(isParticipant).toHaveBeenCalledWith('room-abc', 'live_captions', 'PA_1');
			expect(topicsOf(withCaptions.attributes).subscribe).toEqual([
				'meet.all.*',
				'chat.all.*',
				'lk.transcription'
			]);
			expect(topicsOf(otherSession.attributes).subscribe).toEqual(['meet.all.*', 'chat.all.*']);
		});

		it('keeps the transcription when their permissions change, and derives canPublishData from the topics', async () => {
			service.countCaptionsOf(['PA_1']);

			const denied = await service.buildLive(participant, permissionsWith({ chatRead: true }));

			expect(topicsOf(denied.attributes)).toEqual({
				publish: [],
				subscribe: ['meet.all.*', 'chat.all.*', 'lk.transcription']
			});
			expect(denied.permission).toMatchObject({ canPublish: false, canPublishData: false });
			expect((await service.buildLive(participant, reader)).permission?.canPublishData).toBe(true);
		});

		it('pushes the attribute alone, with the captions state, to a participant in the meeting', async () => {
			const updateParticipant = service.useRoom({
				...participant,
				metadata: JSON.stringify({
					iat: 1,
					roomId: 'room-abc',
					permissions: reader,
					badge: MeetRoomMemberUIBadge.OTHER
				})
			});
			service.countCaptionsOf(['PA_1']);

			await service.applyTopics();

			expect(updateParticipant).toHaveBeenCalledTimes(1);
			expect(updateParticipant).toHaveBeenCalledWith('room-abc', 'ana', {
				attributes: {
					[DATA_PERMISSIONS_ATTRIBUTE]:
						'{"publish":["chat.all.*"],"subscribe":["meet.all.*","chat.all.*","lk.transcription"]}'
				}
			});
		});

		it('pushes nothing to a participant who is not in the meeting', async () => {
			const updateParticipant = service.useRoom(undefined);

			await service.applyTopics();

			expect(updateParticipant).not.toHaveBeenCalled();
		});
	});
});

describe('RoomMemberService badge', () => {
	const moderator = permissionsWith({ participantKick: true, meetingEnd: true, chatWrite: true });

	it('shows a member holding every permission of the moderator role as a moderator', () => {
		expect(service.badgeFor(moderator, moderator)).toBe(MeetRoomMemberUIBadge.MODERATOR);
		expect(service.badgeFor(permissionsWith({ ...moderator, recordingDelete: true }), moderator)).toBe(
			MeetRoomMemberUIBadge.MODERATOR
		);
	});

	it('shows a member lacking any permission of the moderator role as another participant', () => {
		expect(service.badgeFor(permissionsWith({ ...moderator, meetingEnd: false }), moderator)).toBe(
			MeetRoomMemberUIBadge.OTHER
		);
	});
});
