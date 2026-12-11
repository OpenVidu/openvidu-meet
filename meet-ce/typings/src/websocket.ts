/**
 * Close codes with which the server ends a WebSocket connection.
 */
export enum MeetWebSocketCloseCode {
	/** The connection of the same address whose handshake reached the replica later took this one's place; the client does not reconnect */
	REPLACED = 1008,
	/** The credential could not be checked in time; the client reconnects */
	TRY_AGAIN_LATER = 1013,
	/** No feature knows the credential, or its feature refuses it; the client does not reconnect with the same credential */
	FORBIDDEN = 4403
}

/**
 * Message sent on a WebSocket connection, in either direction. The server ignores a message from the client
 * unless the feature that opened the connection accepts its type.
 */
export interface MeetWebSocketMessage<T = unknown> {
	/** Type of the message, namespaced by the feature it belongs to (`waitingParticipant.state`, `chat.save`), or {@link MEET_WEBSOCKET_HEARTBEAT} */
	type: string;
	/** Payload of the message; a heartbeat has none */
	data?: T;
}

/**
 * Type of the message the server sends to every WebSocket connection on each liveness cycle.
 */
export const MEET_WEBSOCKET_HEARTBEAT = 'heartbeat';
