import type { AgentDispatch, ParticipantPermission } from '@livekit/protocol';
import { inject, injectable } from 'inversify';
import type {
	CreateOptions,
	EgressInfo,
	ListEgressOptions,
	ParticipantInfo,
	Room,
	SendDataOptions,
	StartEgressRequest
} from 'livekit-server-sdk';
import { DataPacket_Kind, LiveKitAPI } from 'livekit-server-sdk';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import { MEET_ENV } from '../environment.js';
import { EgressHelper } from '../helpers/egress.helper.js';
import { MeetParticipantHelper } from '../helpers/participant.helper.js';
import {
	errorEgressNotAvailable,
	errorEgressOptionsRefused,
	errorLivekitNotAvailable,
	errorParticipantNotFound,
	errorRoomNotFound,
	internalError,
	OpenViduMeetError
} from '../models/error.model.js';
import { LoggerService } from './logger.service.js';

@injectable()
export class LiveKitService {
	private readonly lk: LiveKitAPI;

	constructor(@inject(LoggerService) protected logger: LoggerService) {
		const livekitUrlHostname = MEET_ENV.LIVEKIT_URL_PRIVATE.replace(/^ws:/, 'http:').replace(/^wss:/, 'https:');
		this.lk = new LiveKitAPI({
			host: livekitUrlHostname,
			apiKey: MEET_ENV.LIVEKIT_API_KEY,
			secret: MEET_ENV.LIVEKIT_API_SECRET,
			requestTimeout: INTERNAL_CONFIG.LIVEKIT_REQUEST_TIMEOUT_SECONDS
		});
	}

	async createRoom(options: CreateOptions): Promise<Room> {
		try {
			return await this.lk.room.createRoom(options);
		} catch (error) {
			this.logger.error(`Error creating LiveKit room '${options.name}'`, error);
			throw internalError('creating LiveKit room');
		}
	}

	/**
	 * Checks if multiple rooms exist in LiveKit using a single API call.
	 *
	 * @param roomNames - Array of room names to check
	 * @returns A Map with room names as keys and boolean indicating existence as values
	 * @throws If the LiveKit API call fails. Existence is undeterminable in that case, and callers
	 * (e.g. the room-status GC) must not treat the failure as "these rooms are gone".
	 */
	async roomsExist(roomNames: string[]): Promise<Map<string, boolean>> {
		const result = new Map<string, boolean>();

		if (roomNames.length === 0) {
			return result;
		}

		try {
			const existingRooms = await this.lk.room.listRooms(roomNames);
			const existingRoomNames = new Set(existingRooms.map((room) => room.name));

			for (const roomName of roomNames) {
				result.set(roomName, existingRoomNames.has(roomName));
			}
		} catch (error) {
			this.logger.error('Error batch checking rooms', error);
			throw internalError('batch checking rooms');
		}

		return result;
	}

	/**
	 * Like {@link getRoom}, but a room that does not exist is a benign outcome rather than an error,
	 * for callers that only act on a meeting that is still running.
	 *
	 * @param roomName - The name of the room to look up
	 * @returns The room, or undefined if LiveKit has no room with that name
	 * @throws Will rethrow service availability or other unexpected errors, since existence is
	 * undeterminable in that case
	 */
	async findRoom(roomName: string): Promise<Room | undefined> {
		try {
			return await this.getRoom(roomName);
		} catch (error) {
			if (error instanceof OpenViduMeetError && error.statusCode === 404) {
				return undefined;
			}

			throw error;
		}
	}

	/**
	 * Like {@link findRoom}, but LiveKit refusing the connection is a 503, as for {@link getParticipant}.
	 *
	 * @param roomName - The name of the room to look up
	 * @returns The room, or undefined if LiveKit has no room with that name
	 * @throws A 503 error if LiveKit refuses the connection, an internal error for any other failure
	 */
	async findRoomOrUnavailable(roomName: string): Promise<Room | undefined> {
		try {
			const [room] = await this.lk.room.listRooms([roomName]);
			return room;
		} catch (error) {
			this.logger.error(`Error getting room '${roomName}'`, error);

			if (this.getErrorCauseCode(error) === 'ECONNREFUSED') {
				throw errorLivekitNotAvailable();
			}

			throw internalError(`getting LiveKit room '${roomName}'`);
		}
	}

