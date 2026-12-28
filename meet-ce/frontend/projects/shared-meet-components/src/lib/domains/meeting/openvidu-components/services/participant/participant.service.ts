import { Service, Signal, WritableSignal, computed, inject, signal } from '@angular/core';
import type { MeetParticipantType } from '@openvidu-meet/typings';
import { ParticipantModel, ParticipantProperties, raisedHandQueue } from '../../models/participant.model';
import { E2eeService } from '../e2ee/e2ee.service';
import type { LocalParticipant, Participant, RemoteParticipant, SendTextOptions } from '../livekit';
import { ConnectionQuality, Track } from '../livekit';
import { LocalMediaService } from '../local-media/local-media.service';
import { FloatingTileService } from '../layout/floating-tile.service';
import { StreamLayoutStateService } from '../layout/stream-layout-state.service';
import { MeetingLiveKitService } from '../meeting-livekit/meeting-livekit.service';
import { LoggerService } from '../../../../../shared/services/logger.service';
import { MeetStorageService } from '../../../../../shared/services/storage.service';

/** Name shown for a participant whose name could not be decrypted. */
const MASKED_PARTICIPANT_NAME = '******';

/** Whether a name can be an encrypted one; a name that cannot is a plain name. */
const isBase64 = (text: string): boolean => {
	try {
		atob(text);

		return true;
	} catch {
		return false;
	}
};

/** A remote participant who joined with another encryption key. */
export interface DifferentKeyParticipant {
	identity: string;
	/** Whether the participant was already in the meeting when the local participant joined. */
	presentAtJoin: boolean;
}

@Service()
export class ParticipantService {
	private readonly meetingLiveKitService = inject(MeetingLiveKitService);
	private readonly localMedia = inject(LocalMediaService);
	private readonly streamLayoutService = inject(StreamLayoutStateService);
	private readonly floatingTileService = inject(FloatingTileService);
	private readonly meetStorageService = inject(MeetStorageService);
	private readonly e2eeService = inject(E2eeService);
	private readonly log = inject(LoggerService).get('ParticipantService');

	/**
	 * Local participant Signal for reactive programming with Angular signals.
	 */
	localParticipant: Signal<ParticipantModel | undefined>;
	private _localParticipant: WritableSignal<ParticipantModel | undefined> = signal<ParticipantModel | undefined>(
		undefined
	);
	readonly localParticipantNameSignal = computed(() => this._localParticipant()?.name ?? '');
	readonly localParticipantIdentitySignal = computed(() => this._localParticipant()?.identity ?? '');

	/**
	 * Remote participants Signal for reactive programming with Angular signals.
	 * This is a modern alternative to remoteParticipants$ Observable.
	 * @since Angular 16+
	 */
	remoteParticipants: Signal<ParticipantModel[]>;
	private _remoteParticipants: WritableSignal<ParticipantModel[]> = signal<ParticipantModel[]>([]);
	/** The identities of the remote participants already in the meeting when the local one joined; unknown until then. */
	private readonly presentAtJoin = signal<ReadonlySet<string> | undefined>(undefined);
	private readonly participants = computed(() => {
		const local = this._localParticipant();
		return local ? [local, ...this._remoteParticipants()] : this._remoteParticipants();
	});
	readonly totalParticipantsSignal = computed(() => this.participants().length);
	/** The remote participants whose name could not be decrypted, so they joined with another key. */
	readonly differentKeyParticipants = computed<DifferentKeyParticipant[]>(() => {
		const present = this.presentAtJoin();

		return present
			? this._remoteParticipants()
					.filter((participant) => participant.isNameUndecryptable)
					.map(({ identity }) => ({ identity, presentAtJoin: present.has(identity) }))
			: [];
	});
	/**
	 * The participants with a raised hand, the local one included, in the order they raised it. Every
	 * client derives it from the same server-written attribute, so the queue reads the same everywhere.
	 */
	readonly raisedHands = computed(() =>
		raisedHandQueue(this.participants(), (participant) => participant.handRaiseDate)
	);
	/** The 1-based queue position of every raised hand, by participant identity. */
	readonly handQueuePositions = computed(
		() => new Map(this.raisedHands().map((participant, index) => [participant.identity, index + 1]))
	);
	/** The remote participants with their raised hands first, in queue order, then the rest in join order. */
	readonly remoteParticipantsByHand = computed(() => {
		const remotes = this._remoteParticipants();
		const raised = raisedHandQueue(remotes, (participant) => participant.handRaiseDate);
		return [...raised, ...remotes.filter((participant) => !participant.isHandRaised)];
	});

	/** Whether a participant of the meeting, the local one included, publishes any track. */
	readonly hasRoomTracksPublished = computed(() =>
		this.participants().some((participant) => participant.tracks.length > 0)
	);

	/**
	 * @internal
	 */
	constructor() {
		this.localParticipant = this._localParticipant.asReadonly();
		this.remoteParticipants = this._remoteParticipants.asReadonly();
	}

