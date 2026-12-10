import express from 'express';
import http from 'http';
import type { AddressInfo } from 'net';
import { webSocketHandshakeGuard } from '../../src/middlewares/rate-limit.middleware.js';
import { LoggerService } from '../../src/services/logger.service.js';
import { RedisService } from '../../src/services/redis.service.js';
import { RequestSessionService } from '../../src/services/request-session.service.js';
import { WebSocketService } from '../../src/services/websocket.service.js';

/**
 * A replica of the realtime channel this process plays: its own HTTP server, WebSocket service and Redis
 * connection, over the Redis database every replica of the stack shares.
 */
export class WebSocketReplica extends WebSocketService {
	readonly httpServer: http.Server;
	readonly app = express();
	private subscriptionLost = false;
	private stopped = false;

	constructor(readonly redis: RedisService = new RedisService(new LoggerService())) {
		const logger = new LoggerService();
		super(logger, redis, new RequestSessionService(logger));
		this.httpServer = http.createServer(this.app);
	}

	async start(): Promise<this> {
		await new Promise<void>((resolve) => this.httpServer.listen(0, '127.0.0.1', resolve));
		await this.attach(this.httpServer, webSocketHandshakeGuard(this.app));
		return this;
	}

	url(query: string): string {
		const { port } = this.httpServer.address() as AddressInfo;
		return `ws://127.0.0.1:${port}${this.path}?${query}`;
	}

	/**
	 * Runs a ping cycle once every connection answered the previous ping: tests run cycles back to back, and
	 * one that came before a slow pong would terminate a connection whose closing the test checks.
	 */
	runLivenessCycle(): void {
		const pending = [...this.connections.values()].flat().some(({ answeredPing }) => !answeredPing);

		if (!pending) this.checkLiveness();
	}

	/** Drops this replica's Redis subscription, as an outage of its connection would. */
	loseSubscription(): void {
		this.subscriptionLost = true;
		(this.redis as unknown as { subscriber: { disconnect(): void } }).subscriber.disconnect();
	}

	async restoreSubscription(): Promise<void> {
		this.subscriptionLost = false;
		await (this.redis as unknown as { subscriber: { connect(): Promise<void> } }).subscriber.connect();
	}

	/** Stops the replica; stopping one that already stopped does nothing. */
	async stop(): Promise<void> {
		if (this.stopped) return;

		this.stopped = true;

		if (this.subscriptionLost) await this.restoreSubscription();

		this.close();
		await new Promise((resolve) => this.httpServer.close(resolve));
		this.redis.cleanup();
	}
}
