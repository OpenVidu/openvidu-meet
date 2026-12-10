import { MeetRoomMemberTokenMetadata } from '@openvidu-meet/typings';
import { ChildProcess, spawn } from 'child_process';
import { MEET_ENV } from '../../src/environment.js';
import {
	DEFAULT_PARTICIPANT_TIMEOUT_MS,
	pollUntil,
	waitForParticipantToConnect,
	waitForParticipantToDisconnect,
	waitForParticipantToUpdateMetadata
} from './wait-helpers.js';

const fakeParticipantsProcesses = new Map<string, ChildProcess>();
/** Tracks all room IDs that currently have at least one fake participant joined via joinFakeParticipant. */
const fakeParticipantRooms = new Set<string>();

/**
 * Adds a fake participant to a LiveKit room for testing purposes.
 *
 * @param roomId The ID of the room to join
 * @param participantIdentity The identity for the fake participant
 * @param metadata The metadata claim to join with, as a room member token carries it
 * @param options `publishDemo: false` joins without publishing the CLI's demo tracks
 */
export const joinFakeParticipant = async (
	roomId: string,
	participantIdentity: string,
	metadata?: string,
	{ publishDemo = true } = {}
) => {
	await spawnFakeParticipant(roomId, participantIdentity, metadata, publishDemo);
	await waitForParticipantToConnect(roomId, participantIdentity);

	if (metadata) {
		await waitForParticipantToUpdateMetadata(roomId, participantIdentity, JSON.parse(metadata));
	}
};

/**
 * Connects as a client holding the given metadata and waits until the media server removes the session, which ends
 * its CLI process.
 *
 * @param roomId The ID of the room to join
 * @param participantIdentity The identity for the fake participant
 * @param metadata The metadata claim to join with, as a room member token carries it
 * @param timeoutMs How long to wait for the removal
 */
export const joinFakeParticipantUntilRemoved = async (
	roomId: string,
	participantIdentity: string,
	metadata: string,
	timeoutMs = 15_000
) => {
	const process = await spawnFakeParticipant(roomId, participantIdentity, metadata);

	await new Promise<void>((resolve, reject) => {
		const timer = setTimeout(
			() => reject(new Error(`Participant '${participantIdentity}' was not removed from room '${roomId}'`)),
			timeoutMs
		);
		process.once('exit', () => {
			clearTimeout(timer);
			resolve();
		});
	});
};

const spawnFakeParticipant = async (
	roomId: string,
	participantIdentity: string,
	metadata?: string,
	publishDemo = true
) => {
	await ensureLivekitCliInstalled();
	const metadataArgs = metadata ? ['--metadata', metadata] : [];
	const publishArgs = publishDemo ? ['--publish-demo'] : [];
	const process = spawnLivekitCliProcess([
		'room',
		'join',
		'--identity',
		participantIdentity,
		...metadataArgs,
		...publishArgs,
		roomId
	]);

	// Store the process to be able to terminate it later
	fakeParticipantsProcesses.set(`${roomId}-${participantIdentity}`, process);
	fakeParticipantRooms.add(roomId);
	return process;
};

/**
 * Ends the CLI process of one fake participant and waits until the media server no longer lists it, so that the
 * same identity can join again.
 *
 * @param roomId The ID of the room it joined
 * @param participantIdentity The identity it joined with
 */
export const leaveFakeParticipant = async (roomId: string, participantIdentity: string) => {
	const key = `${roomId}-${participantIdentity}`;
	fakeParticipantsProcesses.get(key)?.kill('SIGINT');
	fakeParticipantsProcesses.delete(key);
	await waitForParticipantToDisconnect(roomId, participantIdentity);
};

/**
 * Updates the metadata for a participant in a LiveKit room.
 *
 * @param roomId The ID of the room
 * @param participantIdentity The identity of the participant
 * @param metadata The metadata to update
 */
export const updateParticipantMetadata = async (
	roomId: string,
	participantIdentity: string,
	metadata: MeetRoomMemberTokenMetadata
) => {
	await ensureLivekitCliInstalled();
	spawnLivekitCliProcess([
		'room',
		'participants',
		'update',
		'--room',
		roomId,
		'--identity',
		participantIdentity,
		'--metadata',
		JSON.stringify(metadata)
	]);
	await waitForParticipantToUpdateMetadata(
		roomId,
		participantIdentity,
		metadata as unknown as Record<string, unknown>
	);
};

export const disconnectFakeParticipants = async () => {
	// Capture the rooms that had fake participants before clearing the set
	const roomIds = [...fakeParticipantRooms];
	await ensureLivekitCliInstalled();

	fakeParticipantsProcesses.forEach((process, participant) => {
		process.kill();
		console.log(`Stopped process for participant '${participant}'`);
	});

	fakeParticipantsProcesses.clear();
	fakeParticipantRooms.clear();

	// A participant can be in the room without being listed by the first pass (the egress of a recording or a
	// broadcast joins on its own schedule), so every pass removes whoever is there until one finds it empty.
	await pollUntil(async () => (await Promise.all(roomIds.map(removeEveryParticipant))).every(Boolean), {
		timeoutMs: DEFAULT_PARTICIPANT_TIMEOUT_MS,
		errorMessage: `Participants in rooms [${roomIds.join(', ')}] did not disconnect`
	});
};