	/**
	 * @internal
	 */
	clear(): void {
		this._localParticipant.set(undefined);
		this._remoteParticipants.set([]);
		this.presentAtJoin.set(undefined);
		this.streamLayoutService.clearAllViewState();
	}

	/**
	 * @internal
	 * Setting up the local participant object.
	 * @param participant
	 */
	setLocalParticipant(participant: LocalParticipant) {
		const room = this.meetingLiveKitService.getRoom();
		const newParticipant = this.newParticipant({
			participant,
			room,
			localCamera: this.localMedia.camera,
			localMicrophone: this.localMedia.microphone
		});
		this._localParticipant.set(newParticipant);
	}

	/**
	 * Connects to the room and starts publishing the local devices, without waiting for them: the
	 * meeting shows as soon as the participants in it are known.
	 * @internal
	 */
	async connect(): Promise<void> {
		await this.meetingLiveKitService.connect();
		this.presentAtJoin.set(
			new Set(
				[...this.meetingLiveKitService.getRoom().remoteParticipants.values()].map(({ identity }) => identity)
			)
		);
		this.setLocalParticipant(this.meetingLiveKitService.getRoom().localParticipant);

		this.log.d('Connected to room', this.meetingLiveKitService.getRoom());
		this.meetingLiveKitService.getRoom().remoteParticipants.forEach((p) => {
			this.addRemoteParticipant(p);
		});

		// Auto-float on entry too, unless the user has explicitly docked their tile before.
		if (this._remoteParticipants().length > 0 && this.meetStorageService.getLocalTileFloating() !== false) {
			this.streamLayoutService.floatLocalCameraVideo(this._localParticipant());
		}

		const localParticipant = this._localParticipant();

		if (localParticipant) {
			void this.localMedia.publish(localParticipant);
		}
	}

	/** Floats the local camera video over the layout or docks it into the grid, which forgets its corner and size, and remembers the choice. */
	setLocalCameraFloating(floating: boolean): void {
		const local = this._localParticipant();

		if (floating) {
			this.streamLayoutService.floatLocalCameraVideo(local);
		} else {
			this.streamLayoutService.dockLocalCameraVideo(local);
			this.floatingTileService.reset();
		}

		this.meetStorageService.setLocalTileFloating(floating);
	}

	/**
	 * Sends a text to the room as a text stream, to the participants in the destination identities of the options.
	 * @param text
	 * @param {SendTextOptions} options [SendTextOptions](https://docs.livekit.io/reference/client-sdk-js/interfaces/SendTextOptions.html)
	 */
	async sendText(text: string, options: SendTextOptions): Promise<void> {
		const localParticipant = this.localParticipant();

		if (localParticipant) {
			await localParticipant.sendText(text, options);
			return;
		}

		return Promise.reject('Local participant not found');
	}

	/**
	 * Sets as speaking to all participants given in the array.
	 * @param speakers
	 * @internal
	 */
	setSpeaking(speakers: Participant[]) {
		// Reset speaking state for all participants (_speaking signal update is a no-op if unchanged).
		this._localParticipant()?.setSpeaking(false);
		this.remoteParticipants().forEach((p) => p.setSpeaking(false));

		// Set speaking state for active speakers.
		speakers.forEach((s) => {
			if (s.isLocal) {
				this._localParticipant()?.setSpeaking(true);
			} else {
				this.remoteParticipants()
					.find((p) => p.sid === s.sid)
					?.setSpeaking(true);
			}
		});
		// Signal propagation is automatic via the _speaking signal in ParticipantModel.
	}

	/**
	 * Sets the encryption error state for a participant.
	 * This is called when a participant cannot decrypt video streams due to an incorrect encryption key.
	 * @param participantSid - The SID of the participant with the encryption error
	 * @param hasError - Whether the participant has an encryption error
	 * @internal
	 */
	setEncryptionError(participantSid: string, hasError: boolean) {
		const local = this._localParticipant();

		if (local?.sid === participantSid) {
			local.setEncryptionError(hasError);
		} else {
			this.remoteParticipants()
				.find((p) => p.sid === participantSid)
				?.setEncryptionError(hasError);
		}
		// Signal propagation is automatic via the _hasEncryptionError signal in ParticipantModel.
	}

	/**
	 * Sets the connection quality for a participant.
	 * @param participantSid - The SID of the participant
	 * @param quality - The new connection quality value
	 * @internal
	 */
	setConnectionQuality(participantSid: string, quality: ConnectionQuality) {
		const local = this._localParticipant();

		if (local?.sid === participantSid) {
			local.setConnectionQuality(quality);
		} else {
			this.remoteParticipants()
				.find((p) => p.sid === participantSid)
				?.setConnectionQuality(quality);
		}
		// Signal propagation is automatic via the _connectionQuality signal in ParticipantModel.
	}

	/**
	 * Returns the current connection quality for a participant (local or remote),
	 * or `undefined` when no participant with the given SID is tracked.
	 * @param participantSid - The SID of the participant
	 * @internal
	 */
	getConnectionQuality(participantSid: string): ConnectionQuality | undefined {
		const local = this._localParticipant();

		if (local?.sid === participantSid) {
			return local.connectionQuality;
		}

		return this.getRemoteParticipantBySid(participantSid)?.connectionQuality;
	}