	/**
	 * Checks if a room with the specified name exists in LiveKit.
	 *
	 * @param roomName - The name of the room to check
	 * @returns A Promise that resolves to true if the room exists, false otherwise
	 * @throws Will rethrow service availability or other unexpected errors
	 */
	async roomExists(roomName: string): Promise<boolean> {
		return (await this.findRoom(roomName)) !== undefined;
	}

	/**
	 * Checks if a LiveKit room has at least one participant other than the chat saver, which is not
	 * part of the meeting.
	 *
	 * @param roomName - The name of the room to check
	 * @returns A promise that resolves to true if the room has at least one participant,
	 *          or false if the room has no participants or does not exist
	 * @throws A 503 error if LiveKit cannot be reached
	 */
	async roomHasParticipants(roomName: string): Promise<boolean> {
		try {
			const participants = await this.lk.room.listParticipants(roomName);
			return participants.some((participant) => !MeetParticipantHelper.isChatSaver(participant));
		} catch (error) {
			if (this.isNotFoundError(error)) {
				return false;
			}

			this.logger.error(`Error listing participants for room '${roomName}'`, error);
			throw errorLivekitNotAvailable();
		}
	}

	/**
	 * Whether a media node holds the participant's session. An update that changes nothing is routed to that node,
	 * so it answers for a connected participant, `not_found` for one the media server does not know and
	 * `unavailable`, after a few seconds, for one it lists after a restart and no node holds.
	 *
	 * @throws An internal error for any other failure
	 */
	async isParticipantConnected(roomName: string, participantIdentity: string): Promise<boolean> {
		try {
			await this.lk.room.updateParticipant(roomName, participantIdentity, {});
			return true;
		} catch (error) {
			const { status, code } = this.asTwirpError(error);

			if (this.isNotFoundError(error) || status === 503 || code === 'unavailable') {
				return false;
			}

			this.logger.error(`Error checking that participant '${participantIdentity}' is connected`, error);
			throw internalError(`checking participant '${participantIdentity}' in room '${roomName}'`);
		}
	}

	/**
	 * Whether the person who joined the room last, among the participants the media server lists, is connected.
	 * After a restart the people who came back are the ones who joined last. An egress or an agent is not a person.
	 *
	 * @throws An internal error if the media server cannot be asked
	 */
	async roomHasConnectedParticipant(roomName: string): Promise<boolean> {
		let participants: ParticipantInfo[];

		try {
			participants = await this.lk.room.listParticipants(roomName);
		} catch (error) {
			if (this.isNotFoundError(error)) return false;

			this.logger.error(`Error listing participants for room '${roomName}'`, error);
			throw internalError(`listing participants for room '${roomName}'`);
		}

		const [newest] = participants
			.filter((participant) => MeetParticipantHelper.isStandardParticipant(participant))
			.sort((a, b) => MeetParticipantHelper.extractJoinDate(b) - MeetParticipantHelper.extractJoinDate(a));

		return !!newest && this.isParticipantConnected(roomName, newest.identity);
	}

	async getRoom(roomName: string): Promise<Room> {
		let rooms: Room[];

		try {
			rooms = await this.lk.room.listRooms([roomName]);
		} catch (error) {
			this.logger.error(`Error getting room '${roomName}'`, error);
			throw internalError(`getting LiveKit room '${roomName}'`);
		}

		if (rooms.length === 0) {
			throw errorRoomNotFound(roomName);
		}

		return rooms[0];
	}

	/**
	 * Retrieves the metadata associated with a LiveKit room.
	 *
	 * @param roomName - The name of the room to get metadata from
	 * @returns The room's metadata as a string if it exists, or undefined if the room has no metadata or an error occurs
	 */
	async getRoomMetadata(roomName: string): Promise<string | undefined> {
		try {
			const room = await this.getRoom(roomName);

			if (room.metadata) {
				return room.metadata;
			}

			return undefined;
		} catch {
			return undefined;
		}
	}

	async listRooms(): Promise<Room[]> {
		try {
			return await this.lk.room.listRooms();
		} catch (error) {
			this.logger.error('Error getting LiveKit rooms', error);
			throw internalError('getting LiveKit rooms');
		}
	}

