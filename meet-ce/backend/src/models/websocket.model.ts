import type { MeetWebSocketCloseCode } from '@openvidu-meet/typings';
import type { IncomingMessage } from 'http';

export interface WebSocketAddress {
	roomId: string;
	address: string;
}

/** What a credential opens: the room and address of the connection and the value its feature keeps on it. */
export interface WebSocketResolution<TContext = undefined> extends WebSocketAddress {
	context?: TContext;
}

export interface WebSocketConnection<TContext = undefined> extends WebSocketAddress {
	/** When its client last answered a ping, or opened it. */
	readonly lastSeenAt: number;
	/** The value its feature returned when it resolved the credential. */
	readonly context: TContext;
	/** Writes straight to this connection's socket, without going through the other replicas. */
	send(type: string, data?: unknown): void;
	/** Closes the connection with the code its client reads. */
	close(code: MeetWebSocketCloseCode): void;
}

/**
 * A feature that opens WebSocket connections. The hooks run only for the connections its credential
 * opened; `onPong` runs each time the connection's client answers a ping, `onMessage` each time it sends
 * a message of the form `{ type, data? }` and `onRecheck` when `WebSocketService.recheck` names the
 * connection.
 */
export interface WebSocketFeature<TContext = undefined> {
	/** Query parameter of the handshake that carries the feature's credential. */
	credential: string;
	/** The room, address and context the credential opens, or null when the feature does not know it. */
	resolve(credential: string): Promise<WebSocketResolution<TContext> | null>;
	onOpen?(connection: WebSocketConnection<TContext>): void | Promise<void>;
	onPong?(connection: WebSocketConnection<TContext>): void | Promise<void>;
	onClose?(connection: WebSocketConnection<TContext>): void | Promise<void>;
	onMessage?(connection: WebSocketConnection<TContext>, type: string, data: unknown): void | Promise<void>;
	onRecheck?(connection: WebSocketConnection<TContext>): void | Promise<void>;
}

export interface WebSocketHandshakeGuard {
	clientAddress(req: IncomingMessage): string;
	/** Counts the handshake against its client address's rate limit; false when it is over it. */
	admit(clientAddress: string): Promise<boolean>;
}
