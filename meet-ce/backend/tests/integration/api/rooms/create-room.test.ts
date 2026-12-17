/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import {
	MeetChatHistory,
	MeetRecordingAudioCodec,
	MeetRecordingAutoStartMode,
	MeetRecordingEncodingOptions,
	MeetRecordingEncodingPreset,
	MeetRecordingLayout,
	MeetRecordingVideoCodec,
	MEET_PERMISSION_KEYS,
	MeetRoomDeletionPolicyWithMeeting,
	MeetRoomDeletionPolicyWithRecordings
} from '@openvidu-meet/typings';
import { Express } from 'express';
import ms from 'ms';
import request from 'supertest';
import { INTERNAL_CONFIG } from '../../../../src/config/internal-config.js';
import { MEET_ENV } from '../../../../src/environment.js';
import {
	DEFAULT_RECORDING_ENCODING_PRESET,
	DEFAULT_RECORDING_LAYOUT,
	expectExtraFieldsInResponse,
	expectValidRoom,
	expectValidationError
} from '../../../helpers/assertion-helpers.js';
import {
	createRoom,
	deleteAllRooms,
	getFullPath,
	getRoom,
	getRoomConfig,
	getRooms,
	startTestServer
} from '../../../helpers/request-helpers.js';

const ROOMS_PATH = getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms`);

describe('Room API Tests', () => {
	const validAutoDeletionDate = Date.now() + ms('2h');

	let app: Express;

	beforeAll(async () => {
		app = await startTestServer();
	});

	afterAll(async () => {
		await deleteAllRooms();
	});

	describe('Room Creation Tests', () => {
		it('Should create a room with default name when roomName is omitted', async () => {
			const room = await createRoom();
			expectValidRoom(room, 'Room');
			expectExtraFieldsInResponse(room);
		});

		it('Should answer 201 with a Location header pointing to the created room', async () => {
			const response = await request(app)
				.post(ROOMS_PATH)
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.send({ roomName: 'Weekly sync' });

			expect(response.status).toBe(201);
			expect(response.headers.location).toMatch(new RegExp(`${ROOMS_PATH}/${response.body.roomId}$`));
		});

		it('Should create a room without autoDeletionDate (default behavior)', async () => {
			const room = await createRoom({
				roomName: 'Test Room'
			});
			expectValidRoom(room, 'Test Room');
			expectExtraFieldsInResponse(room);
		});

		it('Should create a room with a valid autoDeletionDate', async () => {
			const room = await createRoom({
				autoDeletionDate: validAutoDeletionDate,
				roomName: 'Room'
			});

			expectValidRoom(room, 'Room', { roomIdPrefix: 'room', autoDeletionDate: validAutoDeletionDate });
			expectExtraFieldsInResponse(room);
		});

		it('Should create a room when sending full valid payload', async () => {
			const payload = {
				roomName: 'Example Room',
				autoDeletionDate: validAutoDeletionDate,
				autoDeletionPolicy: {
					withMeeting: MeetRoomDeletionPolicyWithMeeting.FORCE,
					withRecordings: MeetRoomDeletionPolicyWithRecordings.FORCE
				},
				config: {
					recording: {
						enabled: false,
						layout: MeetRecordingLayout.GRID,
						encoding: MeetRecordingEncodingPreset.H264_720P_30
					},
					chat: { enabled: false },
					virtualBackground: { enabled: true },
					e2ee: { enabled: true },
					broadcast: {
						enabled: false,
						destinations: [],
						layout: MeetRecordingLayout.GRID,
						encoding: MeetRecordingEncodingPreset.H264_720P_30
					},
					captions: { enabled: false },
					raiseHand: { enabled: true },
					file: { enabled: true },
					reactions: { enabled: true }
				}
			};

			const room = await createRoom(payload);

			expectValidRoom(room, 'Example Room', {
				roomIdPrefix: 'example_room',
				autoDeletionDate: validAutoDeletionDate,
				autoDeletionPolicy: payload.autoDeletionPolicy
			});
			expectExtraFieldsInResponse(room);
		});

		it('Should create a room when sending a partial autoDeletionPolicy', async () => {
			const createWithPolicy = async (autoDeletionPolicy: Record<string, string>) => {
				const response = await request(app)
					.post(ROOMS_PATH)
					.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
					.send({
						roomName: 'Partial Policy Room',
						autoDeletionDate: validAutoDeletionDate,
						autoDeletionPolicy
					})
					.expect(201);
				return response.body.autoDeletionPolicy;
			};

			expect(await createWithPolicy({ withMeeting: MeetRoomDeletionPolicyWithMeeting.FORCE })).toEqual({
				withMeeting: MeetRoomDeletionPolicyWithMeeting.FORCE,
				withRecordings: MeetRoomDeletionPolicyWithRecordings.CLOSE
			});

			expect(await createWithPolicy({ withRecordings: MeetRoomDeletionPolicyWithRecordings.FORCE })).toEqual({
				withMeeting: MeetRoomDeletionPolicyWithMeeting.WHEN_MEETING_ENDS,
				withRecordings: MeetRoomDeletionPolicyWithRecordings.FORCE
			});
		});

		it('Should create a room when sending partial config', async () => {
			const payload = {
				roomName: 'Partial Config Room',
				autoDeletionDate: validAutoDeletionDate,
				config: {
					recording: {
						enabled: false
					},
					captions: {
						enabled: true
					},
					raiseHand: { enabled: true },
					file: { enabled: true },
					reactions: { enabled: true }
				}
			};

			const room = await createRoom(payload);

			const expectedConfig = {
				recording: {
					enabled: false,
					layout: MeetRecordingLayout.GRID, // Default value
					encoding: MeetRecordingEncodingPreset.H264_720P_30 // Default value
				},
				chat: { enabled: true }, // Default value
				virtualBackground: { enabled: true }, // Default value
				e2ee: { enabled: false }, // Default value
				broadcast: {
					enabled: false,
					destinations: [],
					layout: MeetRecordingLayout.GRID,
					encoding: MeetRecordingEncodingPreset.H264_720P_30
				},
				captions: { enabled: true },
				raiseHand: { enabled: true },
				file: { enabled: true },
				reactions: { enabled: true }
			};
			expectValidRoom(room, 'Partial Config Room', {
				roomIdPrefix: 'partial_config_room',
				autoDeletionDate: validAutoDeletionDate
			});
			expectExtraFieldsInResponse(room);
			const response = await getRoom(room.roomId, undefined, 'config');
			expectValidRoom(response.body, 'Partial Config Room', {
				roomIdPrefix: 'partial_config_room',
				config: expectedConfig,
				autoDeletionDate: validAutoDeletionDate
			});
		});

		it('Should create a room when sending partial config with two fields', async () => {
			const payload = {
				roomName: 'Partial Config Room',
				autoDeletionDate: validAutoDeletionDate,
				config: {
					chat: {
						enabled: false
					},
					virtualBackground: {
						enabled: false
					}
				}
			};

			const room = await createRoom(payload);

			const expectedConfig = {
				recording: {
					enabled: true, // Default value
					layout: MeetRecordingLayout.GRID, // Default value
					encoding: MeetRecordingEncodingPreset.H264_720P_30 // Default value
				},
				chat: { enabled: false },
				virtualBackground: { enabled: false },
				e2ee: { enabled: false }, // Default value
				broadcast: {
					enabled: false,
					destinations: [],
					layout: MeetRecordingLayout.GRID,
					encoding: MeetRecordingEncodingPreset.H264_720P_30
				},
				captions: { enabled: true }, // Default value
				raiseHand: { enabled: true },
				file: { enabled: true },
				reactions: { enabled: true }
			};
			expectValidRoom(room, 'Partial Config Room', {
				roomIdPrefix: 'partial_config_room',
				autoDeletionDate: validAutoDeletionDate
			});
			expectExtraFieldsInResponse(room);
			const response = await getRoom(room.roomId, undefined, 'config');
			expectValidRoom(response.body, 'Partial Config Room', {
				roomIdPrefix: 'partial_config_room',
				config: expectedConfig,
				autoDeletionDate: validAutoDeletionDate
			});
		});

		it('Should save the chat of a room created without config', async () => {
			const room = await createRoom({ roomName: 'Chat saved by default' });

			expect((await getRoomConfig(room.roomId)).body.chat).toEqual({
				enabled: true,
				persist: true,
				history: 'current_meeting'
			});
		});

		it('Should save the chat of a room whose chat object omits the saving setting', async () => {
			const room = await createRoom({
				roomName: 'Chat object with its switch only',
				config: { chat: { enabled: true } }
			});

			expect((await getRoomConfig(room.roomId)).body.chat).toEqual({
				enabled: true,
				persist: true,
				history: 'current_meeting'
			});
		});

		it('Should keep the saving setting of a room created with chat saving off', async () => {
			const room = await createRoom({
				roomName: 'Chat not saved',
				config: { chat: { enabled: true, persist: false } }
			});

			expect((await getRoomConfig(room.roomId)).body.chat).toEqual({
				enabled: true,
				persist: false,
				history: 'current_meeting'
			});
		});

		it('Should share files in a room created without config', async () => {
			const room = await createRoom({ roomName: 'Files by default' });

			expect((await getRoomConfig(room.roomId)).body.file).toEqual({ enabled: true });
		});

		it('Should keep the file setting of a room created with files off', async () => {
			const room = await createRoom({ roomName: 'Files off', config: { file: { enabled: false } } });

			expect((await getRoomConfig(room.roomId)).body.file).toEqual({ enabled: false });
		});

		it('Should fail when file carries no switch and create no room', async () => {
			const response = await request(app)
				.post(ROOMS_PATH)
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.send({ roomName: 'File without switch', config: { file: {} } })
				.expect(422);

			expectValidationError(response, 'config.file.enabled', 'Required');
		});

		it('Should fail when chat.persist is not a boolean and create no room', async () => {
			const response = await request(app)
				.post(ROOMS_PATH)
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.send({ roomName: 'Invalid persist', config: { chat: { enabled: true, persist: 'true' } } })
				.expect(422);

			expectValidationError(response, 'config.chat.persist', 'Expected boolean, received string');
		});

		it('Should keep the chat history setting of a room created with it', async () => {
			const room = await createRoom({
				roomName: 'Chat history of all meetings',
				config: { chat: { enabled: true, history: MeetChatHistory.ALL_MEETINGS } }
			});

			expect((await getRoomConfig(room.roomId)).body.chat).toEqual({
				enabled: true,
				persist: true,
				history: 'all_meetings'
			});
		});

		it('Should fail when chat.history is not one of its values and create no room', async () => {
			const roomName = `Invalid history ${Date.now()}`;
			const response = await request(app)
				.post(ROOMS_PATH)
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.send({ roomName, config: { chat: { enabled: true, history: 'forever' } } })
				.expect(422);

			expect(JSON.stringify(response.body.details)).toContain('config.chat.history');
			expect((await getRooms({ roomName })).body.rooms).toHaveLength(0);
		});

		it('should not include config nor roles properties by default (extraFields not specified)', async () => {
			const room = await createRoom({
				roomName: 'Default Room'
			});

			// config and roles should not be in the response by default
			expect(room.config).toBeUndefined();
			expect(room.roles).toBeUndefined();
			// But _extraFields metadata should be present and list both extra fields
			expect((room as any)._extraFields).toBeDefined();
			expect((room as any)._extraFields).toContain('config');
			expect((room as any)._extraFields).toContain('roles');
			expect((room as any)._extraFields.length).toBe(2);
		});

		it('should include extra fields when X-ExtraFields header is provided', async () => {
			const room = await createRoom(
				{
					roomName: 'Extra Fields Room'
				},
				undefined,
				{ xExtraFields: 'config,roles' }
			);

			// config and roles should be present when requested via extraFields
			expect(room.config).toBeDefined();
			expect(room.config.recording.layout).toBe(DEFAULT_RECORDING_LAYOUT);
			expect(room.roles).toBeDefined();
			expect(room.roles.moderator.permissions).toBeDefined();
			expect(room.roles.speaker.permissions).toBeDefined();
			expect((room as any)._extraFields).toContain('config');
			expect((room as any)._extraFields).toContain('roles');
			expect((room as any)._extraFields.length).toBe(2);
		});

		it('should include only the requested extra field (roles) when X-ExtraFields=roles', async () => {
			const room = await createRoom(
				{
					roomName: 'Roles Only Room'
				},
				undefined,
				{ xExtraFields: 'roles' }
			);

			// Only roles should be present; config remains excluded
			expect(room.roles).toBeDefined();
			expect(room.config).toBeUndefined();
			expect((room as any)._extraFields).toContain('roles');
		});

		it('should filter fields when x-Fields header is provided', async () => {
			const room = await createRoom(undefined, undefined, { xFields: 'roomName' });

			expect(Object.keys(room).length).toBe(2); // roomName + _extraFields
			expect(room.roomName).toBeDefined();
			expect((room as any)._extraFields).toBeDefined();
			// Config should not be present even though we're filtering fields
			expect(room.config).toBeUndefined();
		});

		it('should include extra fields even when fields filter is applied', async () => {
			const room = await createRoom(undefined, undefined, { xFields: 'roomId,config', xExtraFields: 'config' });

			// Should only have roomId, config, and _extraFields
			expect(Object.keys(room).length).toBe(3);
			expect(room.roomId).toBeDefined();
			expect(room.config).toBeDefined();
			expect((room as any)._extraFields).toContain('config');
			expect((room as any)._extraFields).toContain('roles');
			expect((room as any)._extraFields.length).toBe(2);
		});

		it('should not include config if filter fields are provided without config but should include it with extraFields', async () => {
			const room = await createRoom(undefined, undefined, { xFields: 'roomName', xExtraFields: 'config' });

			expect(Object.keys(room).length).toBe(3); // roomName, config, _extraFields
			expect(room.roomName).toBeDefined();
			expect(room.config).toBeDefined();
			expect((room as any)._extraFields).toBeDefined();
		});
	});

	describe('Room Name Sanitization Tests', () => {
		it('should create room with Spanish characters and generate sanitized roomId', async () => {
			const room = await createRoom({
				roomName: 'Habitación José'
			});
			expectValidRoom(room, 'Habitación José', { roomIdPrefix: 'habitacion_jose' });
		});

		it('should create room with German umlauts and generate sanitized roomId', async () => {
			const room = await createRoom({
				roomName: 'Café Müller'
			});
			expectValidRoom(room, 'Café Müller', { roomIdPrefix: 'cafe_muller' });
		});

		it('should create room with French accents and generate sanitized roomId', async () => {
			const room = await createRoom({
				roomName: 'Réunion François'
			});
			expectValidRoom(room, 'Réunion François', { roomIdPrefix: 'reunion_francois' });
		});

		it('should create room with uppercase letters and convert to lowercase in roomId', async () => {
			const room = await createRoom({
				roomName: 'MY ROOM'
			});
			expectValidRoom(room, 'MY ROOM', { roomIdPrefix: 'my_room' });
		});

		it('should create room with mixed case and convert to lowercase in roomId', async () => {
			const room = await createRoom({
				roomName: 'MyRoom123'
			});
			expectValidRoom(room, 'MyRoom123', { roomIdPrefix: 'myroom123' });
		});

		it('should create room with hyphens and convert to underscores in roomId', async () => {
			const room = await createRoom({
				roomName: 'my-test-room'
			});
			expectValidRoom(room, 'my-test-room', { roomIdPrefix: 'my_test_room' });
		});

		it('should create room with spaces and convert to underscores in roomId', async () => {
			const room = await createRoom({
				roomName: 'My Test Room'
			});
			expectValidRoom(room, 'My Test Room', { roomIdPrefix: 'my_test_room' });
		});

		it('should create room with multiple consecutive spaces and normalize in roomId', async () => {
			const room = await createRoom({
				roomName: 'My    Test    Room'
			});
			expectValidRoom(room, 'My Test Room', { roomIdPrefix: 'my_test_room' });
		});

		it('should create room with special characters and remove them in roomId', async () => {
			const room = await createRoom({
				roomName: 'Room@#$%^&*()123'
			});
			expectValidRoom(room, 'Room@#$%^&*()123', { roomIdPrefix: 'room123' });
		});

		it('should create room with emojis and remove them in roomId', async () => {
			const room = await createRoom({
				roomName: 'Meeting 🎉 Room'
			});
			expectValidRoom(room, 'Meeting 🎉 Room', { roomIdPrefix: 'meeting_room' });
		});

		it('should create room with leading/trailing underscores and remove them in roomId', async () => {
			const room = await createRoom({
				roomName: '__test_room__'
			});
			expectValidRoom(room, '__test_room__', { roomIdPrefix: 'test_room' });
		});

		it('should create room with leading/trailing hyphens and remove them in roomId', async () => {
			const room = await createRoom({
				roomName: '--test-room--'
			});
			expectValidRoom(room, '--test-room--', { roomIdPrefix: 'test_room' });
		});

		it('should create room with multiple consecutive hyphens/underscores and normalize in roomId', async () => {
			const room = await createRoom({
				roomName: 'test___---room'
			});
			expectValidRoom(room, 'test___---room', { roomIdPrefix: 'test_room' });
		});

		it('should create room with numbers and preserve them in roomId', async () => {
			const room = await createRoom({
				roomName: 'Room 123 456'
			});
			expectValidRoom(room, 'Room 123 456', { roomIdPrefix: 'room_123_456' });
		});

		it('should create room with mix of all sanitization rules', async () => {
			const room = await createRoom({
				roomName: 'SALA--Médica  #2024  (Niños)'
			});
			expectValidRoom(room, 'SALA--Médica #2024 (Niños)', { roomIdPrefix: 'sala_medica_2024_ninos' });
		});

		it('should create room with Portuguese characters and generate sanitized roomId', async () => {
			const room = await createRoom({
				roomName: 'Reunião São Paulo'
			});
			expectValidRoom(room, 'Reunião São Paulo', { roomIdPrefix: 'reuniao_sao_paulo' });
		});

		it('should create room with Scandinavian characters and generate sanitized roomId', async () => {
			const room = await createRoom({
				roomName: 'Møde Åse'
			});
			expectValidRoom(room, 'Møde Åse', { roomIdPrefix: 'mde_ase' });
		});

		it('should create room with Chinese characters and use default "room" prefix', async () => {
			const room = await createRoom({
				roomName: '会议室'
			});
			expectValidRoom(room, '会议室', { roomIdPrefix: 'room' });
		});

		it('should create room with only special characters and use default "room" prefix', async () => {
			const room = await createRoom({
				roomName: '@#$%^&*()'
			});
			expectValidRoom(room, '@#$%^&*()', { roomIdPrefix: 'room' });
		});

		it('should create room with emojis only and use default "room" prefix', async () => {
			const room = await createRoom({
				roomName: '🎉🎊🎈'
			});
			expectValidRoom(room, '🎉🎊🎈', { roomIdPrefix: 'room' });
		});
	});

	describe('Recording Encoding Configuration Tests', () => {
		it('Should create a room without encoding and return default value', async () => {
			const payload = {
				roomName: 'Room without encoding',
				config: {
					recording: {
						enabled: true
						// No encoding specified
					}
				}
			};

			const room = await createRoom(payload);

			const expectedConfig = {
				recording: {
					enabled: true,
					layout: DEFAULT_RECORDING_LAYOUT,
					encoding: DEFAULT_RECORDING_ENCODING_PRESET
				},
				chat: { enabled: true },
				virtualBackground: { enabled: true },
				e2ee: { enabled: false },
				broadcast: {
					enabled: false,
					destinations: [],
					layout: MeetRecordingLayout.GRID,
					encoding: MeetRecordingEncodingPreset.H264_720P_30
				},
				captions: { enabled: true },
				raiseHand: { enabled: true },
				file: { enabled: true },
				reactions: { enabled: true }
			};
			expectValidRoom(room, 'Room without encoding', { roomIdPrefix: 'room_without_encoding' });
			expectExtraFieldsInResponse(room);

			const response = await getRoom(room.roomId, undefined, 'config');
			expectValidRoom(response.body, 'Room without encoding', {
				roomIdPrefix: 'room_without_encoding',
				config: expectedConfig
			});
		});

		it('Should create a room with H264_1080P_30 encoding preset', async () => {
			const payload = {
				roomName: '1080p Preset Room',
				config: {
					recording: {
						enabled: true,
						encoding: MeetRecordingEncodingPreset.H264_1080P_30
					}
				}
			};

			const room = await createRoom(payload);

			const expectedConfig = {
				recording: {
					enabled: true,
					layout: DEFAULT_RECORDING_LAYOUT,
					encoding: MeetRecordingEncodingPreset.H264_1080P_30
				},
				chat: { enabled: true },
				virtualBackground: { enabled: true },
				e2ee: { enabled: false },
				broadcast: {
					enabled: false,
					destinations: [],
					layout: MeetRecordingLayout.GRID,
					encoding: MeetRecordingEncodingPreset.H264_720P_30
				},
				captions: { enabled: true },
				raiseHand: { enabled: true },
				file: { enabled: true },
				reactions: { enabled: true }
			};
			expectValidRoom(room, '1080p Preset Room', { roomIdPrefix: '1080p_preset_room' });
			const response = await getRoom(room.roomId, undefined, 'config');
			expectValidRoom(response.body, '1080p Preset Room', {
				roomIdPrefix: '1080p_preset_room',
				config: expectedConfig
			});
		});

		it('Should create a room with PORTRAIT_H264_720P_30 encoding preset', async () => {
			const payload = {
				roomName: 'Portrait 720p Room',
				config: {
					recording: {
						enabled: true,
						encoding: MeetRecordingEncodingPreset.PORTRAIT_H264_720P_30
					}
				}
			};

			const room = await createRoom(payload);

			const expectedConfig = {
				recording: {
					enabled: true,
					layout: DEFAULT_RECORDING_LAYOUT,
					encoding: MeetRecordingEncodingPreset.PORTRAIT_H264_720P_30
				},
				chat: { enabled: true },
				virtualBackground: { enabled: true },
				e2ee: { enabled: false },
				broadcast: {
					enabled: false,
					destinations: [],
					layout: MeetRecordingLayout.GRID,
					encoding: MeetRecordingEncodingPreset.H264_720P_30
				},
				captions: { enabled: true },
				raiseHand: { enabled: true },
				file: { enabled: true },
				reactions: { enabled: true }
			};
			expectValidRoom(room, 'Portrait 720p Room', { roomIdPrefix: 'portrait_720p_room' });
			const response = await getRoom(room.roomId, undefined, 'config');
			expectValidRoom(response.body, 'Portrait 720p Room', {
				roomIdPrefix: 'portrait_720p_room',
				config: expectedConfig
			});
		});

		it('Should create a room with advanced encoding options - both video and audio', async () => {
			const payload = {
				roomName: 'Full Advanced Encoding Room',
				config: {
					recording: {
						enabled: true,
						encoding: {
							video: {
								width: 1280,
								height: 720,
								framerate: 60,
								codec: MeetRecordingVideoCodec.H264_HIGH,
								bitrate: 3000,
								keyFrameInterval: 2,
								depth: 24
							},
							audio: {
								codec: MeetRecordingAudioCodec.AAC,
								bitrate: 192,
								frequency: 44100
							}
						} as MeetRecordingEncodingOptions
					}
				}
			};

			const room = await createRoom(payload);

			const expectedConfig = {
				recording: {
					enabled: true,
					layout: MeetRecordingLayout.GRID,
					encoding: {
						video: {
							width: 1280,
							height: 720,
							framerate: 60,
							codec: MeetRecordingVideoCodec.H264_HIGH,
							bitrate: 3000,
							keyFrameInterval: 2,
							depth: 24
						},
						audio: {
							codec: MeetRecordingAudioCodec.AAC,
							bitrate: 192,
							frequency: 44100
						}
					}
				},
				chat: { enabled: true },
				virtualBackground: { enabled: true },
				e2ee: { enabled: false },
				broadcast: {
					enabled: false,
					destinations: [],
					layout: MeetRecordingLayout.GRID,
					encoding: MeetRecordingEncodingPreset.H264_720P_30
				},
				captions: { enabled: true },
				raiseHand: { enabled: true },
				file: { enabled: true },
				reactions: { enabled: true }
			};
			expectValidRoom(room, 'Full Advanced Encoding Room', { roomIdPrefix: 'full_advanced_encoding_room' });
			const response = await getRoom(room.roomId, undefined, 'config');
			expectValidRoom(response.body, 'Full Advanced Encoding Room', {
				roomIdPrefix: 'full_advanced_encoding_room',
				config: expectedConfig
			});
		});
	});

	describe('Room Roles Tests', () => {
		const SPEAKER_GRANTED = [
			'recordingList',
			'recordingPlay',
			'recordingDownload',
			'meetingJoin',
			'meetingRead',
			'participantSendReaction',
			'mediaPublishAudio',
			'mediaPublishVideo',
			'mediaShareScreen',
			'mediaChangeVirtualBackground',
			'chatRead',
			'chatWrite',
			'fileShare'
		];
		const SPEAKER_DENIED = [
			'recordingControl',
			'recordingDelete',
			'broadcastControl',
			'broadcastEdit',
			'roomShareAccessLinks',
			'participantPromote',
			'participantKick',
			'participantMute',
			'participantLowerHand',
			'accessBypassLock',
			'waitingParticipantAdmin',
			'meetingEnd',
			'chatAdmin'
		];
		const permissionsOf = (granted: string[], denied: string[]) => ({
			...Object.fromEntries(granted.map((key) => [key, true])),
			...Object.fromEntries(denied.map((key) => [key, false]))
		});

		it('should grant the moderator role all 26 permissions and the speaker role its 13 by default', async () => {
			const room = await createRoom({ roomName: 'default-roles' }, undefined, { xExtraFields: 'roles' });

			expect(MEET_PERMISSION_KEYS).toHaveLength(26);
			expect(room.roles.moderator.permissions).toMatchObject(permissionsOf([...MEET_PERMISSION_KEYS], []));
			expect(room.roles.speaker.permissions).toMatchObject(permissionsOf(SPEAKER_GRANTED, SPEAKER_DENIED));
			expect([...SPEAKER_GRANTED, ...SPEAKER_DENIED].sort()).toEqual([...MEET_PERMISSION_KEYS].sort());
		});

		it('should override only the given permissions of a role and keep the other defaults', async () => {
			const room = await createRoom(
				{ roomName: 'speaker-records', roles: { speaker: { permissions: { recordingControl: true } } } },
				undefined,
				{ xExtraFields: 'roles' }
			);

			expect(room.roles.speaker.permissions).toMatchObject(
				permissionsOf(
					[...SPEAKER_GRANTED, 'recordingControl'],
					SPEAKER_DENIED.filter((key) => key !== 'recordingControl')
				)
			);
			expect(room.roles.moderator.permissions).toMatchObject(permissionsOf([...MEET_PERMISSION_KEYS], []));
		});

		it('should fail when a permission of a role is not a boolean', async () => {
			const response = await request(app)
				.post(ROOMS_PATH)
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.send({ roles: { moderator: { permissions: { chatWrite: 'yes' } } } });

			expect(response.status).toBe(422);
		});
	});

	describe('Room Lock Tests', () => {
		const createRoomRequest = (lock: unknown) =>
			request(app)
				.post(ROOMS_PATH)
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.send({ roomName: 'locked-room-config', access: { lock } });

		it('should create a room unlocked by default', async () => {
			const room = await createRoom({ roomName: 'locked-room-default' });

			expect(room.access.lock).toEqual({ enabled: false });
		});

		it('should store the switch and the message of the lock', async () => {
			const response = await createRoomRequest({ enabled: true, message: 'Please wait' }).expect(201);

			expect(response.body.access.lock).toEqual({ enabled: true, message: 'Please wait' });
		});

		it('should accept a message of 500 characters', async () => {
			const message = 'a'.repeat(500);
			const response = await createRoomRequest({ enabled: true, message }).expect(201);

			expect(response.body.access.lock.message).toBe(message);
		});

		it('should create the room without a message when the message is null', async () => {
			const response = await createRoomRequest({ enabled: true, message: null }).expect(201);

			expect(response.body.access.lock).toEqual({ enabled: true });
		});

		it('should fail when the lock carries no switch', async () => {
			const response = await createRoomRequest({ message: 'Please wait' });

			expectValidationError(response, 'access.lock.enabled', 'Required');
		});

		it('should fail when the message has 501 characters', async () => {
			const response = await createRoomRequest({ enabled: true, message: 'a'.repeat(501) });

			expectValidationError(response, 'access.lock.message', 'Must not exceed 500 characters');
		});
	});

	describe('Room Creation Validation failures', () => {
		it('should fail when autoDeletionDate is negative', async () => {
			const payload = {
				autoDeletionDate: -5000,
				roomName: 'TestRoom'
			};

			const response = await request(app)
				.post(ROOMS_PATH)
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.send(payload)
				.expect(422);

			// Check that the error message contains the positive number validation
			expect(response.body.error).toContain('Unprocessable Entity');
			expect(JSON.stringify(response.body.details)).toContain('autoDeletionDate must be a positive integer');
		});

		it('should fail when autoDeletionDate is less than 1 hour in the future', async () => {
			const payload = {
				autoDeletionDate: Date.now() + ms('30m'),
				roomName: 'TestRoom'
			};

			const response = await request(app)
				.post(ROOMS_PATH)
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.send(payload)
				.expect(422);

			expect(response.body.error).toContain('Unprocessable Entity');
			expect(JSON.stringify(response.body.details)).toContain(
				`autoDeletionDate must be at least ${INTERNAL_CONFIG.MIN_ROOM_AUTO_DELETE_DURATION} in the future`
			);
		});

		it('should fail when autoDeletionDate is not a number (string provided)', async () => {
			const payload = {
				autoDeletionDate: 'not-a-number',
				roomName: 'TestRoom'
			};

			const response = await request(app)
				.post(ROOMS_PATH)
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.send(payload)
				.expect(422);

			expect(JSON.stringify(response.body.details)).toContain('Expected number');
		});

		it('should fail when autoDeletionDate is a boolean', async () => {
			const payload = {
				autoDeletionDate: true,
				roomName: 'TestRoom'
			};

			const response = await request(app)
				.post(ROOMS_PATH)
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.send(payload)
				.expect(422);

			expect(JSON.stringify(response.body.details)).toContain('Expected number');
		});

		it('should fail when autoDeletionDate is omitted but provided as null', async () => {
			const payload = {
				autoDeletionDate: null,
				roomName: 'TestRoom'
			};

			const response = await request(app)
				.post(ROOMS_PATH)
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.send(payload)
				.expect(422);

			expect(JSON.stringify(response.body.details)).toContain('Expected number');
		});

		it('should fail when autoDeletionPolicy is not an object (string provided)', async () => {
			const payload = {
				roomName: 'TestRoom',
				autoDeletionDate: validAutoDeletionDate,
				autoDeletionPolicy: 'invalid-policy'
			};

			const response = await request(app)
				.post(ROOMS_PATH)
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.send(payload)
				.expect(422);

			expect(JSON.stringify(response.body.details)).toContain('Expected object');
		});

		it('should fail when autoDeletionPolicy has invalid structure', async () => {
			const payload = {
				roomName: 'TestRoom',
				autoDeletionDate: validAutoDeletionDate,
				autoDeletionPolicy: {
					withMeeting: 'invalid-value',
					withRecordings: MeetRoomDeletionPolicyWithRecordings.CLOSE
				}
			};

			const response = await request(app)
				.post(ROOMS_PATH)
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.send(payload)
				.expect(422);

			expect(JSON.stringify(response.body.details)).toContain('Invalid enum value');
		});

		it('should fail when autoDeletionPolicy.withMeeting has FAIL policy', async () => {
			const payload = {
				roomName: 'TestRoom',
				autoDeletionDate: validAutoDeletionDate,
				autoDeletionPolicy: {
					withMeeting: MeetRoomDeletionPolicyWithMeeting.FAIL,
					withRecordings: MeetRoomDeletionPolicyWithRecordings.CLOSE
				}
			};

			const response = await request(app)
				.post(ROOMS_PATH)
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.send(payload)
				.expect(422);

			expect(JSON.stringify(response.body.details)).toContain(
				'FAIL policy is not allowed for withMeeting auto-deletion policy'
			);
		});

		it('should fail when autoDeletionPolicy.withRecordings has FAIL policy', async () => {
			const payload = {
				roomName: 'TestRoom',
				autoDeletionDate: validAutoDeletionDate,
				autoDeletionPolicy: {
					withMeeting: MeetRoomDeletionPolicyWithMeeting.WHEN_MEETING_ENDS,
					withRecordings: MeetRoomDeletionPolicyWithRecordings.FAIL
				}
			};

			const response = await request(app)
				.post(ROOMS_PATH)
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.send(payload)
				.expect(422);

			expect(JSON.stringify(response.body.details)).toContain(
				'FAIL policy is not allowed for withRecordings auto-deletion policy'
			);
		});

		it('should fail when roomName is not a string (number provided)', async () => {
			const payload = {
				roomName: 12345,
				autoDeletionDate: validAutoDeletionDate
			};

			const response = await request(app)
				.post(ROOMS_PATH)
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.send(payload)
				.expect(422);

			expect(JSON.stringify(response.body.details)).toContain('Expected string');
		});

		it('should fail when roomName is a boolean', async () => {
			const payload = {
				roomName: false,
				autoDeletionDate: validAutoDeletionDate
			};

			const response = await request(app)
				.post(ROOMS_PATH)
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.send(payload)
				.expect(422);

			expect(JSON.stringify(response.body.details)).toContain('Expected string');
		});

		it('should fail when config is not an object (string provided)', async () => {
			const payload = {
				roomName: 'TestRoom',
				autoDeletionDate: validAutoDeletionDate,
				config: 'invalid-config'
			};

			const response = await request(app)
				.post(ROOMS_PATH)
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.send(payload)
				.expect(422);

			expect(JSON.stringify(response.body.details)).toContain('Expected object');
		});

		it('should fail when config has an invalid structure', async () => {
			// Assuming config expects each sub-property to be an object with a boolean "enabled",
			// here we deliberately use an invalid structure.
			const payload = {
				roomName: 'TestRoom',
				autoDeletionDate: validAutoDeletionDate,
				config: {
					recording: {
						enabled: 'yes' // invalid boolean
					},
					chat: { enabled: true },
					virtualBackground: { enabled: true }
				}
			};

			const response = await request(app)
				.post(ROOMS_PATH)
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.send(payload)
				.expect(422);

			expect(JSON.stringify(response.body.details)).toContain('Expected boolean');
		});

		it('should fail when the auto-start threshold is unreachable for maxParticipants', async () => {
			const payload = {
				roomName: 'TestRoom',
				config: {
					maxParticipants: 1,
					recording: {
						enabled: true,
						autoStart: MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS
					}
				}
			};

			const response = await request(app)
				.post(ROOMS_PATH)
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.send(payload)
				.expect(422);

			expect(response.body.error).toBe('Room Error');
			expect(response.body.message).toContain(
				`Recording auto-start '${MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS}'`
			);
		});

		it('should fail with invalid JSON payload', async () => {
			// In this case, instead of sending JSON object, send an invalid JSON string.
			const response = await request(app)
				.post(ROOMS_PATH)
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.set('Content-Type', 'application/json')
				.send('{"roomName": "TestRoom",') // invalid JSON syntax
				.expect(400);

			expect(response.body.error).toContain('Bad Request');
			expect(response.body.message).toContain('Malformed body');
		});

		it('should fail when roomName is too long', async () => {
			const longRoomId = 'a'.repeat(51);
			const payload = {
				roomName: longRoomId,
				autoDeletionDate: validAutoDeletionDate
			};

			const response = await request(app)
				.post(ROOMS_PATH)
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.send(payload)
				.expect(422);

			expect(JSON.stringify(response.body.details)).toContain('roomName cannot exceed 50 characters');
		});

		describe('Encoding Validation Failures', () => {
			it('Should reject room with video-only encoding (audio required)', async () => {
				const payload = {
					roomName: 'Video Only Encoding Room',
					config: {
						recording: {
							enabled: true,
							encoding: {
								video: {
									width: 1920,
									height: 1080,
									framerate: 30,
									codec: MeetRecordingVideoCodec.H264_MAIN,
									bitrate: 4500,
									keyFrameInterval: 4,
									depth: 24
								}
								// No audio encoding
							} as MeetRecordingEncodingOptions
						}
					}
				};

				const response = await request(app)
					.post(ROOMS_PATH)
					.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
					.send(payload)
					.expect(422);

				expectValidationError(
					response,
					'config.recording.encoding',
					'Both video and audio configuration must be provided'
				);
			});

			it('Should reject room with audio-only encoding (video required)', async () => {
				const payload = {
					roomName: 'Audio Only Encoding Room',
					config: {
						recording: {
							enabled: true,
							encoding: {
								// No video encoding
								audio: {
									codec: MeetRecordingAudioCodec.OPUS,
									bitrate: 128,
									frequency: 48000
								}
							} as MeetRecordingEncodingOptions
						}
					}
				};

				const response = await request(app)
					.post(ROOMS_PATH)
					.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
					.send(payload)
					.expect(422);
				expectValidationError(
					response,
					'config.recording.encoding',
					'Both video and audio configuration must be provided'
				);
			});
			it('Should fail when encoding preset is invalid', async () => {
				const payload = {
					roomName: 'Invalid Preset',
					config: {
						recording: {
							enabled: true,
							encoding: 'INVALID_PRESET'
						}
					}
				};

				const response = await request(app)
					.post(ROOMS_PATH)
					.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
					.send(payload)
					.expect(422);

				expect(JSON.stringify(response.body.details)).toContain('Invalid encoding preset');
			});

			it('Should fail when video encoding has missing required fields', async () => {
				const payload = {
					roomName: 'Missing Video Fields',
					config: {
						recording: {
							enabled: true,
							encoding: {
								video: {
									width: 1920
									// Missing height, framerate, codec, bitrate
								},
								audio: {
									codec: 'OPUS',
									bitrate: 128,
									frequency: 48000
								}
							}
						}
					}
				};

				const response = await request(app)
					.post(ROOMS_PATH)
					.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
					.send(payload)
					.expect(422);

				// Partial video config - missing required fields
				expect(JSON.stringify(response.body.details)).toContain(
					'When video encoding is provided, required fields are missing'
				);
			});

			it('Should fail when audio encoding has missing required fields', async () => {
				const payload = {
					roomName: 'Missing Audio Fields',
					config: {
						recording: {
							enabled: true,
							encoding: {
								video: {
									width: 1920,
									height: 1080,
									framerate: 30,
									codec: MeetRecordingVideoCodec.H264_MAIN,
									bitrate: 4500,
									keyFrameInterval: 4,
									depth: 24
								},
								audio: {
									codec: 'OPUS'
									// Missing bitrate and frequency
								}
							}
						}
					}
				};

				const response = await request(app)
					.post(ROOMS_PATH)
					.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
					.send(payload)
					.expect(422);

				// Partial audio config - missing required fields
				expect(JSON.stringify(response.body.details)).toContain(
					'When audio encoding is provided, required fields are missing'
				);
			});

			it('Should fail when encoding has neither video nor audio', async () => {
				const payload = {
					roomName: 'Empty Encoding',
					config: {
						recording: {
							enabled: true,
							encoding: {}
						}
					}
				};

				const response = await request(app)
					.post(ROOMS_PATH)
					.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
					.send(payload)
					.expect(422);

				expect(JSON.stringify(response.body.details)).toContain(
					'Both video and audio configuration must be provided when using encoding options'
				);
			});

			it('Should fail when encoding has invalid types', async () => {
				const payload = {
					roomName: 'Invalid Types',
					config: {
						recording: {
							enabled: true,
							encoding: {
								video: {
									width: '1920', // String instead of number
									height: 1080,
									framerate: 30,
									codec: MeetRecordingVideoCodec.H264_MAIN,
									bitrate: 4500
								},
								audio: {
									codec: MeetRecordingAudioCodec.OPUS,
									bitrate: 128,
									frequency: 48000
								}
							}
						}
					}
				};

				const response = await request(app)
					.post(ROOMS_PATH)
					.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
					.send(payload)
					.expect(422);

				expect(JSON.stringify(response.body.details)).toContain('Expected number');
			});
		});
	});
});