	/**
	 * @returns `true` if this call is what actually deleted the room, `false` if it was already
	 * gone (a benign no-op, not an error) — callers that attribute side effects to "I ended this
	 * meeting" (e.g. the duration GC) need that distinction, not just whether the call threw.
	 */
	async deleteRoom(roomName: string): Promise<boolean> {
		try {
			await this.lk.room.deleteRoom(roomName);
			return true;
		} catch (error) {
			if (this.isNotFoundError(error)) {
				this.logger.warn(`LiveKit room '${roomName}' not found. Skipping deletion`);
				return false;
			}

			this.logger.error(`Error deleting LiveKit room '${roomName}'`, error);
			throw internalError(`deleting LiveKit room '${roomName}'`);
		}
	}

	/**
	 * Whether the given error is LiveKit reporting that the addressed resource does not exist.
	 * LiveKit's Twirp errors carry the HTTP status (404) and a twirp code ('not_found').
	 */
	private isNotFoundError(error: unknown): boolean {
		const { status, code } = this.asTwirpError(error);
		return status === 404 || code === 'not_found';
	}

	/**
	 * The HTTP status, twirp code and message of an error LiveKit's API answered with; empty for
	 * any other error.
	 */
	private asTwirpError(error: unknown): { status?: number; code?: string; message?: string } {
		return error ?? {};
	}

	/**
	 * The error to answer for a failed call to an egress. LiveKit answers 503 when no egress service
	 * takes the call, which for a start comes only after this client has given up waiting, and
	 * `invalid_argument` for options the egress cannot use. LiveKit's message is left out of the
	 * answer, as it can echo a stream URL with its key.
	 */
	private toEgressError(error: unknown, operation: string): OpenViduMeetError {
		const { status, code } = this.asTwirpError(error);

		if (code === 'invalid_argument') return errorEgressOptionsRefused();

		const unavailable = status === 503 || (error as Error | null)?.name === 'TimeoutError';
		return unavailable ? errorEgressNotAvailable() : internalError(operation);
	}

	/**
	 * What to log of a failed call to an egress: its status and code, never its message, which can
	 * echo a stream URL with its key.
	 */
	private egressFailure(error: unknown): string {
		const { status, code } = this.asTwirpError(error);
		return status ? `status ${status}, code ${code}` : ((error as Error | null)?.name ?? 'unknown error');
	}

	/**
	 * Extracts the underlying system error code (e.g. 'ECONNREFUSED') carried on a
	 * LiveKit/fetch error's `cause`, when present.
	 */
	private getErrorCauseCode(error: unknown): string | undefined {
		return (error as { cause?: { code?: string } } | null)?.cause?.code;
	}

	/**
	 * Lists all participants in a LiveKit room.
	 *
	 * @param roomName - The name of the room to list participants from
	 * @returns A promise that resolves to an array of participant information
	 */
	async listRoomParticipants(roomName: string): Promise<ParticipantInfo[]> {
		try {
			return await this.lk.room.listParticipants(roomName);
		} catch (error) {
			this.logger.error(`Error listing participants for room '${roomName}'`, error);
			throw internalError(`listing participants for room '${roomName}'`);
		}
	}

	async participantExists(roomName: string, participantIdentity: string): Promise<boolean> {
		try {
			const participants = await this.lk.room.listParticipants(roomName);
			return participants.some((participant) => {
				return participant.identity === participantIdentity;
			});
		} catch (error) {
			this.logger.warn(
				`Error checking if participant '${participantIdentity}' exists in room '${roomName}'`,
				error
			);

			if (this.getErrorCauseCode(error) === 'ECONNREFUSED') {
				throw errorLivekitNotAvailable();
			}

			return false;
		}
	}

