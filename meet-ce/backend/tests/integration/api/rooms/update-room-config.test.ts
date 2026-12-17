import { errorUnreachableRecordingAutoStart } from '../../../../src/models/error.model.js';
import { afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import {
	MeetChatHistory,
	MeetRecordingAudioCodec,
	MeetRecordingAutoStartMode,
	MeetRecordingEncodingOptions,
	MeetRecordingEncodingPreset,
	MeetRecordingLayout,
	MeetRecordingVideoCodec,
	MeetRoomConfig
} from '@openvidu-meet/typings';
import {
	DEFAULT_RECORDING_ENCODING_PRESET,
	expectMeetError,
	expectValidationError
} from '../../../helpers/assertion-helpers.js';
import {
	createRoom,
	deleteAllRooms,
	getRoom,
	getRoomConfig,
	startTestServer,
	updateRoomConfig
} from '../../../helpers/request-helpers.js';
import { setupSingleRoom } from '../../../helpers/test-scenarios.js';

describe('Room API Tests', () => {
	beforeAll(async () => {
		await startTestServer();
	});

	afterEach(async () => {
		// Remove all rooms created
		await deleteAllRooms();
	});

	describe('Update Room Config Tests', () => {
		it('should successfully update room config', async () => {
			const createdRoom = await createRoom({
				roomName: 'update-test',
				config: {
					recording: {
						enabled: true,
						encoding: MeetRecordingEncodingPreset.H264_720P_30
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
				}
			});

			// Update the room config
			const updatedConfig = {
				recording: {
					enabled: false,
					encoding: MeetRecordingEncodingPreset.H264_1080P_60
				},
				chat: { enabled: false },
				virtualBackground: { enabled: false },
				e2ee: { enabled: true },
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
			const updateResponse = await updateRoomConfig(createdRoom.roomId, updatedConfig);

			// Verify update response returns the updated config
			expect(updateResponse.status).toBe(200);
			expect(updateResponse.body).toEqual({
				...updatedConfig,
				initialAudioActive: true, // Creation default, unchanged
				initialVideoActive: true, // Creation default, unchanged
				recording: { ...updatedConfig.recording, layout: MeetRecordingLayout.GRID }, // Layout remains unchanged
				chat: { enabled: false, persist: false, history: 'current_meeting' }, // Encryption turns chat saving off
				captions: { enabled: false } // Encryption turns live captions off
			});

			// Verify with a get request
			const getResponse = await getRoom(createdRoom.roomId, 'config', 'config');
			expect(getResponse.status).toBe(200);
			expect(getResponse.body.config).toEqual({
				...updatedConfig,
				initialAudioActive: true, // Creation default, unchanged
				initialVideoActive: true, // Creation default, unchanged
				recording: { ...updatedConfig.recording, layout: MeetRecordingLayout.GRID }, // Layout remains unchanged
				chat: { enabled: false, persist: false, history: 'current_meeting' }, // Encryption turns chat saving off
				captions: { enabled: false } // Encryption turns live captions off
			});
		});

		it('should update the meeting limits and the recording autoStart mode', async () => {
			const createdRoom = await createRoom({ roomName: 'meeting-config-test' });

			const updateResponse = await updateRoomConfig(createdRoom.roomId, {
				maxParticipants: 10,
				maxDurationMinutes: 60,
				recording: {
					enabled: true,
					autoStart: MeetRecordingAutoStartMode.WHEN_FIRST_PARTICIPANT_JOINS
				}
			});

			expect(updateResponse.status).toBe(200);
			expect(updateResponse.body.maxParticipants).toBe(10);
			expect(updateResponse.body.maxDurationMinutes).toBe(60);
			expect(updateResponse.body.recording).toMatchObject({
				enabled: true,
				autoStart: MeetRecordingAutoStartMode.WHEN_FIRST_PARTICIPANT_JOINS
			});

			// Config updates deep-merge, so an omitted limit/autoStart keeps its value and `null` clears it
			const clearResponse = await updateRoomConfig(createdRoom.roomId, {
				maxParticipants: 5,
				maxDurationMinutes: null,
				recording: {
					enabled: true,
					autoStart: null
				}
			});

			expect(clearResponse.status).toBe(200);
			expect(clearResponse.body.maxParticipants).toBe(5);
			expect(clearResponse.body.maxDurationMinutes).toBeNull();
			expect(clearResponse.body.recording.autoStart).toBeNull();
		});

		it('should update the room-wide initial media state', async () => {
			// Creation defaults both initial media fields to true
			const createdRoom = await createRoom({ roomName: 'initial-media-state-test' }, undefined, {
				xExtraFields: 'config'
			});
			expect(createdRoom.config.initialAudioActive).toBe(true);
			expect(createdRoom.config.initialVideoActive).toBe(true);

			const updateResponse = await updateRoomConfig(createdRoom.roomId, {
				initialAudioActive: false
			});

			expect(updateResponse.status).toBe(200);
			expect(updateResponse.body.initialAudioActive).toBe(false);
			// Config updates deep-merge, so the omitted sibling keeps its value
			expect(updateResponse.body.initialVideoActive).toBe(true);

			const restoreResponse = await updateRoomConfig(createdRoom.roomId, {
				initialAudioActive: true,
				initialVideoActive: false
			});

			expect(restoreResponse.status).toBe(200);
			expect(restoreResponse.body.initialAudioActive).toBe(true);
			expect(restoreResponse.body.initialVideoActive).toBe(false);
		});

		it('should allow partial config updates', async () => {
			// Create a room first with all config enabled
			const createdRoom = await createRoom({
				roomName: 'partial-update',
				config: {
					recording: {
						enabled: true,
						layout: MeetRecordingLayout.SPEAKER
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
				}
			});

			// Update only one config field
			const partialConfig = {
				recording: {
					enabled: false
				}
			};
			const updateResponse = await updateRoomConfig(createdRoom.roomId, partialConfig);

			// Verify update response returns the updated config
			expect(updateResponse.status).toBe(200);
			expect(updateResponse.body.recording.enabled).toBe(false);

			// Verify with a get request
			const getResponse = await getRoom(createdRoom.roomId, undefined, 'config');
			expect(getResponse.status).toBe(200);

			const expectedConfig: MeetRoomConfig = {
				recording: {
					enabled: false,
					layout: MeetRecordingLayout.SPEAKER,
					encoding: DEFAULT_RECORDING_ENCODING_PRESET
				},
				chat: { enabled: true, persist: true, history: MeetChatHistory.CURRENT_MEETING },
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
				reactions: { enabled: true },
				initialAudioActive: true, // Creation default
				initialVideoActive: true // Creation default
			};
			expect(getResponse.body.config).toEqual(expectedConfig);
		});

		it('should reject room config update when there is an active meeting', async () => {
			// Create a room with active meeting
			const roomData = await setupSingleRoom(true);

			// Try to update room config
			const newConfig = {
				recording: {
					enabled: false
				},
				chat: {
					enabled: false
				},
				virtualBackground: {
					enabled: false
				},
				e2ee: {
					enabled: false
				}
			};

			const response = await updateRoomConfig(roomData.room.roomId, newConfig);
			expect(response.status).toBe(409);
			expect(response.body.error).toBe('Room Error');
			expect(response.body.message).toContain(`Room '${roomData.room.roomId}' has an active meeting`);
		});

		it('should return 404 when updating non-existent room', async () => {
			const nonExistentRoomId = 'non-existent-room';

			const config = {
				recording: {
					enabled: false
				},
				chat: { enabled: false },
				virtualBackground: { enabled: false }
			};
			const response = await updateRoomConfig(nonExistentRoomId, config);

			expect(response.status).toBe(404);
			expect(response.body.message).toContain(`'${nonExistentRoomId}' does not exist`);
		});

		it('should update room encoding preset from H264_720P_30 to H264_1080P_60', async () => {
			const createdRoom = await createRoom({
				roomName: 'encoding-update-test',
				config: {
					recording: {
						enabled: true,
						encoding: MeetRecordingEncodingPreset.H264_720P_30
					}
				}
			});

			// Update encoding preset
			const updatedConfig = {
				recording: {
					enabled: true,
					encoding: MeetRecordingEncodingPreset.H264_1080P_60
				}
			};
			const updateResponse = await updateRoomConfig(createdRoom.roomId, updatedConfig);

			expect(updateResponse.status).toBe(200);

			// Verify with a get request
			const getResponse = await getRoom(createdRoom.roomId, 'config', 'config');
			expect(getResponse.status).toBe(200);
			expect(getResponse.body.config.recording.encoding).toBe(MeetRecordingEncodingPreset.H264_1080P_60);
		});

		it('should update room encoding from preset to advanced options', async () => {
			const createdRoom = await createRoom({
				roomName: 'preset-to-advanced',
				config: {
					recording: {
						enabled: true
					}
				}
			});

			// Update to advanced encoding with both video and audio
			const updatedConfig = {
				recording: {
					enabled: true,
					encoding: {
						video: {
							width: 1920,
							height: 1080,
							framerate: 60,
							codec: MeetRecordingVideoCodec.H264_HIGH,
							bitrate: 5000,
							keyFrameInterval: 2,
							depth: 24
						},
						audio: {
							codec: MeetRecordingAudioCodec.AAC,
							bitrate: 192,
							frequency: 48000
						}
					}
				}
			};
			const updateResponse = await updateRoomConfig(createdRoom.roomId, updatedConfig);

			expect(updateResponse.status).toBe(200);

			// Verify with a get request
			const getResponse = await getRoom(createdRoom.roomId, undefined, 'config');
			expect(getResponse.status).toBe(200);
			expect(getResponse.body.config.recording.encoding).toMatchObject(updatedConfig.recording.encoding);
		});

		it('should update room encoding config from advanced options to preset', async () => {
			const recordingEncoding = {
				video: {
					width: 1280,
					height: 720,
					framerate: 30,
					codec: MeetRecordingVideoCodec.H264_MAIN,
					bitrate: 3000,
					keyFrameInterval: 4,
					depth: 24
				},
				audio: {
					codec: MeetRecordingAudioCodec.OPUS,
					bitrate: 128,
					frequency: 44100
				}
			};
			const createdRoom = await createRoom(
				{
					roomName: 'advanced-to-preset',
					config: {
						recording: {
							enabled: true,
							encoding: recordingEncoding
						}
					}
				},
				undefined,
				{ xExtraFields: 'config' }
			);

			expect(createdRoom.config.recording.encoding).toMatchObject(recordingEncoding);
			// Update to preset encoding
			const updatedConfig = {
				recording: {
					enabled: true,
					encoding: MeetRecordingEncodingPreset.PORTRAIT_H264_1080P_60
				}
			};
			const updateResponse = await updateRoomConfig(createdRoom.roomId, updatedConfig);

			expect(updateResponse.status).toBe(200);

			// Verify with a get request
			const getResponse = await getRoom(createdRoom.roomId, undefined, 'config');
			expect(getResponse.status).toBe(200);
			expect(getResponse.body.config.recording.encoding).toBe(MeetRecordingEncodingPreset.PORTRAIT_H264_1080P_60);
		});

		it('should update only encoding while keeping other recording config', async () => {
			const createdRoom = await createRoom(
				{
					roomName: 'partial-encoding-update',
					config: {
						recording: {
							enabled: true,
							layout: MeetRecordingLayout.SPEAKER,
							encoding: MeetRecordingEncodingPreset.H264_720P_30
						}
					}
				},
				undefined,
				{ xExtraFields: 'config' }
			);

			expect(createdRoom.config.recording.layout).toBe(MeetRecordingLayout.SPEAKER);
			expect(createdRoom.config.recording.encoding).toBe(MeetRecordingEncodingPreset.H264_720P_30);

			// Update only encoding
			const partialConfig: Partial<MeetRoomConfig> = {
				recording: {
					enabled: true,
					encoding: MeetRecordingEncodingPreset.H264_1080P_30
				}
			};
			const updateResponse = await updateRoomConfig(createdRoom.roomId, partialConfig);

			expect(updateResponse.status).toBe(200);

			// Verify with a get request
			const getResponse = await getRoom(createdRoom.roomId, 'config', 'config');
			expect(getResponse.status).toBe(200);

			const expectedConfig = {
				recording: {
					enabled: true,
					layout: MeetRecordingLayout.SPEAKER,
					encoding: MeetRecordingEncodingPreset.H264_1080P_30
				},
				chat: { enabled: true, persist: true, history: 'current_meeting' },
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
				reactions: { enabled: true },
				initialAudioActive: true, // Creation default
				initialVideoActive: true // Creation default
			};
			expect(getResponse.body.config).toEqual(expectedConfig);
		});

		it('should turn file sharing off and on, and keep it when the update leaves it out', async () => {
			const createdRoom = await createRoom({ roomName: 'file-toggle' });

			const off = await updateRoomConfig(createdRoom.roomId, { file: { enabled: false } });
			const kept = await updateRoomConfig(createdRoom.roomId, { chat: { enabled: true } });
			const on = await updateRoomConfig(createdRoom.roomId, { file: { enabled: true } });

			expect(off.body.file).toEqual({ enabled: false });
			expect(kept.body.file).toEqual({ enabled: false });
			expect(on.body.file).toEqual({ enabled: true });
		});

		it('should keep the chat saving setting when the chat is switched off', async () => {
			const createdRoom = await createRoom({ roomName: 'chat-off-keeps-saving' });

			const response = await updateRoomConfig(createdRoom.roomId, { chat: { enabled: false } });

			expect(response.status).toBe(200);
			expect(response.body.chat).toEqual({ enabled: false, persist: true, history: 'current_meeting' });
		});

		it('should keep the stored chat saving setting when the update leaves it out', async () => {
			const createdRoom = await createRoom({
				roomName: 'chat-saving-kept',
				config: { chat: { enabled: true, persist: false } }
			});

			const response = await updateRoomConfig(createdRoom.roomId, { chat: { enabled: true } });

			expect(response.status).toBe(200);
			expect(response.body.chat).toEqual({ enabled: true, persist: false, history: 'current_meeting' });
		});

		it('should turn chat saving off and on again', async () => {
			const createdRoom = await createRoom({ roomName: 'chat-saving-toggle' });

			const off = await updateRoomConfig(createdRoom.roomId, { chat: { enabled: true, persist: false } });
			const on = await updateRoomConfig(createdRoom.roomId, { chat: { enabled: true, persist: true } });

			expect(off.body.chat).toEqual({ enabled: true, persist: false, history: 'current_meeting' });
			expect(on.body.chat).toEqual({ enabled: true, persist: true, history: 'current_meeting' });
		});

		it('should keep the chat history setting when saving is turned off', async () => {
			const createdRoom = await createRoom({
				roomName: 'chat-history-kept',
				config: { chat: { enabled: true, persist: true, history: MeetChatHistory.ALL_MEETINGS } }
			});

			const response = await updateRoomConfig(createdRoom.roomId, { chat: { enabled: true, persist: false } });

			expect(response.status).toBe(200);
			expect(response.body.chat).toEqual({ enabled: true, persist: false, history: 'all_meetings' });
		});

		it('should change the chat history setting and keep it when the update leaves it out', async () => {
			const createdRoom = await createRoom({ roomName: 'chat-history-change' });

			const changed = await updateRoomConfig(createdRoom.roomId, {
				chat: { enabled: true, history: MeetChatHistory.NONE }
			});
			const kept = await updateRoomConfig(createdRoom.roomId, { chat: { enabled: true } });

			expect(changed.body.chat).toEqual({ enabled: true, persist: true, history: 'none' });
			expect(kept.body.chat).toEqual({ enabled: true, persist: true, history: 'none' });
		});
	});

	describe('Update Room Config Validation failures', () => {
		it('should fail when config has incorrect types', async () => {
			const createdRoom = await createRoom({
				roomName: 'type-test'
			});

			// Invalid config (wrong types)
			const invalidConfig = {
				recording: {
					enabled: 'true' // String instead of boolean
				},
				chat: { enabled: false },
				virtualBackground: { enabled: false }
			};
			const response = await updateRoomConfig(createdRoom.roomId, invalidConfig as unknown as MeetRoomConfig);

			expect(response.status).toBe(422);
			expect(response.body.error).toContain('Unprocessable Entity');
			expect(JSON.stringify(response.body.details)).toContain('recording.enabled');
		});

		it('should reject a file setting that is not a boolean and keep the stored config', async () => {
			const createdRoom = await createRoom({ roomName: 'file-type-test' });

			const response = await updateRoomConfig(createdRoom.roomId, {
				file: { enabled: 'true' }
			} as unknown as MeetRoomConfig);

			expectValidationError(response, 'config.file.enabled', 'Expected boolean, received string');
			expect((await getRoomConfig(createdRoom.roomId)).body.file.enabled).toBe(true);
		});

		it('should reject a chat saving setting that is not a boolean', async () => {
			const createdRoom = await createRoom({ roomName: 'chat-saving-type-test' });

			const response = await updateRoomConfig(createdRoom.roomId, {
				chat: { enabled: true, persist: 'true' }
			} as unknown as MeetRoomConfig);

			expectValidationError(response, 'config.chat.persist', 'Expected boolean, received string');
			expect((await getRoomConfig(createdRoom.roomId)).body.chat.persist).toBe(true);
		});

		it('should reject a chat history setting that is not one of its values and keep the stored config', async () => {
			const createdRoom = await createRoom({ roomName: 'chat-history-type-test' });

			const response = await updateRoomConfig(createdRoom.roomId, {
				chat: { enabled: true, history: 'forever' }
			} as unknown as MeetRoomConfig);

			expect(response.status).toBe(422);
			expect(JSON.stringify(response.body.details)).toContain('config.chat.history');
			expect((await getRoomConfig(createdRoom.roomId)).body.chat.history).toBe('current_meeting');
		});

		it('should reject meeting limits outside the accepted range', async () => {
			const createdRoom = await createRoom({ roomName: 'meeting-limits-validation-test' });

			let response = await updateRoomConfig(createdRoom.roomId, {
				maxParticipants: 0
			} as unknown as MeetRoomConfig);
			expect(response.status).toBe(422);
			expect(JSON.stringify(response.body.details)).toContain('maxParticipants');

			response = await updateRoomConfig(createdRoom.roomId, {
				maxDurationMinutes: 1.5
			} as unknown as MeetRoomConfig);
			expect(response.status).toBe(422);
			expect(JSON.stringify(response.body.details)).toContain('maxDurationMinutes');

			// Below the structural minimum: a limit of 0 would be indistinguishable from no limit
			response = await updateRoomConfig(createdRoom.roomId, { maxDurationMinutes: 0 });
			expect(response.status).toBe(422);
			expect(JSON.stringify(response.body.details)).toContain('maxDurationMinutes');

			// Above the ceilings: a value LiveKit cannot encode must never reach the stored config
			response = await updateRoomConfig(createdRoom.roomId, { maxParticipants: 31 });
			expect(response.status).toBe(422);
			expect(JSON.stringify(response.body.details)).toContain('maxParticipants');

			response = await updateRoomConfig(createdRoom.roomId, { maxDurationMinutes: 1_441 });
			expect(response.status).toBe(422);
			expect(JSON.stringify(response.body.details)).toContain('maxDurationMinutes');

			// The bounds themselves are valid
			response = await updateRoomConfig(createdRoom.roomId, { maxDurationMinutes: 1 });
			expect(response.status).toBe(200);
			expect(response.body.maxDurationMinutes).toBe(1);

			response = await updateRoomConfig(createdRoom.roomId, {
				maxParticipants: 30,
				maxDurationMinutes: 1_440
			});
			expect(response.status).toBe(200);
			expect(response.body.maxParticipants).toBe(30);
			expect(response.body.maxDurationMinutes).toBe(1_440);
		});

		it('should reject an auto-start threshold that the participant limit can never reach', async () => {
			const createdRoom = await createRoom({ roomName: 'unreachable-autostart-test' });

			// Both halves of the contradiction in the same request
			let response = await updateRoomConfig(createdRoom.roomId, {
				maxParticipants: 1,
				recording: {
					enabled: true,
					autoStart: MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS
				}
			});
			expect(response.status).toBe(422);
			expect(response.body.error).toBe('Room Error');
			expect(response.body.message).toContain(
				`Recording auto-start '${MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS}'`
			);

			// And with each half coming from a different request: the limit is stored first, so only
			// the merged config exposes the contradiction
			response = await updateRoomConfig(createdRoom.roomId, { maxParticipants: 1 });
			expect(response.status).toBe(200);

			response = await updateRoomConfig(createdRoom.roomId, {
				recording: {
					enabled: true,
					autoStart: MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS
				}
			});
			expectMeetError(
				response,
				errorUnreachableRecordingAutoStart(MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS, 1, 2)
			);

			// A single-participant room does reach the first-participant threshold
			response = await updateRoomConfig(createdRoom.roomId, {
				recording: {
					enabled: true,
					autoStart: MeetRecordingAutoStartMode.WHEN_FIRST_PARTICIPANT_JOINS
				}
			});
			expect(response.status).toBe(200);
			expect(response.body.recording.autoStart).toBe(MeetRecordingAutoStartMode.WHEN_FIRST_PARTICIPANT_JOINS);

			// Lifting the limit makes the second-participant threshold reachable again
			response = await updateRoomConfig(createdRoom.roomId, {
				maxParticipants: null,
				recording: {
					enabled: true,
					autoStart: MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS
				}
			});
			expect(response.status).toBe(200);
			expect(response.body.maxParticipants).toBeNull();
			expect(response.body.recording.autoStart).toBe(MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS);
		});

		it('should reject update with video-only encoding (audio required)', async () => {
			const createdRoom = await createRoom({
				roomName: 'video-only-update',
				config: {
					recording: {
						enabled: true,
						encoding: MeetRecordingEncodingPreset.H264_720P_30
					}
				}
			});

			const updatedConfig = {
				recording: {
					enabled: true,
					encoding: {
						video: {
							width: 1920,
							height: 1080,
							framerate: 60,
							codec: MeetRecordingVideoCodec.H264_HIGH,
							bitrate: 5000
						}
						// No audio encoding
					}
				}
			} as unknown as MeetRoomConfig;
			const updateResponse = await updateRoomConfig(createdRoom.roomId, updatedConfig);

			expectValidationError(
				updateResponse,
				'config.recording.encoding',
				'Both video and audio configuration must be provided when using encoding options'
			);
		});

		it('should reject update with audio-only encoding (video required)', async () => {
			const createdRoom = await createRoom({
				roomName: 'audio-only-update',
				config: {
					recording: {
						enabled: true,
						encoding: MeetRecordingEncodingPreset.H264_720P_30
					}
				}
			});

			const updatedConfig = {
				recording: {
					enabled: true,
					encoding: {
						audio: {
							codec: MeetRecordingAudioCodec.AAC,
							bitrate: 256,
							frequency: 48000
						}
						// No video encoding
					}
				}
			} as unknown as MeetRoomConfig;
			const updateResponse = await updateRoomConfig(createdRoom.roomId, updatedConfig);

			expectValidationError(
				updateResponse,
				'config.recording.encoding',
				'Both video and audio configuration must be provided when using encoding options'
			);
		});

		it('should fail when updating with partial video encoding missing required fields', async () => {
			const createdRoom = await createRoom({
				roomName: 'partial-video-update-test'
			});

			const invalidConfig = {
				recording: {
					enabled: true,
					encoding: {
						video: {
							width: 1920,
							height: 1080
							// Missing framerate, codec, bitrate
						},
						audio: {
							codec: MeetRecordingAudioCodec.AAC,
							bitrate: 192,
							frequency: 48000
						}
					}
				}
			};
			const response = await updateRoomConfig(createdRoom.roomId, invalidConfig as unknown as MeetRoomConfig);

			expect(response.status).toBe(422);
			expect(JSON.stringify(response.body.details)).toContain(
				'When video encoding is provided, required fields are missing'
			);
		});

		it('should fail when updating with partial audio encoding missing required fields', async () => {
			const createdRoom = await createRoom({
				roomName: 'partial-audio-update-test'
			});

			const invalidConfig = {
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
							codec: MeetRecordingAudioCodec.AAC
							// Missing bitrate and frequency
						}
					}
				}
			};
			const response = await updateRoomConfig(createdRoom.roomId, invalidConfig as unknown as MeetRoomConfig);

			expect(response.status).toBe(422);
			expect(JSON.stringify(response.body.details)).toContain(
				'When audio encoding is provided, required fields are missing'
			);
		});

		it('should fail when updating with empty encoding object', async () => {
			const createdRoom = await createRoom({
				roomName: 'empty-encoding-update-test'
			});

			const invalidConfig = {
				recording: {
					enabled: true,
					encoding: {}
				}
			};
			const response = await updateRoomConfig(createdRoom.roomId, invalidConfig as unknown as MeetRoomConfig);

			expect(response.status).toBe(422);
			expect(JSON.stringify(response.body.details)).toContain(
				'Both video and audio configuration must be provided when using encoding options'
			);
		});

		it('should fail when updating encoding with invalid types', async () => {
			const createdRoom = await createRoom({
				roomName: 'invalid-types-update-test'
			});

			const invalidConfig = {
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
							codec: MeetRecordingAudioCodec.AAC,
							bitrate: 192,
							frequency: 48000
						}
					}
				}
			};
			const response = await updateRoomConfig(createdRoom.roomId, invalidConfig as unknown as MeetRoomConfig);

			expect(response.status).toBe(422);
			expect(JSON.stringify(response.body.details)).toContain('Expected number');
		});

		it('should fail when updating encoding with a width or depth the media server cannot use', async () => {
			const createdRoom = await createRoom({ roomName: 'unusable-encoding-update-test' });
			const encoding = (video: Partial<MeetRecordingEncodingOptions['video']>) => ({
				video: {
					width: 1280,
					height: 720,
					framerate: 30,
					codec: MeetRecordingVideoCodec.H264_MAIN,
					bitrate: 3000,
					keyFrameInterval: 4,
					depth: 24,
					...video
				},
				audio: { codec: MeetRecordingAudioCodec.OPUS, bitrate: 128, frequency: 48000 }
			});

			for (const [video, message] of [
				[{ width: 1281 }, 'Video width must be an even number'],
				[{ depth: 32 }, 'Video depth must be 8, 16 or 24']
			] as const) {
				const response = await updateRoomConfig(createdRoom.roomId, {
					recording: { enabled: true, encoding: encoding(video) }
				} as unknown as MeetRoomConfig);

				expect(response.status).toBe(422);
				expect(JSON.stringify(response.body.details)).toContain(message);
			}
		});
	});
});
