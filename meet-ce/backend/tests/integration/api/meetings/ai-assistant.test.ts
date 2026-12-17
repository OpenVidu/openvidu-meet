import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
	MeetAssistantCapabilityName,
	MeetParticipantModerationAction,
	MeetRecordingEncodingPreset,
	MeetRecordingLayout
} from '@openvidu-meet/typings';
import { Express } from 'express';
import { jwtDecode } from 'jwt-decode';
import type { ClaimGrants } from 'livekit-server-sdk';
import request from 'supertest';
import { container } from '../../../../src/config/dependency-injector.config.js';
import { INTERNAL_CONFIG } from '../../../../src/config/internal-config.js';
import { MEET_ENV } from '../../../../src/environment.js';
import { MeetLock } from '../../../../src/helpers/redis.helper.js';
import { errorParticipantUpdateInProgress } from '../../../../src/models/error.model.js';
import { AiAssistantStateService } from '../../../../src/services/ai-assistant-state.service.js';
import { AiAssistantService } from '../../../../src/services/ai-assistant.service.js';
import { LiveKitService } from '../../../../src/services/livekit.service.js';
import { MutexService } from '../../../../src/services/mutex.service.js';
import { RequestSessionService } from '../../../../src/services/request-session.service.js';
import {
	dataTopicsOf,
	expectMeetError,
	expectValidAssistantResponse,
	expectValidationError
} from '../../../helpers/assertion-helpers.js';
import { disconnectFakeParticipants, joinFakeParticipant } from '../../../helpers/livekit-cli-helpers.js';
import {
	cancelAssistant,
	createAssistant,
	deleteAllRooms,
	generateRoomMemberToken,
	getFullPath,
	startTestServer,
	updateParticipant
} from '../../../helpers/request-helpers.js';
import { setupSingleRoom } from '../../../helpers/test-scenarios.js';
import { RoomData } from '../../../interfaces/scenarios.js';