	/**
	 * Retrieves information about a specific participant in a LiveKit room.
	 *
	 * @param roomName - The name of the room where the participant is located
	 * @param participantIdentity - The identity of the participant to retrieve
	 * @returns A Promise that resolves to the participant's information
	 * @throws An internal error if the participant cannot be found or another error occurs
	 */
	async getParticipant(roomName: string, participantIdentity: string): Promise<ParticipantInfo> {
		try {
			return await this.lk.room.getParticipant(roomName, participantIdentity);
		} catch (error) {
			// Distinguish a real "participant not found" (404, expected) from LiveKit being
			// unreachable (503): otherwise a LiveKit outage would masquerade as a 404 and, since
			// handleError logs 4xx at debug, disappear from the logs at the default level.
			const errorCode = this.getErrorCauseCode(error);

			if (errorCode === 'ECONNREFUSED') {
				this.logger.warn(`Error retrieving participant '${participantIdentity}' in room '${roomName}'`, error);
				throw errorLivekitNotAvailable();
			}

			this.logger.debug(`Participant '${participantIdentity}' not found in room '${roomName}'`, error);
			throw errorParticipantNotFound(participantIdentity, roomName);
		}
	}

	/**
	 * Like {@link getParticipant}, but only LiveKit's own not-found answer says the participant is not there:
	 * any other failure is thrown, since it says nothing about whether they are.
	 *
	 * @param roomName - The name of the room where the participant is located
	 * @param participantIdentity - The identity of the participant to retrieve
	 * @returns The participant, or undefined if LiveKit has no such participant (or no such room)
	 * @throws An internal error for any other failure
	 */
	async findParticipant(roomName: string, participantIdentity: string): Promise<ParticipantInfo | undefined> {
		try {
			return await this.lk.room.getParticipant(roomName, participantIdentity);
		} catch (error) {
			if (this.isNotFoundError(error)) {
				return undefined;
			}

			this.logger.error(`Error retrieving participant '${participantIdentity}' in room '${roomName}'`, error);
			throw internalError(`getting participant '${participantIdentity}' in room '${roomName}'`);
		}
	}

	/**
	 * Updates a participant in a LiveKit room: their metadata, their permission grant and/or some of
	 * their attributes. Every change takes effect immediately without the participant reconnecting,
	 * and LiveKit delivers the new attributes to every client. An attribute set to an empty string is
	 * removed; attributes not named are left as they are.
	 *
	 * @param roomName - The name of the room where the participant is located
	 * @param participantIdentity - The identity of the participant to update
	 * @param update - The metadata, complete permission set and/or attributes to apply
	 * @returns The updated participant as acknowledged by LiveKit
	 * @throws An internal error if there is an issue updating the participant
	 */
	async updateParticipant(
		roomName: string,
		participantIdentity: string,
		update: { metadata?: string; permission?: Partial<ParticipantPermission>; attributes?: Record<string, string> }
	): Promise<ParticipantInfo> {
		try {
			const participant = await this.lk.room.updateParticipant(roomName, participantIdentity, update);
			this.logger.verbose(`Updated participant '${participantIdentity}' in room '${roomName}'`);
			return participant;
		} catch (error) {
			this.logger.error(`Error updating participant '${participantIdentity}' in room '${roomName}'`, error);
			throw internalError(`updating participant '${participantIdentity}' in room '${roomName}'`);
		}
	}

	/**
	 * Mutes a track a participant is publishing. LiveKit pushes the mute to the publisher's client,
	 * so it is enforced server-side rather than being a request the participant could ignore.
	 *
	 * @param roomName - The name of the room where the participant is located
	 * @param participantIdentity - The identity of the participant publishing the track
	 * @param trackSid - The SID of the published track to mute
	 * @throws An internal error if the track cannot be muted
	 */
	async mutePublishedTrack(roomName: string, participantIdentity: string, trackSid: string): Promise<void> {
		try {
			await this.lk.room.mutePublishedTrack(roomName, participantIdentity, trackSid, true);
			this.logger.verbose(
				`Muted track '${trackSid}' of participant '${participantIdentity}' in room '${roomName}'`
			);
		} catch (error) {
			// A track the participant stopped publishing while the mute was in flight is already
			// in the state the mute was asking for.
			if (this.isNotFoundError(error)) {
				this.logger.warn(
					`Track '${trackSid}' of participant '${participantIdentity}' in room '${roomName}' is already gone. Skipping mute`
				);
				return;
			}

			this.logger.error(
				`Error muting track '${trackSid}' of participant '${participantIdentity}' in room '${roomName}'`,
				error
			);
			throw internalError(`muting track '${trackSid}' of participant '${participantIdentity}'`);
		}
	}

