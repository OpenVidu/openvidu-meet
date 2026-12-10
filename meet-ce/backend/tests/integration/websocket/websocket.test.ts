import { afterAll, afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { MeetWebSocketCloseCode, type MeetWebSocketMessage } from '@openvidu-meet/typings';
import { WebSocket } from 'ws';
import { INTERNAL_CONFIG } from '../../../src/config/internal-config.js';
import { MEET_ENV } from '../../../src/environment.js';
import type { WebSocketConnection, WebSocketFeature } from '../../../src/models/websocket.model.js';
import { LoggerService } from '../../../src/services/logger.service.js';
import { RedisService } from '../../../src/services/redis.service.js';
import { WebSocketReplica } from '../../helpers/websocket-replica.js';
import { pollUntil } from '../../helpers/wait-helpers.js';

const ROOM_ID = `websocket_room_${Date.now()}`;

/** A ticket names its address: `ticket-<address>`. Any other value is unknown. */
const testFeature: WebSocketFeature = {
	credential: 'testTicket',
	resolve: async (ticket) => (ticket.startsWith('ticket-') ? { roomId: ROOM_ID, address: ticket.slice(7) } : null),
	onOpen: (connection) => connection.send('test.opened', { address: connection.address }),
	onPong: (connection) => connection.send('test.pong')
};

/** Resolves like `testFeature`, once the test opens its gate: a credential a replica takes long to check. */
const slow = { gate: Promise.resolve() };

const slowFeature: WebSocketFeature = {
	credential: 'slowTicket',
	resolve: async (ticket) => {
		await slow.gate;
		return testFeature.resolve(ticket);
	},
	onOpen: testFeature.onOpen
};

const OTHER_ROOM_ID = `${ROOM_ID}_other`;

interface HookedContext {
	ticket: string;
}

/** Records what reaches its hooks. A ticket is `ticket-<address>`, or `other-<address>` for another room. */
const hooked = {
	messages: [] as { address: string; type: string; data: unknown; context: HookedContext }[],
	rechecked: [] as { roomId: string; address: string; context: HookedContext }[],
	closeOnRecheck: false
};

const hookedFeature: WebSocketFeature<HookedContext> = {
	credential: 'hookedTicket',
	resolve: async (ticket) => {
		const [kind, address] = ticket.split(/-(.*)/s);

		return kind === 'ticket' || kind === 'other'
			? { roomId: kind === 'ticket' ? ROOM_ID : OTHER_ROOM_ID, address, context: { ticket } }
			: null;
	},
	onOpen: (connection) => connection.send('hooked.opened'),
	onMessage: ({ address, context }, type, data) => {
		hooked.messages.push({ address, type, data, context });
	},
	onRecheck: (connection: WebSocketConnection<HookedContext>) => {
		hooked.rechecked.push({ roomId: connection.roomId, address: connection.address, context: connection.context });

		if (hooked.closeOnRecheck) connection.close(MeetWebSocketCloseCode.FORBIDDEN);
	}
};

class TestReplica extends WebSocketReplica {
	constructor(redis: RedisService) {
		super(redis);
		this.register(testFeature);
		this.register(hookedFeature);
		this.register(slowFeature);
	}
}

interface TestClient {
	socket: WebSocket;
	/** Resolves with the next message, or the next one of the given type. */
	next(type?: string): Promise<MeetWebSocketMessage>;
	closed: Promise<number>;
}

const openClients: WebSocket[] = [];

const connect = (url: string, headers: Record<string, string> = {}): TestClient => {
	const socket = new WebSocket(url, { headers });
	openClients.push(socket);
	const queue: MeetWebSocketMessage[] = [];
	const waiters: (() => void)[] = [];

	socket.on('message', (frame) => {
		queue.push(JSON.parse(String(frame)) as MeetWebSocketMessage);
		waiters.splice(0).forEach((wake) => wake());
	});
	socket.on('error', () => {});

	const next = async (type?: string): Promise<MeetWebSocketMessage> => {
		for (;;) {
			const index = queue.findIndex(
				(message) => message.type !== 'heartbeat' && (!type || message.type === type)
			);

			if (index >= 0) {
				return queue.splice(0, index + 1).pop()!;
			}

			await new Promise<void>((wake) => waiters.push(wake));
		}
	};

	return { socket, next, closed: new Promise((resolve) => socket.on('close', resolve)) };
};

const connectAs = async (replica: TestReplica, address: string): Promise<TestClient> => {
	const client = connect(replica.url(`testTicket=ticket-${address}`));
	expect(await client.next()).toEqual({ type: 'test.opened', data: { address } });
	return client;
};

const connectHooked = async (replica: TestReplica, ticket: string): Promise<TestClient> => {
	const client = connect(replica.url(`hookedTicket=${ticket}`));
	expect(await client.next()).toEqual({ type: 'hooked.opened' });
	return client;
};

const answers = (url: string, headers: Record<string, string>): Promise<number | 'open'> =>
	new Promise((resolve) => {
		const socket = new WebSocket(url, { headers });
		socket.on('open', () => {
			resolve('open');
			socket.terminate();
		});
		socket.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
		socket.on('error', () => {});
	});

describe('WebSocket channel', () => {
	let replicaA: TestReplica;
	let replicaB: TestReplica;

	beforeAll(async () => {
		replicaA = new TestReplica(new RedisService(new LoggerService()));
		replicaB = new TestReplica(new RedisService(new LoggerService()));
		await Promise.all([replicaA.start(), replicaB.start()]);
	});

	afterEach(() => {
		openClients.splice(0).forEach((socket) => socket.terminate());
		hooked.messages.length = 0;
		hooked.rechecked.length = 0;
		hooked.closeOnRecheck = false;
		slow.gate = Promise.resolve();
	});

	afterAll(async () => {
		await Promise.all([replicaA.stop(), replicaB.stop()]);
	});

	describe('Delivery', () => {
		it('reaches a connection held by another replica', async () => {
			const client = await connectAs(replicaA, 'alice');

			await replicaB.send(ROOM_ID, 'alice', 'test.state', { step: 1 });

			expect(await client.next()).toEqual({ type: 'test.state', data: { step: 1 } });
		});

		it('reaches every connection of the address, whichever replica holds it', async () => {
			const onA = await connectAs(replicaA, 'alice');
			const onB = await connectAs(replicaB, 'alice');

			await replicaA.send(ROOM_ID, 'alice', 'test.state');

			expect(await onA.next()).toEqual({ type: 'test.state' });
			expect(await onB.next()).toEqual({ type: 'test.state' });
		});

		it('reaches nobody else of the room', async () => {
			const alice = await connectAs(replicaA, 'alice');
			const bob = await connectAs(replicaB, 'bob');

			await replicaA.send(ROOM_ID, 'alice', 'test.for-alice');
			await replicaA.send(ROOM_ID, 'bob', 'test.for-bob');

			expect(await alice.next()).toEqual({ type: 'test.for-alice' });
			expect(await bob.next()).toEqual({ type: 'test.for-bob' });
		});

		it('ignores what a client sends', async () => {
			const client = await connectAs(replicaA, 'alice');

			client.socket.send(JSON.stringify({ type: 'test.from-client' }));
			await replicaB.send(ROOM_ID, 'alice', 'test.state');

			expect(await client.next()).toEqual({ type: 'test.state' });
			expect(client.socket.readyState).toBe(WebSocket.OPEN);
		});

		it('never reaches a deployment on another Redis database', async () => {
			const otherDatabase = jest.replaceProperty(MEET_ENV, 'REDIS_DB', String(Number(MEET_ENV.REDIS_DB) + 1));
			const otherDeployment = new TestReplica(new RedisService(new LoggerService()));
			otherDatabase.restore();
			await otherDeployment.start();

			try {
				expect(otherDeployment.channel).not.toBe(replicaA.channel);
				const ours = await connectAs(replicaA, 'alice');
				const theirs = await connectAs(otherDeployment, 'alice');

				await replicaA.send(ROOM_ID, 'alice', 'test.ours');
				await otherDeployment.send(ROOM_ID, 'alice', 'test.theirs');

				expect(await ours.next()).toEqual({ type: 'test.ours' });
				expect(await theirs.next()).toEqual({ type: 'test.theirs' });
			} finally {
				await otherDeployment.stop();
			}
		});
	});

	describe('Client sends a message', () => {
		it('ignores the frames its feature does not take for a message, and the binary ones', async () => {
			const client = await connectHooked(replicaA, 'ticket-alice');

			client.socket.send('not json');
			client.socket.send('null');
			client.socket.send('5');
			client.socket.send('[]');
			client.socket.send(JSON.stringify({ data: { step: 1 } }));
			client.socket.send(JSON.stringify({ type: 7 }));
			client.socket.send(Buffer.from(JSON.stringify({ type: 'hooked.binary' })), { binary: true });
			client.socket.send(JSON.stringify({ type: 'hooked.last' }));

			await pollUntil(async () => hooked.messages.length > 0, { errorMessage: 'The hook was not reached' });
			expect(hooked.messages.map(({ type }) => type)).toEqual(['hooked.last']);
			expect(client.socket.readyState).toBe(WebSocket.OPEN);
		});

		it('reaches the hook of its feature with the context the connection resolved with', async () => {
			const client = await connectHooked(replicaA, 'ticket-alice');

			client.socket.send(JSON.stringify({ type: 'hooked.say', data: { text: 'hi' } }));
			client.socket.send(JSON.stringify({ type: 'hooked.nothing' }));

			await pollUntil(async () => hooked.messages.length === 2, { errorMessage: 'The hook was not reached' });
			expect(hooked.messages).toEqual([
				{ address: 'alice', type: 'hooked.say', data: { text: 'hi' }, context: { ticket: 'ticket-alice' } },
				{ address: 'alice', type: 'hooked.nothing', data: undefined, context: { ticket: 'ticket-alice' } }
			]);
		});

		it('reaches no hook of another feature', async () => {
			const client = await connectAs(replicaA, 'bob');

			client.socket.send(JSON.stringify({ type: 'hooked.say' }));
			await replicaB.send(ROOM_ID, 'bob', 'test.after');

			expect(await client.next()).toEqual({ type: 'test.after' });
			expect(hooked.messages).toEqual([]);
		});
	});

	describe('Recheck', () => {
		it('runs the hook of the connections of one address on the replica that holds them, whichever replica asks', async () => {
			await connectHooked(replicaA, 'ticket-alice');
			await connectHooked(replicaA, 'ticket-bob');
			await connectHooked(replicaA, 'ticket-carol');

			replicaB.recheck(ROOM_ID, 'alice');
			replicaB.recheck(ROOM_ID, 'carol');

			await pollUntil(async () => hooked.rechecked.length === 2, { errorMessage: 'The hook was not reached' });
			expect(hooked.rechecked).toEqual([
				{ roomId: ROOM_ID, address: 'alice', context: { ticket: 'ticket-alice' } },
				{ roomId: ROOM_ID, address: 'carol', context: { ticket: 'ticket-carol' } }
			]);
		});

		it('runs the hook of every connection of a room, on every replica, and of no other room', async () => {
			await connectHooked(replicaA, 'ticket-alice');
			await connectHooked(replicaB, 'ticket-bob');
			await connectHooked(replicaB, 'other-zed');

			replicaA.recheck(ROOM_ID);
			replicaA.recheck(OTHER_ROOM_ID);

			await pollUntil(async () => hooked.rechecked.length === 3, { errorMessage: 'The hook was not reached' });
			expect(hooked.rechecked.map(({ address }) => address).sort()).toEqual(['alice', 'bob', 'zed']);
			expect(hooked.rechecked.filter(({ roomId }) => roomId === OTHER_ROOM_ID)).toHaveLength(1);
		});

		it('writes nothing to the sockets', async () => {
			const client = await connectHooked(replicaA, 'ticket-alice');

			replicaB.recheck(ROOM_ID, 'alice');
			await pollUntil(async () => hooked.rechecked.length === 1, { errorMessage: 'The hook was not reached' });
			await replicaB.send(ROOM_ID, 'alice', 'hooked.after');

			expect(await client.next()).toEqual({ type: 'hooked.after' });
		});

		it('lets its feature close the connection with a code', async () => {
			hooked.closeOnRecheck = true;
			const client = await connectHooked(replicaA, 'ticket-alice');

			replicaB.recheck(ROOM_ID, 'alice');

			expect(await client.closed).toBe(MeetWebSocketCloseCode.FORBIDDEN);
		});
	});

	describe('Credentials', () => {
		it('refuses a handshake without a credential before the upgrade', async () => {
			const client = connect(replicaA.url('other=1'));

			expect(await client.closed).toBe(1006);
		});

		it('closes a connection with an unknown credential as forbidden', async () => {
			const client = connect(replicaA.url('testTicket=unknown'));

			expect(await client.closed).toBe(MeetWebSocketCloseCode.FORBIDDEN);
		});
	});

	describe('One connection per address on a replica', () => {
		it('closes the first connection with 1008 when a second one opens, and keeps the second', async () => {
			const first = await connectAs(replicaA, 'carol');
			const second = await connectAs(replicaA, 'carol');

			expect(await first.closed).toBe(MeetWebSocketCloseCode.REPLACED);

			await replicaB.send(ROOM_ID, 'carol', 'test.state');
			expect(await second.next()).toEqual({ type: 'test.state' });
			expect(second.socket.readyState).toBe(WebSocket.OPEN);
		});

		it('survives an oversized frame sent while its credential resolves, and keeps serving', async () => {
			let release!: () => void;
			slow.gate = new Promise((resolve) => (release = resolve));
			const oversized = connect(replicaA.url('slowTicket=ticket-carol'));
			await new Promise((resolve) => oversized.socket.once('open', resolve));

			oversized.socket.send(Buffer.alloc(INTERNAL_CONFIG.WEBSOCKET_MAX_PAYLOAD_BYTES + 1));

			expect(await oversized.closed).toBe(1009);
			release();
			await connectAs(replicaA, 'carol');
		});

		it('closes an abandoned attempt whose credential resolves late, and keeps the newer connection', async () => {
			let release!: () => void;
			slow.gate = new Promise((resolve) => (release = resolve));
			const abandoned = connect(replicaA.url('slowTicket=ticket-carol'));
			await new Promise((resolve) => abandoned.socket.once('open', resolve));
			const current = await connectAs(replicaA, 'carol');

			release();

			expect(await abandoned.closed).toBe(MeetWebSocketCloseCode.REPLACED);
			await replicaB.send(ROOM_ID, 'carol', 'test.state');
			expect(await current.next()).toEqual({ type: 'test.state' });
			expect(current.socket.readyState).toBe(WebSocket.OPEN);
		});

		it('leaves open the connection of the same address held by another replica', async () => {
			const onA = await connectAs(replicaA, 'carol');
			const onB = await connectAs(replicaB, 'carol');

			await replicaA.send(ROOM_ID, 'carol', 'test.state');

			expect(await onA.next()).toEqual({ type: 'test.state' });
			expect(await onB.next()).toEqual({ type: 'test.state' });
			expect(onA.socket.readyState).toBe(WebSocket.OPEN);
			expect(onB.socket.readyState).toBe(WebSocket.OPEN);
		});
	});

	describe('Redis subscription lost and back', () => {
		it('keeps its connections, accepts new ones and sends them what features send on open and on pong', async () => {
			const before = await connectAs(replicaA, 'dave');

			replicaA.loseSubscription();
			const during = await connectAs(replicaA, 'erin');
			replicaA.runLivenessCycle();

			expect(await during.next()).toEqual({ type: 'test.pong' });
			expect(before.socket.readyState).toBe(WebSocket.OPEN);

			await replicaA.restoreSubscription();
			await replicaB.send(ROOM_ID, 'dave', 'test.state');

			expect(await before.next('test.state')).toEqual({ type: 'test.state' });
		});
	});

	describe('Rate limit', () => {
		const previousNodeEnv = process.env.NODE_ENV;

		beforeAll(() => {
			process.env.NODE_ENV = 'production';
			replicaA.app.set('trust proxy', 'loopback');
		});

		afterAll(() => {
			process.env.NODE_ENV = previousNodeEnv;
		});

		it("counts each handshake against its client's bucket, not the proxy's", async () => {
			const url = replicaA.url('testTicket=unknown');
			const first = { 'X-Forwarded-For': '203.0.113.10' };
			const second = { 'X-Forwarded-For': '203.0.113.20' };

			for (let batch = 0; batch < 10; batch++) {
				const results = await Promise.all(Array.from({ length: 50 }, () => answers(url, first)));
				expect(results.every((result) => result === 'open')).toBe(true);
			}

			expect(await answers(url, first)).toBe(429);
			expect(await answers(url, second)).toBe('open');
		});
	});
});