const ASSISTANTS_PATH = getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/ai/assistants`);

/** Stable mock dispatch returned by all LiveKit stubs (unless overridden per test) */
const MOCK_DISPATCH_ID = 'dispatch-test-001';
const MOCK_DISPATCH = { id: MOCK_DISPATCH_ID, agentName: INTERNAL_CONFIG.CAPTIONS_AGENT_NAME };

let app: Express;
let aiAssistantService: AiAssistantService;
let livekitService: LiveKitService;
let requestSessionService: RequestSessionService;
let activeDispatch: { id: string; agentName: string } | null;

describe('AI Assistant API Tests', () => {
	const captionsDefaultValue = MEET_ENV.CAPTIONS_ENABLED;
	let createAgentSpy: jest.SpiedFunction<LiveKitService['createAgent']>;
	// Bypass participantIdentity resolution from token
	beforeAll(async () => {
		app = await startTestServer();
		aiAssistantService = container.get(AiAssistantService);
		livekitService = container.get(LiveKitService);
		requestSessionService = container.get(RequestSessionService);
		jest.spyOn(requestSessionService, 'getParticipantIdentity').mockReturnValue('moderatorTest');
	});

	afterAll(async () => {
		jest.restoreAllMocks();
		await deleteAllRooms();
	});

	describe('Create Live Captions Assistant Tests', () => {
		let roomData: RoomData;

		beforeEach(async () => {
			roomData = await setupSingleRoom(true);
			activeDispatch = null;

			jest.spyOn(livekitService, 'getAgentDispatch').mockImplementation(async () => activeDispatch as any);
			createAgentSpy = jest.spyOn(livekitService, 'createAgent');
			createAgentSpy.mockImplementation(async () => {
				activeDispatch = MOCK_DISPATCH;
				return MOCK_DISPATCH as any;
			});
			jest.spyOn(livekitService, 'stopAgent').mockImplementation(async (assistantId) => {
				if (activeDispatch?.id === assistantId) {
					activeDispatch = null;
				}
			});
			jest.spyOn(requestSessionService, 'getParticipantIdentity').mockReturnValue('moderatorTest2');
		});

		afterEach(async () => {
			jest.restoreAllMocks();
			await deleteAllRooms();
		});

		describe('Happy Path Tests', () => {
			beforeAll(async () => {
				MEET_ENV.CAPTIONS_ENABLED = 'true';
			});

			afterAll(async () => {
				MEET_ENV.CAPTIONS_ENABLED = captionsDefaultValue;
			});

			it('should create a live captions assistant and return id and status active', async () => {
				const response = await createAssistant(roomData.moderatorToken);

				expectValidAssistantResponse(response);
				expect(livekitService.createAgent).toHaveBeenCalledTimes(1);
			});

			it('should reuse existing dispatch and not create a new one when agent is already running', async () => {
				await createAssistant(roomData.speakerToken);
				jest.spyOn(requestSessionService, 'getParticipantIdentity').mockReturnValue('moderatorTest3');

				const response = await createAssistant(roomData.moderatorToken);

				expectValidAssistantResponse(response);
				expect(livekitService.createAgent).toHaveBeenCalledTimes(1);
			});

			it('should allow a second participant to enable captions when agent is already running for another participant', async () => {
				// First participant enables — dispatch is created
				await createAssistant(roomData.speakerToken);

				// Now the agent is running; second participant enables
				jest.spyOn(requestSessionService, 'getParticipantIdentity').mockReturnValue('moderatorTest4');
				const response = await createAssistant(roomData.moderatorToken);

				expectValidAssistantResponse(response);
				// createAgent should only have been called once (for the first enabler)
				expect(createAgentSpy).toHaveBeenCalledTimes(1);
			});

			it('should allow a participant to re-enable captions after previously disabling them', async () => {
				// Enable → disable → re-enable
				await createAssistant(roomData.speakerToken);
				await cancelAssistant(MOCK_DISPATCH_ID, roomData.speakerToken);

				createAgentSpy.mockClear(); // Clear call count from previous enable
				const response = await createAssistant(roomData.speakerToken);

				expectValidAssistantResponse(response);
				expect(createAgentSpy).toHaveBeenCalledTimes(1);
			});
		});

		describe('Captions Configuration Tests', () => {
			afterEach(async () => {
				MEET_ENV.CAPTIONS_ENABLED = captionsDefaultValue;
			});

			it('should return 403 and start no assistant when the deployment has captions off', async () => {
				MEET_ENV.CAPTIONS_ENABLED = 'false';

				const response = await createAssistant(roomData.speakerToken);

				expect(response.status).toBe(403);
				expect(response.body.message).toBe('Live captions are disabled for this deployment');
				expect(createAgentSpy).not.toHaveBeenCalled();
			});

			it('should return 403 and start no assistant when the room has captions off', async () => {
				MEET_ENV.CAPTIONS_ENABLED = 'true';
				const roomWithCaptionsOff = await setupSingleRoom(false, 'CAPTIONS_OFF_ROOM', {
					broadcast: {
						enabled: false,
						destinations: [],
						layout: MeetRecordingLayout.GRID,
						encoding: MeetRecordingEncodingPreset.H264_720P_30
					},
					captions: { enabled: false },
					raiseHand: { enabled: true },
					reactions: { enabled: true }
				});

				const response = await createAssistant(roomWithCaptionsOff.speakerToken);

				expect(response.status).toBe(403);
				expect(response.body.message).toBe(
					`Live captions are disabled for room '${roomWithCaptionsOff.room.roomId}'`
				);
				expect(createAgentSpy).not.toHaveBeenCalled();
			});
		});

		describe('Request Validation Tests', () => {
			it('should return 422 when the capabilities field is missing from the request body', async () => {
				const response = await createAssistant(roomData.speakerToken, {} as any);

				expectValidationError(response, 'capabilities', 'Required');
			});

			it('should return 422 when the capabilities array is empty', async () => {
				const response = await createAssistant(roomData.speakerToken, { capabilities: [] });

				expectValidationError(response, 'capabilities', 'Too small');
			});

			it('should return 422 when capabilities contains only unknown/invalid names', async () => {
				const response = await createAssistant(roomData.speakerToken, {
					capabilities: [{ name: 'non_existent_capability' as MeetAssistantCapabilityName }]
				});

				expectValidationError(response, 'capabilities', 'At least one valid capability is required');
			});

			it('should strip unknown capability names and succeed when at least one valid capability remains', async () => {
				MEET_ENV.CAPTIONS_ENABLED = 'true';

				const response = await createAssistant(roomData.speakerToken, {
					capabilities: [
						{ name: MeetAssistantCapabilityName.LIVE_CAPTIONS },
						{ name: 'unknown_capability' as MeetAssistantCapabilityName }
					]
				});

				expectValidAssistantResponse(response);
				expect(livekitService.createAgent).toHaveBeenCalledTimes(1);
			});

			it('should deduplicate repeated capability names and treat them as a single capability', async () => {
				MEET_ENV.CAPTIONS_ENABLED = 'true';

				const response = await createAssistant(roomData.speakerToken, {
					capabilities: [
						{ name: MeetAssistantCapabilityName.LIVE_CAPTIONS },
						{ name: MeetAssistantCapabilityName.LIVE_CAPTIONS }
					]
				});

				expectValidAssistantResponse(response);
				// Deduplication → single capability → createAgent called once
				expect(livekitService.createAgent).toHaveBeenCalledTimes(1);
			});

			it('should return 422 when capabilities is not an array', async () => {
				const response = await createAssistant(roomData.speakerToken, {
					capabilities: { name: MeetAssistantCapabilityName.LIVE_CAPTIONS }
				} as any);

				expectValidationError(response, 'capabilities', 'Expected array, received object');
			});
		});

		describe('Race Condition Tests', () => {
			beforeAll(async () => {
				MEET_ENV.CAPTIONS_ENABLED = 'true';
			});

			afterAll(async () => {
				MEET_ENV.CAPTIONS_ENABLED = captionsDefaultValue;
			});

			it('should create exactly one agent dispatch when two participants enable captions simultaneously', async () => {
				const [assistant1, assistant2] = await Promise.all([
					aiAssistantService.createLiveCaptionsAssistant(roomData.room.roomId, 'participantA'),
					aiAssistantService.createLiveCaptionsAssistant(roomData.room.roomId, 'participantB')
				]);

				expect(assistant1.status).toBe('active');
				expect(assistant2.status).toBe('active');
				expect(assistant1.id).toBe(MOCK_DISPATCH_ID);
				expect(assistant2.id).toBe(MOCK_DISPATCH_ID);
				// The distributed lock guarantees at most one dispatch is created
				expect(livekitService.createAgent).toHaveBeenCalledTimes(1);
			});

			it('should not create more than one dispatch when the same participant clicks enable rapidly', async () => {
				const [assistant1, assistant2] = await Promise.all([
					aiAssistantService.createLiveCaptionsAssistant(roomData.room.roomId, 'participantA'),
					aiAssistantService.createLiveCaptionsAssistant(roomData.room.roomId, 'participantA')
				]);

				expect(assistant1.status).toBe('active');
				expect(assistant2.status).toBe('active');
				expect(assistant1.id).toBe(MOCK_DISPATCH_ID);
				expect(assistant2.id).toBe(MOCK_DISPATCH_ID);
				expect(livekitService.createAgent).toHaveBeenCalledTimes(1);
			});
		});
	});

	describe('Cancel Assistant Tests', () => {
		let roomData: RoomData;

		beforeEach(async () => {
			roomData = await setupSingleRoom(true);
			activeDispatch = null;

			// Default stubs: dispatch exists and can be stopped
			jest.spyOn(livekitService, 'getAgentDispatch').mockImplementation(async () => activeDispatch as any);
			jest.spyOn(livekitService, 'createAgent').mockImplementation(async () => {
				activeDispatch = MOCK_DISPATCH;
				return MOCK_DISPATCH as any;
			});
			jest.spyOn(livekitService, 'stopAgent').mockImplementation(async (assistantId) => {
				if (activeDispatch?.id === assistantId) {
					activeDispatch = null;
				}
			});
			jest.spyOn(requestSessionService, 'getParticipantIdentity').mockReturnValue('moderatorTest');
		});

		afterEach(async () => {
			jest.restoreAllMocks();
			await deleteAllRooms();
		});

		describe('Happy Path Tests', () => {
			beforeAll(async () => {
				MEET_ENV.CAPTIONS_ENABLED = 'true';
			});

			afterAll(async () => {
				MEET_ENV.CAPTIONS_ENABLED = captionsDefaultValue;
			});

			it('should return 200 and stop the dispatch when the last participant disables captions', async () => {
				await createAssistant(roomData.speakerToken);

				const response = await cancelAssistant(MOCK_DISPATCH_ID, roomData.speakerToken);

				expect(response.status).toBe(200);
				expect(livekitService.stopAgent).toHaveBeenCalledTimes(1);
			});

			it('should return 200 but not stop the dispatch when another participant still has captions enabled', async () => {
				// Two participants enable captions
				await createAssistant(roomData.speakerToken);
				jest.spyOn(requestSessionService, 'getParticipantIdentity').mockReturnValue('moderatorTest2');

				await createAssistant(roomData.moderatorToken);

				// Only the first participant disables
				jest.spyOn(requestSessionService, 'getParticipantIdentity').mockReturnValue('moderatorTest');

				const response = await cancelAssistant(MOCK_DISPATCH_ID, roomData.speakerToken);

				expect(response.status).toBe(200);
				expect(livekitService.stopAgent).not.toHaveBeenCalled();
			});

			it('should stop the dispatch only after all participants have disabled captions', async () => {
				await createAssistant(roomData.speakerToken);
				jest.spyOn(requestSessionService, 'getParticipantIdentity').mockReturnValue('moderatorTest2');

				await createAssistant(roomData.moderatorToken);

				// First participant disables → dispatch still running
				jest.spyOn(requestSessionService, 'getParticipantIdentity').mockReturnValue('moderatorTest');
				await cancelAssistant(MOCK_DISPATCH_ID, roomData.speakerToken);
				expect(livekitService.stopAgent).not.toHaveBeenCalled();

				// Second participant disables → dispatch must be stopped
				jest.spyOn(requestSessionService, 'getParticipantIdentity').mockReturnValue('moderatorTest2');

				const response = await cancelAssistant(MOCK_DISPATCH_ID, roomData.moderatorToken);
				expect(response.status).toBe(200);
				expect(livekitService.stopAgent).toHaveBeenCalledTimes(1);
			});

			it('should be idempotent — calling cancel twice for the same participant returns 200 both times', async () => {
				await createAssistant(roomData.speakerToken);

				const res1 = await cancelAssistant(MOCK_DISPATCH_ID, roomData.speakerToken);

				const res2 = await cancelAssistant(MOCK_DISPATCH_ID, roomData.speakerToken);

				expect(res1.status).toBe(200);
				expect(res2.status).toBe(200);
				expect(livekitService.stopAgent).toHaveBeenCalledTimes(1);
			});

			it('should return 200 and skip stopAgent when the dispatch is already gone in LiveKit', async () => {
				// The service resolves the active dispatch via LiveKit (not a stale client-supplied ID).
				// If LiveKit reports no dispatch, stopAgent is correctly skipped.
				await createAssistant(roomData.speakerToken);
				activeDispatch = null;
				const response = await cancelAssistant(MOCK_DISPATCH_ID, roomData.speakerToken);

				expect(response.status).toBe(200);
				expect(livekitService.stopAgent).not.toHaveBeenCalled();
			});

			it('should return 200 even when cancel is called without a prior enable by that participant', async () => {
				// Participant never enabled captions — cancel is a no-op
				const response = await cancelAssistant(MOCK_DISPATCH_ID, roomData.speakerToken);

				expect(response.status).toBe(200);
				expect(livekitService.stopAgent).not.toHaveBeenCalled();
			});
		});

		describe('Request Validation Tests', () => {
			it('should return 422 when the assistantId path parameter is only whitespace', async () => {
				// %20 decodes to a space — Zod trims and rejects empty string
				const response = await request(app)
					.delete(`${ASSISTANTS_PATH}/%20`)
					.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, roomData.speakerToken);

				expectValidationError(response, 'assistantId', 'Too small');
			});
		});

		describe('Race Condition Tests', () => {
			beforeAll(async () => {
				MEET_ENV.CAPTIONS_ENABLED = 'true';
			});

			afterAll(async () => {
				MEET_ENV.CAPTIONS_ENABLED = captionsDefaultValue;
			});

			it('should call stopAgent exactly once when two participants cancel simultaneously', async () => {
				// Both enable captions first
				await aiAssistantService.createLiveCaptionsAssistant(roomData.room.roomId, 'participantA');
				await aiAssistantService.createLiveCaptionsAssistant(roomData.room.roomId, 'participantB');

				// Both cancel at the same time
				await Promise.all([
					aiAssistantService.cancelAssistant(MOCK_DISPATCH_ID, roomData.room.roomId, 'participantA'),
					aiAssistantService.cancelAssistant(MOCK_DISPATCH_ID, roomData.room.roomId, 'participantB')
				]);

				// The distributed lock ensures only one of them executes stopAgent
				expect(livekitService.stopAgent).toHaveBeenCalledTimes(1);
			});
		});
	});

	describe('Data Topics of a Participant Using Captions Tests', () => {
		let roomData: RoomData;

		const joinSpeaker = async (participantName: string) => {
			const token = await generateRoomMemberToken(roomData.room.roomId, {
				secret: roomData.speakerSecret,
				joinMeeting: true,
				participantName
			});
			const { sub, metadata } = jwtDecode<ClaimGrants>(token.replace(/^Bearer\s+/i, ''));
			await joinFakeParticipant(roomData.room.roomId, sub!, metadata);
			return sub!;
		};

		const callAs = (identity: string) =>
			jest.spyOn(requestSessionService, 'getParticipantIdentity').mockReturnValue(identity);

		const topicsOf = async (identity: string) =>
			dataTopicsOf(await livekitService.getParticipant(roomData.room.roomId, identity));

		beforeAll(() => {
			MEET_ENV.CAPTIONS_ENABLED = 'true';
		});

		afterAll(() => {
			MEET_ENV.CAPTIONS_ENABLED = captionsDefaultValue;
		});

		beforeEach(async () => {
			roomData = await setupSingleRoom(false);
			activeDispatch = null;
			jest.spyOn(livekitService, 'getAgentDispatch').mockImplementation(async () => activeDispatch as any);
			jest.spyOn(livekitService, 'createAgent').mockImplementation(async () => {
				activeDispatch = MOCK_DISPATCH;
				return MOCK_DISPATCH as any;
			});
			jest.spyOn(livekitService, 'stopAgent').mockImplementation(async (assistantId) => {
				if (activeDispatch?.id === assistantId) {
					activeDispatch = null;
				}
			});
		});

		afterEach(async () => {
			jest.restoreAllMocks();
			await disconnectFakeParticipants();
			await deleteAllRooms();
		});

		it('should add the transcription to the caller only from the 201, and take it off at the 200, also on a repeated cancel', async () => {
			const speaker = await joinSpeaker('Captions Speaker');
			const other = await joinSpeaker('Captions Other');
			callAs(speaker);
			expect((await topicsOf(speaker)).subscribe).toBeUndefined();

			expectValidAssistantResponse(await createAssistant(roomData.speakerToken));

			expect((await topicsOf(speaker)).subscribe).toEqual(['meet.all.*', 'chat.all.*', 'lk.transcription']);
			expect((await topicsOf(other)).subscribe).toBeUndefined();

			expect((await cancelAssistant(MOCK_DISPATCH_ID, roomData.speakerToken)).status).toBe(200);
			expect(await topicsOf(speaker)).toEqual({
				publish: ['chat.all.*'],
				subscribe: ['meet.all.*', 'chat.all.*']
			});

			expect((await cancelAssistant(MOCK_DISPATCH_ID, roomData.speakerToken)).status).toBe(200);
			expect((await topicsOf(speaker)).subscribe).toEqual(['meet.all.*', 'chat.all.*']);
		});

		it('should end with the permissions of a moderator and the transcription when captions turn on during a promotion', async () => {
			const speaker = await joinSpeaker('Promoted Speaker');
			callAs(speaker);

			const [captions, promotion] = await Promise.all([
				createAssistant(roomData.speakerToken),
				updateParticipant(
					roomData.room.roomId,
					speaker,
					MeetParticipantModerationAction.UPGRADE,
					roomData.moderatorToken
				)
			]);

			expectValidAssistantResponse(captions);
			expect(promotion.status).toBe(200);
			expect(await topicsOf(speaker)).toEqual({
				publish: ['chat.all.*', 'chat.moderators.*'],
				subscribe: ['meet.all.*', 'meet.waitingAdmins.*', 'chat.all.*', 'chat.moderators.*', 'lk.transcription']
			});
		});

		it('should answer 409, count nobody and leave no assistant running when the participant stays locked', async () => {
			const speaker = await joinSpeaker('Locked Speaker');
			callAs(speaker);
			const mutexService = container.get(MutexService);
			const lock = mutexService.withRetryLock.bind(mutexService);
			jest.spyOn(mutexService, 'withRetryLock').mockImplementation(async (key, ...rest) =>
				key === MeetLock.getParticipantMetadataLock(roomData.room.roomId, speaker) ? null : lock(key, ...rest)
			);

			const response = await createAssistant(roomData.speakerToken);

			expectMeetError(response, errorParticipantUpdateInProgress(speaker, roomData.room.roomId));
			expect(livekitService.stopAgent).toHaveBeenCalledTimes(1);
			expect(
				await container
					.get(AiAssistantStateService)
					.countParticipants(roomData.room.roomId, MeetAssistantCapabilityName.LIVE_CAPTIONS)
			).toBe(0);
			expect((await topicsOf(speaker)).subscribe).toBeUndefined();
		});
	});
});