/** Removes every participant of the room and says whether it was already empty. */
const removeEveryParticipant = async (roomId: string): Promise<boolean> => {
	const identities = await listRoomParticipantIdentities(roomId);

	if (identities.length > 0) console.log(`Removing [${identities.join(', ')}] from room '${roomId}'`);

	for (const identity of identities) {
		try {
			await executeLivekitCliCommand([
				'room',
				'participants',
				'remove',
				'--room',
				roomId,
				'--identity',
				identity
			]);
		} catch (error) {
			const errorMessage = error instanceof Error ? error.message : String(error);
			console.warn(`Could not remove participant '${identity}' from room '${roomId}': ${errorMessage}`);
		}
	}

	return identities.length === 0;
};

const withLivekitCredentials = (args: string[]): string[] => {
	return [...args, '--api-key', MEET_ENV.LIVEKIT_API_KEY, '--api-secret', MEET_ENV.LIVEKIT_API_SECRET];
};

const spawnLivekitCliProcess = (args: string[], stdio: 'pipe' | 'inherit' = 'pipe'): ChildProcess => {
	return spawn('lk', withLivekitCredentials(args), { stdio });
};

const executeLivekitCliCommand = async (args: string[], timeoutMs = 10000): Promise<string> => {
	return new Promise((resolve, reject) => {
		const process = spawnLivekitCliProcess(args, 'pipe');

		let stdout = '';
		let stderr = '';
		let hasResolved = false;

		const resolveOnce = (success: boolean, payload?: string) => {
			if (hasResolved) return;

			hasResolved = true;

			if (success) {
				resolve(payload ?? '');
			} else {
				reject(new Error(payload ?? 'LiveKit CLI command failed'));
			}
		};

		process.stdout?.on('data', (chunk) => {
			stdout += chunk.toString();
		});

		process.stderr?.on('data', (chunk) => {
			stderr += chunk.toString();
		});

		process.on('error', (error) => {
			resolveOnce(false, `Failed to execute LiveKit CLI: ${error.message}`);
		});

		process.on('exit', (code) => {
			if (code === 0) {
				resolveOnce(true, stdout);
			} else {
				resolveOnce(
					false,
					`LiveKit CLI exited with code ${code}. stderr: ${stderr.trim() || 'N/A'}. stdout: ${stdout.trim() || 'N/A'}`
				);
			}
		});

		setTimeout(() => {
			process.kill();
			resolveOnce(false, `LiveKit CLI command timed out after ${timeoutMs}ms`);
		}, timeoutMs);
	});
};

const parseParticipantIdentities = (participantsListOutput: string): string[] => {
	const headerTokens = new Set(['identity', 'id', 'name']);

	const identities = participantsListOutput
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line.length > 0)
		.filter((line) => !/^[-=+|]+$/.test(line))
		.map((line) => line.split(/\s+/)[0])
		.map((token) => token.replace(/^\|+|\|+$/g, ''))
		.filter((token) => token.length > 0)
		.filter((token) => !headerTokens.has(token.toLowerCase()));

	return [...new Set(identities)];
};

const listRoomParticipantIdentities = async (roomId: string): Promise<string[]> => {
	const output = await executeLivekitCliCommand(['room', 'participants', 'list', roomId]);

	return parseParticipantIdentities(output);
};

const ensureLivekitCliInstalled = async (): Promise<void> => {
	return new Promise((resolve, reject) => {
		const checkProcess = spawn('lk', ['--version'], {
			stdio: 'pipe'
		});

		let hasResolved = false;

		const resolveOnce = (success: boolean, message?: string) => {
			if (hasResolved) return;

			hasResolved = true;

			if (success) {
				resolve();
			} else {
				reject(new Error(message || 'LiveKit CLI check failed'));
			}
		};

		checkProcess.on('error', (error) => {
			if (error.message.includes('ENOENT')) {
				resolveOnce(false, '❌ LiveKit CLI tool "lk" is not installed or not in PATH.');
			} else {
				resolveOnce(false, `Failed to check LiveKit CLI: ${error.message}`);
			}
		});

		checkProcess.on('exit', (code) => {
			if (code === 0) {
				resolveOnce(true);
			} else {
				resolveOnce(false, `LiveKit CLI exited with code ${code}`);
			}
		});

		setTimeout(() => {
			checkProcess.kill();
			resolveOnce(false, 'LiveKit CLI check timed out');
		}, 5000);
	});
};
