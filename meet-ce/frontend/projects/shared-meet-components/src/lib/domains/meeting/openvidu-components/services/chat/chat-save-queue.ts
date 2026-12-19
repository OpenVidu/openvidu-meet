import type { MeetChatChangeMissing, MeetChatChannel, MeetChatSaveConfirmation } from '@openvidu-meet/typings';
import { MeetChatSaveMessageType } from '@openvidu-meet/typings';
import type { ChatSaveWebSocketService } from '../../../services/websocket.service';
import {
	channelOf,
	idOf,
	isPendingChange,
	PendingChange,
	sameTarget,
	savingFrameOf,
	Unconfirmed,
	UnconfirmedMessage
} from './chat-wire';

/**
 * How long the oldest unconfirmed message waits for the server's confirmation before it is sent again, and how
 * long the server has to announce a saving connection ready before it is taken for lost.
 */
export const RESEND_AFTER_MS = 5_000;

/**
 * What this participant sent that the server has not confirmed storing, with the sending again that goes on until it
 * does: the oldest alone, since the server takes one frame of a connection at a time.
 */
export class ChatSaveQueue {
	private unconfirmed: Unconfirmed[] = [];
	private resendTimer?: ReturnType<typeof setTimeout>;
	/** Changes whose message the server has not stored yet, sent again one at a time. */
	private parked: PendingChange[] = [];
	/** The parked change on the server alone, awaiting its answer. */
	private probe?: PendingChange;
	private parkedTimer?: ReturnType<typeof setTimeout>;
	private settledWaiters: (() => void)[] = [];

	constructor(private readonly socket: ChatSaveWebSocketService) {
		socket.messages$(MeetChatSaveMessageType.READY).subscribe(() => {
			this.probe = undefined;

			if (this.unconfirmed.length === 0) socket.answered();

			this.sendOldest();
		});
		socket.messages$<MeetChatSaveConfirmation>(MeetChatSaveMessageType.SAVED).subscribe((confirmation) => {
			socket.answered();
			this.release('changeId' in confirmation ? confirmation.changeId : confirmation.messageId);
		});
		socket.messages$<MeetChatChangeMissing>(MeetChatSaveMessageType.MISSING).subscribe(({ changeId }) => {
			socket.answered();
			this.park(changeId);
		});
	}

	/** The messages the server has not confirmed. */
	messages(): UnconfirmedMessage[] {
		return this.unconfirmed.filter((item): item is UnconfirmedMessage => !isPendingChange(item));
	}

	/** The changes the server has not confirmed, the parked ones last. */
	changes(): PendingChange[] {
		return [...this.unconfirmed.filter(isPendingChange), ...this.parked];
	}

	/** Resolves once the server has confirmed everything unconfirmed; the parked changes are not waited for. */
	settled(): Promise<void> {
		return this.unconfirmed.length === 0
			? Promise.resolve()
			: new Promise((resolve) => this.settledWaiters.push(resolve));
	}

	/** Whether the server has no frame of this participant to answer, so the next one can go at once. */
	isIdle(): boolean {
		return this.unconfirmed.length === 0 && !this.probe;
	}

	/** Sends a copy of the item to the server only. */
	send(item: Unconfirmed): void {
		this.socket.send(...savingFrameOf(item));
	}

	/** Keeps the item until the server confirms it. */
	keep(item: Unconfirmed): void {
		this.unconfirmed.push(item);

		if (this.unconfirmed.length === 1) this.armResend();
	}

	/**
	 * Keeps a change until the server confirms it. It waits parked, unsent, behind a change of the same
	 * message that is parked, so the server applies them in the order they were made.
	 *
	 * @returns Whether the change is to be sent to the server now
	 */
	keepChange(change: PendingChange): boolean {
		if (this.parked.some((parked) => sameTarget(parked, change))) {
			this.parked.push(change);
			return false;
		}

		const idle = this.isIdle();

		this.keep(change);

		return idle;
	}