	async deleteParticipant(roomName: string, participantIdentity: string): Promise<void> {
		const participantExists = await this.participantExists(roomName, participantIdentity);

		if (!participantExists) {
			throw errorParticipantNotFound(participantIdentity, roomName);
		}

		await this.lk.room.removeParticipant(roomName, participantIdentity);
	}

	async sendData(roomName: string, rawData: object, options: SendDataOptions): Promise<void> {
		try {
			const data: Uint8Array = new TextEncoder().encode(JSON.stringify(rawData));
			await this.lk.room.sendData(roomName, data, DataPacket_Kind.RELIABLE, options);
		} catch (error) {
			this.logger.error(`Error sending data to LiveKit room '${roomName}'`, error);
			throw internalError(`sending data to LiveKit room '${roomName}'`);
		}
	}

	/**
	 * Start an agent for a specific room.
	 * @param roomName
	 * @param agentName
	 * @returns The created AgentDispatch
	 */
	async createAgent(
		roomName: string,
		agentName: string /*, options: CreateDispatchOptions*/
	): Promise<AgentDispatch> {
		try {
			return await this.lk.agentDispatch.createDispatch(roomName, agentName);
		} catch (error) {
			this.logger.error(`Error creating agent dispatch for room '${roomName}':`, error);
			throw internalError(`creating agent dispatch for room '${roomName}'`);
		}
	}

	/**
	 * Lists all agent dispatches for a LiveKit room.
	 *
	 * LiveKit can take a few seconds to time out when listing dispatches for a room
	 * that no longer exists, so check room existence first and return an empty list
	 * when the room is already gone.
	 */
	async listAgentDispatches(roomName: string): Promise<AgentDispatch[]> {
		const roomExists = await this.roomExists(roomName);

		if (!roomExists) {
			this.logger.debug(`Skipping agent dispatch listing because LiveKit room '${roomName}' does not exist`);
			return [];
		}

		try {
			return await this.lk.agentDispatch.listDispatch(roomName);
		} catch (error) {
			this.logger.error(`Error listing agent dispatches for room '${roomName}':`, error);
			throw internalError(`listing agent dispatches for room '${roomName}'`);
		}
	}

	async getAgentDispatch(roomName: string, agentName: string): Promise<AgentDispatch | null> {
		const dispatches = await this.listAgentDispatches(roomName);

		return dispatches.find((dispatch) => dispatch.agentName === agentName) ?? null;
	}

	/**
	 * Stops an agent in a LiveKit room.
	 * Treats a "not found" response as a no-op: the dispatch is already gone,
	 * which is the desired end state.
	 */
	async stopAgent(agentId: string, roomName: string): Promise<void> {
		try {
			await this.lk.agentDispatch.deleteDispatch(agentId, roomName);
		} catch (error) {
			if (this.isNotFoundError(error)) {
				this.logger.debug(`Agent dispatch '${agentId}' already gone in room '${roomName}', skipping stop.`);
				return;
			}

			this.logger.error(`Error deleting agent dispatch '${agentId}' for room '${roomName}':`, error);
			throw internalError(`stopping agent dispatch '${agentId}' in room '${roomName}'`);
		}
	}

	async startEgress(request: StartEgressRequest): Promise<EgressInfo> {
		try {
			return await this.lk.egress.startEgress(request);
		} catch (error) {
			this.logger.error(`Error starting egress for room '${request.roomName}' (${this.egressFailure(error)})`);
			throw this.toEgressError(error, `starting egress for room '${request.roomName}'`);
		}
	}

	/**
	 * Adds and removes stream URLs of a running egress. LiveKit needs the URLs as they were given,
	 * not as it reports them (redacted). An egress that ended since it was last seen takes no
	 * update, which LiveKit answers as a precondition failure: `undefined` instead of an error.
	 */
	async updateStream(egressId: string, addUrls: string[], removeUrls: string[]): Promise<EgressInfo | undefined> {
		try {
			return await this.lk.egress.updateStream(egressId, addUrls, removeUrls);
		} catch (error) {
			const { status } = this.asTwirpError(error);

			if (status === 404 || status === 412) {
				this.logger.debug(`Egress '${egressId}' had already ended`);
				return undefined;
			}

			this.logger.error(`Error updating the stream URLs of egress '${egressId}' (${this.egressFailure(error)})`);
			throw this.toEgressError(error, `updating the destinations of egress '${egressId}'`);
		}
	}

