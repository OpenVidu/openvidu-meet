import { inject, Service, signal } from '@angular/core';
import { MEET_WEBSOCKET_HEARTBEAT, MeetWebSocketCloseCode, MeetWebSocketMessage } from '@openvidu-meet/typings';
import { filter, map, Observable, Subject } from 'rxjs';
import { HttpService } from '../../../shared/services/http.service';
import { LoggerService } from '../../../shared/services/logger.service';
import { RuntimeConfigService } from '../../../shared/services/runtime-config.service';

/** Why the connection stopped on its own: the credential is unknown, a newer connection took its place, or it gave up. */
export type WebSocketStopReason = 'forbidden' | 'replaced' | 'gave_up';

export interface WebSocketCredential {
	/** Query parameter the feature registered on the server. */
	name: string;
	value: string;
}

export interface WebSocketConnectOptions {
	/** Stop, reported as `gave_up`, this long after the last message received. Without it, never give up. */
	giveUpAfterMs?: number;
	/**
	 * Type of the message that tells the server accepted the connection. The browser's `open` fires before the
	 * server checks the credential, so a connection with this option counts as open only when that message
	 * arrives, and the wait before the next attempt starts over only when the caller reports an answer
	 * ({@link WebSocketService.answered}).
	 */
	openedBy?: string;
}

const FIRST_RETRY_DELAY_MS = 1_000;
const MAX_RETRY_DELAY_MS = 30_000;
const RETRY_JITTER = 0.3;
/** The server sends a heartbeat every 20 s: this much silence means the connection is dead. */
const SILENCE_BEFORE_RECONNECT_MS = 50_000;
const SILENCE_BEFORE_WAKE_RECONNECT_MS = 25_000;

interface Session {
	url: string;
	giveUpAfterMs?: number;
	openedBy?: string;
	socket?: WebSocket;
	lastMessageAt: number;
	retryTimer?: ReturnType<typeof setTimeout>;
	silenceTimer?: ReturnType<typeof setTimeout>;
	giveUpTimer?: ReturnType<typeof setTimeout>;
}

/**
 * The WebSocket connection from the meeting client to Meet. It reconnects with the same credential
 * after any loss it did not ask for, until a feature calls {@link disconnect} or the server refuses it.
 */
@Service()
export class WebSocketService {
	private readonly runtimeConfig = inject(RuntimeConfigService);
	private readonly log = inject(LoggerService).get('OpenVidu Meet - WebSocketService');

	private session?: Session;
	private attemptsInARow = 0;
	private readonly incoming = new Subject<MeetWebSocketMessage>();
	private readonly _isConnected = signal(false);
	private readonly _failedAttempts = signal(0);
	private readonly _isAwaitingAnswer = signal(false);
	private readonly _stopReason = signal<WebSocketStopReason | undefined>(undefined);

	readonly isConnected = this._isConnected.asReadonly();
	/** Attempts in a row that ended before the connection opened. */
	readonly failedAttempts = this._failedAttempts.asReadonly();
	/** Whether the browser opened the socket and the message of {@link WebSocketConnectOptions.openedBy} has not arrived. */
	readonly isAwaitingAnswer = this._isAwaitingAnswer.asReadonly();
	readonly stopReason = this._stopReason.asReadonly();

	private readonly onWake = () => {
		const session = this.session;

		if (!session || document.visibilityState === 'hidden') return;

		if (Date.now() - session.lastMessageAt > SILENCE_BEFORE_WAKE_RECONNECT_MS) {
			this.reconnect(session);
		}
	};

	connect(credential: WebSocketCredential, { giveUpAfterMs, openedBy }: WebSocketConnectOptions = {}): void {
		this.disconnect();
		this._stopReason.set(undefined);
		this._failedAttempts.set(0);
		this.attemptsInARow = 0;
		this.session = { url: this.urlFor(credential), giveUpAfterMs, openedBy, lastMessageAt: Date.now() };
		window.addEventListener('online', this.onWake);
		document.addEventListener('visibilitychange', this.onWake);
		this.open(this.session);
	}

	messages$<T>(type: string): Observable<T> {
		return this.incoming.pipe(
			filter((message) => message.type === type),
			map((message) => message.data as T)
		);
	}

	/**
	 * Sends a message to the server.
	 *
	 * @returns Whether the connection was open: a message sent while it is not is dropped.
	 */
	send(type: string, data?: unknown): boolean {
		const socket = this.session?.socket;

		if (!socket || !this._isConnected()) return false;

		socket.send(JSON.stringify({ type, data } satisfies MeetWebSocketMessage));
		return true;
	}

	/**
	 * Closes the connection and opens it again after the wait that follows the attempts in a row since the
	 * connection last {@link answered}, which this attempt joins. It never counts in {@link failedAttempts}.
	 */
	reopen(): void {
		const session = this.session;

		if (!session) return;

		this.closeSocket(session);
		this.scheduleRetry(session);
	}

