import type { MeetWebSocketMessage } from '@openvidu-meet/typings';
import { MEET_WEBSOCKET_HEARTBEAT, MeetWebSocketCloseCode } from '@openvidu-meet/typings';
import type { IncomingMessage, Server } from 'http';
import { STATUS_CODES } from 'http';
import { inject, injectable } from 'inversify';
import ms from 'ms';
import type { Duplex } from 'stream';
import { WebSocket, WebSocketServer } from 'ws';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import type {
	WebSocketConnection,
	WebSocketFeature,
	WebSocketHandshakeGuard,
	WebSocketResolution
} from '../models/websocket.model.js';
import { withTimeout } from '../utils/concurrency.utils.js';
import { getBasePath } from '../utils/html-dynamic-base-path.utils.js';
import { LoggerService } from './logger.service.js';
import { RedisService } from './redis.service.js';
import { RequestSessionService } from './request-session.service.js';

interface PublishedMessage extends MeetWebSocketMessage {
	roomId: string;
	addresses: string[];
}

/** Asks the replicas to run the `onRecheck` hook of the connections of a room, or of one address of it. */
interface PublishedRecheck {
	recheck: true;
	roomId: string;
	address?: string;
}

class Connection implements WebSocketConnection<unknown> {
	lastSeenAt = Date.now();
	answeredPing = true;

	/** `handshake` orders the connections of a replica by the arrival of their handshake. */
	constructor(
		readonly handshake: number,
		readonly roomId: string,
		readonly address: string,
		readonly context: unknown,
		readonly feature: WebSocketFeature<unknown>,
		readonly socket: WebSocket
	) {}

	send(type: string, data?: unknown): void {
		if (this.socket.readyState !== WebSocket.OPEN) return;

		const message: MeetWebSocketMessage = { type, data };
		this.socket.send(JSON.stringify(message));
	}

	close(code: MeetWebSocketCloseCode): void {
		this.socket.close(code);
	}
}

const UNRESOLVED = Symbol('credential unresolved');

/**
 * Messages published while a replica's subscription is down never reach its connections: features
 * send their state from their hooks, straight to the connection.
 */
@injectable()
export class WebSocketService {
	protected readonly features: WebSocketFeature<unknown>[] = [];
	protected readonly connections = new Map<string, Connection>();
	protected readonly webSocketServer = new WebSocketServer({
		noServer: true,
		maxPayload: INTERNAL_CONFIG.WEBSOCKET_MAX_PAYLOAD_BYTES
	});
	protected pendingHandshakes = 0;
	protected handshakes = 0;
	protected livenessTimer?: NodeJS.Timeout;

	constructor(
		@inject(LoggerService) protected logger: LoggerService,
		@inject(RedisService) protected redisService: RedisService,
		@inject(RequestSessionService) protected requestSessionService: RequestSessionService
	) {}

	get path(): string {
		return `${getBasePath()}${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1.slice(1)}${INTERNAL_CONFIG.WEBSOCKET_PATH}`;
	}

	/** Publish/subscribe ignores the database number, so the channel carries it. */
	get channel(): string {
		return `ov_meet:realtime:${this.redisService.database}`;
	}

	register(feature: WebSocketFeature<unknown>): void {
		this.features.push(feature);
	}