	/**
	 * Stops an egress that may have ended already. Whether it still runs cannot be checked
	 * beforehand, since LiveKit can end it between the check and the stop, so LiveKit's answer that
	 * there is nothing to stop is taken as the outcome: `undefined` instead of an error.
	 */
	async stopEgressIfRunning(egressId: string): Promise<EgressInfo | undefined> {
		try {
			this.logger.info(`Stopping egress '${egressId}'`);
			return await this.lk.egress.stopEgress(egressId);
		} catch (error) {
			const { status } = this.asTwirpError(error);

			if (status === 404 || status === 412) {
				this.logger.debug(`Egress '${egressId}' had already ended`);
				return undefined;
			}

			this.logger.error(`Error stopping egress '${egressId}'`, error);
			throw internalError(`stopping egress '${egressId}'`);
		}
	}

	/**
	 * Whether an egress service still handles the egress. LiveKit keeps listing an egress whose
	 * service died as in progress, so only a call routed to the egress tells: it is lost when no
	 * egress service answers for it. An update that changes nothing is that call: a streaming
	 * egress applies it as a no-op, any other refuses it, and either answer proves a service has it.
	 */
	async isEgressReachable(egressId: string): Promise<boolean> {
		try {
			await this.lk.egress.updateStream(egressId, [], []);
			return true;
		} catch (error) {
			return this.asTwirpError(error).status !== 503;
		}
	}

	/**
	 * Retrieves a list of egress information based on the provided options.
	 *
	 * @param {ListEgressOptions} options - The options to filter the egress list.
	 * @returns {Promise<EgressInfo[]>} A promise that resolves to an array of EgressInfo objects.
	 * @throws Will throw an error if there is an issue retrieving the egress information.
	 */
	async getEgress(roomName?: string, egressId?: string, active?: boolean): Promise<EgressInfo[]> {
		try {
			const options: ListEgressOptions = {
				roomName,
				egressId,
				active
			};
			return await this.lk.egress.listEgress(options);
		} catch (error) {
			if (this.isNotFoundError(error) || this.asTwirpError(error).message?.includes('egress does not exist')) {
				return [];
			}

			this.logger.error(`Error getting egress '${egressId}'`, error);
			throw internalError(`getting egress '${egressId}'`);
		}
	}

	/**
	 * Retrieves all recording egress sessions for a specific room or all rooms.
	 *
	 * @param {string} [roomName] - Optional room name to filter recordings by room
	 * @returns {Promise<EgressInfo[]>} A promise that resolves to an array of recording EgressInfo objects
	 * @throws Will throw an error if there is an issue retrieving the egress information
	 */
	async getRecordingsEgress(roomName?: string): Promise<EgressInfo[]> {
		const egressArray = await this.getEgress(roomName);

		if (egressArray.length === 0) {
			return [];
		}

		// Filter the egress array to include only recording egress
		return egressArray.filter((egress) => EgressHelper.isFileEgress(egress));
	}

	/**
	 * Retrieves all in-progress recording egress sessions for a specific room or all rooms.
	 *
	 * LiveKit filters them: `active` keeps the EGRESS_STARTING, EGRESS_ACTIVE and EGRESS_ENDING ones.
	 *
	 * @param {string} [roomName] - Optional room name to filter recordings by room
	 * @returns {Promise<EgressInfo[]>} A promise that resolves to an array of in-progress recording EgressInfo objects
	 * @throws Will throw an error if there is an issue retrieving the egress information
	 */
	async getInProgressRecordingsEgress(roomName?: string): Promise<EgressInfo[]> {
		try {
			const egressArray = await this.getEgress(roomName, undefined, true);
			return egressArray.filter((egress) => EgressHelper.isFileEgress(egress));
		} catch (error) {
			this.logger.error(`Error getting in-progress recordings for room '${roomName}'`, error);
			throw internalError(`getting in-progress egress for room '${roomName}'`);
		}
	}
}