	/**
	 * Returns the local participant name.
	 */
	getMyName(): string | undefined {
		return this.localParticipantNameSignal() || undefined;
	}

	getMyIdentity(): string | undefined {
		return this.localParticipantIdentitySignal() || undefined;
	}

	getMyType(): MeetParticipantType | undefined {
		return this._localParticipant()?.type;
	}

	/**
	 * Forces to update the local participant object and notify signal consumers.
	 * @deprecated No longer needed — ParticipantModel state is now signal-based and propagates
	 * reactively. Kept for external consumers and subclasses that may override it.
	 */
	updateLocalParticipant() {
		this._localParticipant()?.bump();
	}

	/**
	 * Returns the participant with the given identity.
	 * @param identity
	 * @returns
	 */
	getParticipantByIdentity(identity: string): ParticipantModel | undefined {
		if (this._localParticipant()?.identity === identity) {
			return this._localParticipant();
		}

		return this.remoteParticipants().find((p) => p.identity === identity);
	}

	/* ------------------------------ Remote Participants ------------------------------ */

	/**
	 * Returns the remote participant with the given sid.
	 * @param sid
	 */
	getRemoteParticipantBySid(sid: string): ParticipantModel | undefined {
		return this.remoteParticipants().find((p) => p.sid === sid);
	}

	/**
	 * Returns the remote participant with the given identity.
	 * @param identity
	 */
	getRemoteParticipantByIdentity(identity: string): ParticipantModel | undefined {
		return this.remoteParticipants().find((p) => p.identity === identity);
	}

	/**
	 * @internal
	 */
	addRemoteParticipant(participant: RemoteParticipant) {
		// LiveKit replays the events it held back during a reconnect once it is over, including the
		// join of a participant who has left in the meantime.
		if (!this.meetingLiveKitService.hasRemoteParticipant(participant)) return;

		const remotes = this._remoteParticipants();
		const existing = remotes.find((p) => p.sid === participant.sid);

		if (existing) {
			// The LiveKit participant object is mutated in-place by the SDK (new track publications).
			// Bumping the model's revision signal causes streams to recompute reactively —
			// no need to clone ParticipantModel or spread the participants array.
			existing.bump();
		} else {
			this._remoteParticipants.set([...remotes, this.newParticipant({ participant })]);
		}
	}

	/**
	 * Removes participant track from the remote participant object.
	 * @param participant
	 * @param trackSid
	 * @internal
	 */
	removeRemoteParticipantTrack(participant: RemoteParticipant, trackSid: string) {
		const model = this._remoteParticipants().find((p) => p.sid === participant.sid);

		if (model) {
			const track = model.tracks.find((t) => t.trackSid === trackSid);
			track?.track?.stop();
			track?.track?.detach();
			// LiveKit has already removed the publication from the participant; bump to recompute.
			model.bump();
		}
	}

	/**
	 * @internal
	 */
	removeRemoteParticipant(sid: string) {
		const remotes = [...this.remoteParticipants()];
		const index = remotes.findIndex((p) => p.sid === sid);

		if (index !== -1) {
			// Drop the leaver's view state (pins/floats/mutes) so a rejoin with the same
			// identity does not inherit it.
			this.streamLayoutService.clearParticipantViewState(remotes[index]);
			remotes.splice(index, 1);
			this._remoteParticipants.set(remotes);
		}
	}

	/**
	 * Sets the remote participant video track element muted or unmuted.
	 *
	 * When {@link source} is provided, only the matching stream (camera or screen-share) is
	 * affected.
	 *
	 * Omit {@link source} to mute the whole participant.
	 *
	 * @internal
	 */
	setRemoteMutedForcibly(sid: string, value: boolean, source?: Track.Source) {
		if (!this.getRemoteParticipantBySid(sid)) return;

		// View state lives in StreamLayoutStateService signals — streams() picks it up reactively.
		this.streamLayoutService.setParticipantMutedForcibly(sid, value, source);
	}

	private newParticipant(props: ParticipantProperties): ParticipantModel {
		// Every model reads its per-viewer view state (pin/float/mute) from the layout store.
		const participant = new ParticipantModel({ viewState: this.streamLayoutService, ...props });

		// Decrypt participant name asynchronously if E2EE is enabled
		this.decryptParticipantName(participant);

		return participant;
	}

	/**
	 * Decrypts the participant name if E2EE is enabled.
	 * Updates the participant model asynchronously.
	 * @param participant - The participant model to decrypt the name for
	 * @private
	 */
	private async decryptParticipantName(participant: ParticipantModel): Promise<void> {
		const originalName = participant.name;

		if (!originalName) {
			return;
		}

		try {
			participant.setDecryptedName(await this.e2eeService.decrypt(originalName, participant.identity));
		} catch (error) {
			if (!isBase64(originalName)) return;

			this.log.w('Failed to decrypt participant name:', error);
			participant.markNameUndecryptable();
			participant.setDecryptedName(MASKED_PARTICIPANT_NAME);
		}
	}
}