	async attach(httpServer: Server, guard: WebSocketHandshakeGuard): Promise<void> {
		httpServer.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
			void this.requestSessionService.run(() =>
				this.handleUpgrade(req, socket, head, guard).catch((error: unknown) => {
					this.logger.error('Error handling a WebSocket handshake', error);
					socket.destroy();
				})
			);
		});
		this.livenessTimer = setInterval(() => this.checkLiveness(), ms(INTERNAL_CONFIG.WEBSOCKET_PING_INTERVAL));

		try {
			await this.redisService.subscribe(this.channel, (message) => this.deliver(message));
		} catch (error) {
			this.logger.error(
				`Could not subscribe to the Redis channel '${this.channel}': WebSocket messages from other replicas will not arrive. A Redis user restricted by ACL needs the channel permission '&ov_meet:*'`,
				error
			);
		}
	}

	async send(roomId: string, address: string, type: string, data?: unknown): Promise<void> {
		await this.sendMany(roomId, [address], type, data);
	}

	async sendMany(roomId: string, addresses: string[], type: string, data?: unknown): Promise<void> {
		const message: PublishedMessage = { roomId, addresses, type, data };
		await this.redisService.publish(this.channel, JSON.stringify(message));
	}

	/**
	 * Asks the replicas to check again the connections of a room, or of one address of it, through the
	 * `onRecheck` hook of their feature. It is not awaited: a request never waits for Redis, and one that
	 * cannot be published is logged, since each feature checks its connections again by itself too.
	 */
	recheck(roomId: string, address?: string): void {
		const message: PublishedRecheck = { recheck: true, roomId, address };
		this.redisService
			.publish(this.channel, JSON.stringify(message))
			.catch((error: unknown) => this.logger.warn(`Could not publish a recheck for room '${roomId}'`, error));
	}

	close(): void {
		clearInterval(this.livenessTimer);

		for (const connection of this.connections.values()) {
			connection.socket.terminate();
		}

		this.webSocketServer.close();
	}

	protected async handleUpgrade(
		req: IncomingMessage,
		socket: Duplex,
		head: Buffer,
		guard: WebSocketHandshakeGuard
	): Promise<void> {
		const destroySocket = () => socket.destroy();
		socket.on('error', destroySocket);

		const query = new URL(req.url ?? '/', 'http://localhost');
		const feature = this.features.find(({ credential }) => query.searchParams.has(credential));

		if (query.pathname !== this.path || !feature) {
			socket.destroy();
			return;
		}

		if (this.pendingHandshakes >= INTERNAL_CONFIG.WEBSOCKET_MAX_PENDING_HANDSHAKES) {
			this.logger.warn('WebSocket handshake refused: too many handshakes in flight');
			this.refuse(socket, 429);
			return;
		}

		const handshake = ++this.handshakes;
		this.pendingHandshakes++;

		try {
			const clientAddress = guard.clientAddress(req);

			if (!(await guard.admit(clientAddress))) {
				this.logger.warn(`Rate limit exceeded for a WebSocket handshake from IP ${clientAddress}`);
				this.refuse(socket, 429);
				return;
			}

			const webSocket = await this.upgrade(req, socket, head);
			socket.off('error', destroySocket);

			if (!webSocket) return;

			const resolution = await this.resolveCredential(feature, query.searchParams.get(feature.credential)!);

			if (webSocket.readyState !== WebSocket.OPEN) return;

			if (resolution === UNRESOLVED) {
				webSocket.close(MeetWebSocketCloseCode.TRY_AGAIN_LATER);
			} else if (!resolution) {
				webSocket.close(MeetWebSocketCloseCode.FORBIDDEN);
			} else {
				this.open(webSocket, feature, resolution, handshake);
			}
		} finally {
			this.pendingHandshakes--;
		}
	}

	/** Null when the handshake was refused, which ws answers and closes on its own. */
	protected upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<WebSocket | null> {
		return new Promise((resolve) => {
			socket.once('close', () => resolve(null));
			this.webSocketServer.handleUpgrade(req, socket, head, resolve);
		});
	}

	protected async resolveCredential(
		feature: WebSocketFeature<unknown>,
		credential: string
	): Promise<WebSocketResolution<unknown> | null | typeof UNRESOLVED> {
		try {
			return await withTimeout(
				feature.resolve(credential),
				ms(INTERNAL_CONFIG.WEBSOCKET_CREDENTIAL_TIMEOUT),
				UNRESOLVED
			);
		} catch (error) {
			this.logger.error('Error resolving a WebSocket credential', error);
			return UNRESOLVED;
		}
	}

	protected open(
		webSocket: WebSocket,
		feature: WebSocketFeature<unknown>,
		{ roomId, address, context }: WebSocketResolution<unknown>,
		handshake: number
	): void {
		const connection = new Connection(handshake, roomId, address, context, feature, webSocket);
		const key = this.keyOf(roomId, address);
		const earlier = this.connections.get(key);

		if (earlier && earlier.handshake > handshake) {
			connection.close(MeetWebSocketCloseCode.REPLACED);
			return;
		}

		earlier?.close(MeetWebSocketCloseCode.REPLACED);
		this.connections.set(key, connection);

		webSocket.on('pong', () => {
			connection.answeredPing = true;
			connection.lastSeenAt = Date.now();
			this.runHook(connection, 'onPong', (feature) => feature.onPong?.(connection));
		});
		webSocket.on('message', (frame, isBinary) => {
			if (!isBinary && feature.onMessage) this.deliverClientMessage(connection, (frame as Buffer).toString());
		});
		webSocket.on('close', () => {
			this.forget(connection);
			this.runHook(connection, 'onClose', (feature) => feature.onClose?.(connection));
		});
		webSocket.on('error', (error) => this.logger.debug(`WebSocket connection error in room '${roomId}'`, error));

		this.logger.debug(`WebSocket connection opened in room '${roomId}'`);
		this.runHook(connection, 'onOpen', (feature) => feature.onOpen?.(connection));
	}

	protected checkLiveness(): void {
		for (const connection of this.connections.values()) {
			if (!connection.answeredPing) {
				connection.socket.terminate();
				continue;
			}

			connection.answeredPing = false;
			connection.socket.ping();
			connection.send(MEET_WEBSOCKET_HEARTBEAT);
		}
	}

	/** A frame that is not a `{ type, data? }` object is ignored, as every frame of a feature without the hook is. */
	protected deliverClientMessage(connection: Connection, frame: string): void {
		try {
			const { type, data } = (JSON.parse(frame) as Partial<MeetWebSocketMessage> | null) ?? {};

			if (typeof type === 'string') {
				this.runHook(connection, 'onMessage', (feature) => feature.onMessage?.(connection, type, data));
			}
		} catch {
			this.logger.debug(`Ignored a WebSocket frame that is not JSON in room '${connection.roomId}'`);
		}
	}

	protected deliver(rawMessage: string): void {
		let message: PublishedMessage | PublishedRecheck;

		try {
			message = JSON.parse(rawMessage) as PublishedMessage | PublishedRecheck;
		} catch (error) {
			this.logger.warn('Ignoring a WebSocket message that is not JSON', error);
			return;
		}

		if ('recheck' in message) {
			this.recheckConnections(message);
			return;
		}

		for (const address of message.addresses) {
			this.connections.get(this.keyOf(message.roomId, address))?.send(message.type, message.data);
		}
	}

	protected recheckConnections({ roomId, address }: PublishedRecheck): void {
		const connections =
			address === undefined
				? [...this.connections.values()].filter((connection) => connection.roomId === roomId)
				: [this.connections.get(this.keyOf(roomId, address))].filter((connection) => connection !== undefined);

		for (const connection of connections) {
			this.runHook(connection, 'onRecheck', (feature) => feature.onRecheck?.(connection));
		}
	}

	protected forget(connection: Connection): void {
		const key = this.keyOf(connection.roomId, connection.address);

		if (this.connections.get(key) === connection) this.connections.delete(key);
	}

	protected runHook(
		connection: Connection,
		name: string,
		call: (feature: WebSocketFeature<unknown>) => void | Promise<void> | undefined
	): void {
		Promise.resolve()
			.then(() => call(connection.feature))
			.catch((error: unknown) => this.logger.error(`Error in the WebSocket ${name} hook`, error));
	}

	protected refuse(socket: Duplex, status: number): void {
		socket.once('finish', () => socket.destroy());
		socket.end(`HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
	}

	protected keyOf(roomId: string, address: string): string {
		return JSON.stringify([roomId, address]);
	}
}