	/** Stops keeping what the server confirmed, and when it was the one on the server the next one goes. */
	release(id: string): void {
		const parked = this.parked.findIndex(({ changeId }) => changeId === id);

		if (parked !== -1) {
			this.parked.splice(parked, 1);

			if (this.probe?.changeId === id) this.probeAnswered();

			return;
		}

		const index = this.unconfirmed.findIndex((unconfirmed) => idOf(unconfirmed) === id);

		if (index === -1) return;

		this.unconfirmed.splice(index, 1);
		this.armResend();
		this.resolveSettled();

		if (index === 0) this.sendOldest();
	}

	/**
	 * Forgets what the server has not confirmed of a chat, or of every chat when none is named. When that was the one on
	 * the server, the next goes at once.
	 */
	drop(channel?: MeetChatChannel): void {
		const kept = (item: Unconfirmed) => channel !== undefined && channelOf(item) !== channel;
		const oldest = this.unconfirmed[0];

		this.unconfirmed = this.unconfirmed.filter(kept);
		this.parked = this.parked.filter(kept);

		if (this.probe && !kept(this.probe)) this.probe = undefined;

		if (this.parked.length === 0) {
			clearTimeout(this.parkedTimer);
			this.parkedTimer = undefined;
		}

		this.armResend();
		this.resolveSettled();

		if (this.unconfirmed[0] !== oldest) this.sendOldest();
	}

	/**
	 * The server has not stored the message of a change. The change leaves the queue, with the later changes of
	 * that message, for the parked ones, so the participant's own messages go on; and one that was a retry
	 * goes behind the other parked ones.
	 */
	private park(changeId: string) {
		const queued = this.unconfirmed.findIndex((item) => isPendingChange(item) && item.changeId === changeId);

		if (queued !== -1) {
			const [change] = this.unconfirmed.splice(queued, 1) as [PendingChange];
			const isFollower = (item: Unconfirmed): item is PendingChange =>
				isPendingChange(item) && sameTarget(item, change);

			this.parked.push(change, ...this.unconfirmed.filter(isFollower));
			this.unconfirmed = this.unconfirmed.filter((item) => !isFollower(item));
			this.armResend();
			this.armParked();
			this.resolveSettled();

			if (queued === 0) this.sendOldest();
		} else if (this.probe?.changeId === changeId) {
			const target = this.probe;

			this.parked = [
				...this.parked.filter((parked) => !sameTarget(parked, target)),
				...this.parked.filter((parked) => sameTarget(parked, target))
			];
			this.probeAnswered();
		}
	}

	private resolveSettled() {
		if (this.unconfirmed.length === 0) this.settledWaiters.splice(0).forEach((resolve) => resolve());
	}

	private probeAnswered() {
		this.probe = undefined;
		this.sendOldest();
	}

	private armParked() {
		if (this.parkedTimer === undefined && this.parked.length > 0) {
			this.parkedTimer = setTimeout(() => this.retryParked(), RESEND_AFTER_MS);
		}
	}

	/** Sends the oldest parked change alone, when no other frame is on the server, and goes on until none is left. */
	private retryParked() {
		this.parkedTimer = undefined;
		this.probe = undefined;

		if (this.isIdle() && this.parked.length > 0) {
			this.probe = this.parked[0];
			this.send(this.probe);
		}

		this.armParked();
	}

	private armResend() {
		clearTimeout(this.resendTimer);
		this.resendTimer =
			this.unconfirmed.length > 0 ? setTimeout(() => this.resendOldest(), RESEND_AFTER_MS) : undefined;
	}

	/** An open saving connection that did not confirm in time is taken for lost and opens again, which sends the oldest. */
	private resendOldest() {
		if (this.socket.isConnected()) {
			this.socket.reopen();
		} else {
			this.sendOldest();
		}
	}

	/** Sends the oldest unconfirmed message or change to the server only: the others already have it. */
	private sendOldest() {
		const oldest = this.unconfirmed[0];

		if (!oldest) return;

		this.send(oldest);
		this.armResend();
	}
}