	/** The caller got a useful answer on the connection: the next wait starts from the first one again. */
	answered(): void {
		this.attemptsInARow = 0;
	}

	/** Closes the connection for good. */
	disconnect(): void {
		const session = this.session;

		if (!session) return;

		this.session = undefined;
		this.clearTimers(session);
		this.closeSocket(session);
		window.removeEventListener('online', this.onWake);
		document.removeEventListener('visibilitychange', this.onWake);
	}

	/** The address the client connects to, without any credential. */
	endpoint(): string {
		const url = new URL(
			this.runtimeConfig.resolveUrl(`${HttpService.INTERNAL_API_PATH_PREFIX}/ws`),
			window.location.href
		);
		url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
		return url.toString();
	}

	private urlFor({ name, value }: WebSocketCredential): string {
		const url = new URL(this.endpoint());
		url.searchParams.set(name, value);
		return url.toString();
	}

	private open(session: Session): void {
		const socket = new WebSocket(session.url);
		session.socket = socket;
		this.watchSilence(session);

		socket.onopen = () => {
			if (session.openedBy) {
				this._isAwaitingAnswer.set(true);
			} else {
				this.markOpen();
			}
		};

		socket.onmessage = (event: MessageEvent<string>) => this.receive(session, event.data);
		socket.onclose = (event: CloseEvent) => this.onClosed(session, socket, event.code);
	}

	private receive(session: Session, frame: string): void {
		this._failedAttempts.set(0);

		if (!session.openedBy) this.answered();

		session.lastMessageAt = Date.now();
		this.watchSilence(session);

		let message: MeetWebSocketMessage;

		try {
			message = JSON.parse(frame) as MeetWebSocketMessage;
		} catch {
			this.log.w('Ignoring a WebSocket message that is not JSON');
			return;
		}

		if (message.type === session.openedBy) this.markOpen();

		if (message.type !== MEET_WEBSOCKET_HEARTBEAT) {
			this.incoming.next(message);
		}
	}

	private markOpen(): void {
		this._isAwaitingAnswer.set(false);
		this._isConnected.set(true);
	}

	private onClosed(session: Session, socket: WebSocket, code: number): void {
		if (session.socket !== socket) return;

		session.socket = undefined;
		this._isConnected.set(false);
		this._isAwaitingAnswer.set(false);

		switch (code) {
			case MeetWebSocketCloseCode.FORBIDDEN:
				this.stop('forbidden');
				break;
			case MeetWebSocketCloseCode.REPLACED:
				this.stop('replaced');
				break;
			default:
				this._failedAttempts.update((attempts) => attempts + 1);
				this.scheduleRetry(session);
		}
	}

	private scheduleRetry(session: Session): void {
		const backoff = Math.min(FIRST_RETRY_DELAY_MS * 2 ** this.attemptsInARow++, MAX_RETRY_DELAY_MS);
		const delay = backoff * (1 - RETRY_JITTER + Math.random() * 2 * RETRY_JITTER);
		this.log.d(`WebSocket connection lost, reconnecting in ${Math.round(delay)} ms`);
		clearTimeout(session.retryTimer);
		session.retryTimer = setTimeout(() => this.open(session), delay);
	}

	private reconnect(session: Session): void {
		clearTimeout(session.retryTimer);
		this.closeSocket(session);
		this.open(session);
	}

	/** Every message, heartbeats included, proves the connection alive. */
	private watchSilence(session: Session): void {
		clearTimeout(session.silenceTimer);
		session.silenceTimer = setTimeout(() => this.reconnect(session), SILENCE_BEFORE_RECONNECT_MS);

		if (session.giveUpAfterMs !== undefined) {
			clearTimeout(session.giveUpTimer);
			const remaining = session.lastMessageAt + session.giveUpAfterMs - Date.now();
			session.giveUpTimer = setTimeout(() => this.stop('gave_up'), remaining);
		}
	}

	private stop(reason: WebSocketStopReason): void {
		this.log.w(`WebSocket connection stopped: ${reason}`);
		this.disconnect();
		this._stopReason.set(reason);
	}

	private closeSocket(session: Session): void {
		const socket = session.socket;

		if (!socket) return;

		session.socket = undefined;
		socket.onopen = null;
		socket.onmessage = null;
		socket.onclose = null;
		socket.close();
		this._isConnected.set(false);
		this._isAwaitingAnswer.set(false);
	}

	private clearTimers(session: Session): void {
		clearTimeout(session.retryTimer);
		clearTimeout(session.silenceTimer);
		clearTimeout(session.giveUpTimer);
	}
}

/**
 * A second connection of the same kind, with its own session, `isConnected` and `stopReason`, so a feature that
 * keeps one open never shares it with the wait to be let in.
 */
@Service()
export class ChatSaveWebSocketService extends WebSocketService {}
