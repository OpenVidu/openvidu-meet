import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MeetWebSocketCloseCode } from '@openvidu-meet/typings';
import { LoggerService } from '../../../shared/services/logger.service';
import { RuntimeConfigService } from '../../../shared/services/runtime-config.service';
import { ChatSaveWebSocketService, WebSocketService } from './websocket.service';

class LoggerServiceStub {
	get() {
		return { d: () => {}, w: () => {}, e: () => {} };
	}
}

class FakeWebSocket {
	static instances: FakeWebSocket[] = [];

	onopen: (() => void) | null = null;
	onmessage: ((event: { data: string }) => void) | null = null;
	onclose: ((event: { code: number }) => void) | null = null;
	readonly close = jasmine.createSpy('close');
	readonly send = jasmine.createSpy('send');

	constructor(readonly url: string) {
		FakeWebSocket.instances.push(this);
	}

	static get latest(): FakeWebSocket {
		return FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
	}

	serverOpens(): void {
		this.onopen?.();
	}

	serverSends(message: object): void {
		this.onmessage?.({ data: JSON.stringify(message) });
	}

	serverCloses(code: number): void {
		this.onclose?.({ code });
	}
}

const CREDENTIAL = { name: 'waitingTicket', value: 'ticket 1' };

describe('WebSocketService', () => {
	let service: WebSocketService;
	let serverBaseUrl: ReturnType<typeof signal<string>>;
	const originalWebSocket = window.WebSocket;

	const resolveUrl = (path: string) => `${serverBaseUrl() || '/meet'}/${path}`;

	beforeEach(() => {
		FakeWebSocket.instances = [];
		window.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
		jasmine.clock().install();
		jasmine.clock().mockDate(new Date('2026-11-10T10:00:00Z'));
		spyOn(Math, 'random').and.returnValue(0.5);
		serverBaseUrl = signal('');

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{ provide: LoggerService, useClass: LoggerServiceStub },
				{ provide: RuntimeConfigService, useValue: { resolveUrl, serverBaseUrl } }
			]
		});
		service = TestBed.inject(WebSocketService);
	});

	afterEach(() => {
		service.disconnect();
		jasmine.clock().uninstall();
		window.WebSocket = originalWebSocket;
	});

	describe('URL', () => {
		it('uses ws:// on the page origin under the Meet base path', () => {
			service.connect(CREDENTIAL);

			const expected = new URL('/meet/internal-api/v1/ws?waitingTicket=ticket+1', window.location.href);
			expected.protocol = 'ws:';
			expect(FakeWebSocket.latest.url).toBe(expected.toString());
		});

		it('uses wss:// on the Meet origin of a web component', () => {
			serverBaseUrl.set('https://meet.example.com/meet');

			service.connect(CREDENTIAL);

			expect(FakeWebSocket.latest.url).toBe(
				'wss://meet.example.com/meet/internal-api/v1/ws?waitingTicket=ticket+1'
			);
		});
	});

	describe('messages', () => {
		it('hands each type its payloads, never the heartbeat', () => {
			const states: unknown[] = [];
			service.messages$('waitingParticipant.state').subscribe((data) => states.push(data));
			service.connect(CREDENTIAL);
			const socket = FakeWebSocket.latest;
			socket.serverOpens();

			socket.serverSends({ type: 'heartbeat' });
			socket.serverSends({ type: 'other.thing', data: 1 });
			socket.serverSends({ type: 'waitingParticipant.state', data: { status: 'waiting' } });

			expect(states).toEqual([{ status: 'waiting' }]);
			expect(service.isConnected()).toBeTrue();
		});
	});

	describe('reconnection', () => {
		it('waits 1, 2, 4 and up to 30 s between attempts, with the same credential', () => {
			service.connect(CREDENTIAL);
			const delays: number[] = [];

			for (let attempt = 0; attempt < 7; attempt++) {
				const socket = FakeWebSocket.latest;
				socket.serverCloses(1006);
				let waited = 0;

				while (FakeWebSocket.latest === socket) {
					jasmine.clock().tick(100);
					waited += 100;
				}

				delays.push(waited);
			}

			expect(delays).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
			expect(new Set(FakeWebSocket.instances.map(({ url }) => url)).size).toBe(1);
		});

		it('spreads the delays by up to 30 % either way', () => {
			(Math.random as jasmine.Spy).and.returnValue(0);
			service.connect(CREDENTIAL);
			FakeWebSocket.latest.serverCloses(1006);

			jasmine.clock().tick(699);
			expect(FakeWebSocket.instances.length).toBe(1);
			jasmine.clock().tick(1);
			expect(FakeWebSocket.instances.length).toBe(2);
		});

		it('starts again from 1 s once a connection delivers a message', () => {
			service.connect(CREDENTIAL);
			FakeWebSocket.latest.serverCloses(1006);
			jasmine.clock().tick(1_000);
			FakeWebSocket.latest.serverCloses(1006);
			jasmine.clock().tick(2_000);
			FakeWebSocket.latest.serverOpens();
			FakeWebSocket.latest.serverSends({ type: 'heartbeat' });

			FakeWebSocket.latest.serverCloses(1006);
			jasmine.clock().tick(1_000);

			expect(FakeWebSocket.instances.length).toBe(4);
		});

		it('keeps backing off while each connection opens and is closed before any message', () => {
			service.connect(CREDENTIAL);
			const delays: number[] = [];

			for (let attempt = 0; attempt < 4; attempt++) {
				const socket = FakeWebSocket.latest;
				socket.serverOpens();
				socket.serverCloses(MeetWebSocketCloseCode.TRY_AGAIN_LATER);
				let waited = 0;

				while (FakeWebSocket.latest === socket) {
					jasmine.clock().tick(100);
					waited += 100;
				}

				delays.push(waited);
			}

			expect(delays).toEqual([1_000, 2_000, 4_000, 8_000]);
		});

		it('reconnects after a refusal to try again later', () => {
			service.connect(CREDENTIAL);
			FakeWebSocket.latest.serverCloses(MeetWebSocketCloseCode.TRY_AGAIN_LATER);

			jasmine.clock().tick(1_000);

			expect(FakeWebSocket.instances.length).toBe(2);
		});

		it('reconnects after 50 s without any message', () => {
			service.connect(CREDENTIAL);
			const socket = FakeWebSocket.latest;
			socket.serverOpens();

			jasmine.clock().tick(20_000);
			socket.serverSends({ type: 'heartbeat' });
			jasmine.clock().tick(49_999);
			expect(FakeWebSocket.instances.length).toBe(1);

			jasmine.clock().tick(1);
			expect(socket.close).toHaveBeenCalled();
			expect(FakeWebSocket.instances.length).toBe(2);
		});

		it('reconnects at once when the network comes back after more than 25 s of silence', () => {
			service.connect(CREDENTIAL);
			FakeWebSocket.latest.serverOpens();

			jasmine.clock().tick(25_000);
			window.dispatchEvent(new Event('online'));
			expect(FakeWebSocket.instances.length).toBe(1);

			jasmine.clock().tick(1);
			window.dispatchEvent(new Event('online'));
			expect(FakeWebSocket.instances.length).toBe(2);
		});

		it('reconnects at once when the page becomes visible after more than 25 s of silence', () => {
			service.connect(CREDENTIAL);
			FakeWebSocket.latest.serverOpens();

			jasmine.clock().tick(30_000);
			document.dispatchEvent(new Event('visibilitychange'));

			expect(FakeWebSocket.instances.length).toBe(2);
		});
	});

	describe('stopping', () => {
		it('stops when the credential is not known', () => {
			service.connect(CREDENTIAL);
			FakeWebSocket.latest.serverCloses(MeetWebSocketCloseCode.FORBIDDEN);

			jasmine.clock().tick(60_000);

			expect(FakeWebSocket.instances.length).toBe(1);
			expect(service.stopReason()).toBe('forbidden');
		});

		it('stops when a newer connection took its place', () => {
			service.connect(CREDENTIAL);
			FakeWebSocket.latest.serverCloses(MeetWebSocketCloseCode.REPLACED);

			jasmine.clock().tick(60_000);

			expect(FakeWebSocket.instances.length).toBe(1);
			expect(service.stopReason()).toBe('replaced');
		});

		it('gives up that long after the last message received', () => {
			service.connect(CREDENTIAL, { giveUpAfterMs: 60_000 });
			FakeWebSocket.latest.serverOpens();
			jasmine.clock().tick(10_000);
			FakeWebSocket.latest.serverSends({ type: 'heartbeat' });
			FakeWebSocket.latest.serverCloses(1006);

			jasmine.clock().tick(59_999);
			expect(service.stopReason()).toBeUndefined();

			jasmine.clock().tick(1);
			expect(service.stopReason()).toBe('gave_up');
			const attempts = FakeWebSocket.instances.length;
			jasmine.clock().tick(60_000);
			expect(FakeWebSocket.instances.length).toBe(attempts);
		});

		it('closes for good on disconnect', () => {
			service.connect(CREDENTIAL);
			const socket = FakeWebSocket.latest;
			socket.serverOpens();

			service.disconnect();
			jasmine.clock().tick(120_000);
			window.dispatchEvent(new Event('online'));

			expect(socket.close).toHaveBeenCalled();
			expect(FakeWebSocket.instances.length).toBe(1);
			expect(service.isConnected()).toBeFalse();
			expect(service.stopReason()).toBeUndefined();
		});
	});

	describe('sending', () => {
		it('sends a message to the server as its type and data', () => {
			service.connect(CREDENTIAL);
			const socket = FakeWebSocket.latest;
			socket.serverOpens();

			expect(service.send('chat.save', { messageId: 'm1', text: 'hello' })).toBeTrue();

			expect(socket.send).toHaveBeenCalledOnceWith(
				JSON.stringify({ type: 'chat.save', data: { messageId: 'm1', text: 'hello' } })
			);
		});

		it('drops a message while the connection is not open', () => {
			expect(service.send('chat.save')).toBeFalse();

			service.connect(CREDENTIAL);
			expect(service.send('chat.save')).toBeFalse();

			FakeWebSocket.latest.serverOpens();
			FakeWebSocket.latest.serverCloses(1006);
			expect(service.send('chat.save')).toBeFalse();

			expect(FakeWebSocket.instances.every((socket) => socket.send.calls.count() === 0)).toBeTrue();
		});
	});

	describe('a connection that opens with a message of the server', () => {
		const OPTIONS = { openedBy: 'chat.ready' };

		it('is not open when the browser opens the socket, but when the message arrives, which the features still hear', () => {
			const ready: unknown[] = [];
			service.messages$('chat.ready').subscribe((data) => ready.push(data));
			service.connect(CREDENTIAL, OPTIONS);
			const socket = FakeWebSocket.latest;

			socket.serverOpens();
			expect(service.isConnected()).toBeFalse();
			expect(service.send('chat.save')).toBeFalse();

			socket.serverSends({ type: 'chat.ready' });
			expect(service.isConnected()).toBeTrue();
			expect(ready.length).toBe(1);
			expect(service.send('chat.save')).toBeTrue();
		});

		it('keeps the delay growing while the server closes it before the message, and counts the failed attempts', () => {
			service.connect(CREDENTIAL, OPTIONS);
			const delays: number[] = [];

			for (let attempt = 0; attempt < 4; attempt++) {
				const socket = FakeWebSocket.latest;
				socket.serverOpens();
				socket.serverCloses(MeetWebSocketCloseCode.TRY_AGAIN_LATER);
				let waited = 0;

				while (FakeWebSocket.latest === socket) {
					jasmine.clock().tick(100);
					waited += 100;
				}

				delays.push(waited);
			}

			expect(delays).toEqual([1_000, 2_000, 4_000, 8_000]);
			expect(service.failedAttempts()).toBe(4);
		});

		it('is awaiting the message from the moment the browser opens the socket until it arrives, is closed or is opened again', () => {
			service.connect(CREDENTIAL, OPTIONS);
			expect(service.isAwaitingAnswer()).toBeFalse();

			FakeWebSocket.latest.serverOpens();
			expect(service.isAwaitingAnswer()).toBeTrue();

			FakeWebSocket.latest.serverSends({ type: 'chat.ready' });
			expect(service.isAwaitingAnswer()).toBeFalse();

			service.reopen();
			jasmine.clock().tick(1_000);
			FakeWebSocket.latest.serverOpens();
			FakeWebSocket.latest.serverCloses(1006);
			expect(service.isAwaitingAnswer()).toBeFalse();

			jasmine.clock().tick(2_000);
			FakeWebSocket.latest.serverOpens();
			service.reopen();
			expect(service.isAwaitingAnswer()).toBeFalse();
		});

		it('has no failed attempt once the message arrives, but keeps the delay growing until the caller reports an answer', () => {
			service.connect(CREDENTIAL, OPTIONS);
			FakeWebSocket.latest.serverCloses(1006);
			jasmine.clock().tick(1_000);
			FakeWebSocket.latest.serverOpens();
			FakeWebSocket.latest.serverSends({ type: 'chat.ready' });
			expect(service.failedAttempts()).toBe(0);

			FakeWebSocket.latest.serverCloses(1006);
			jasmine.clock().tick(1_999);
			expect(FakeWebSocket.instances.length).toBe(2);
			jasmine.clock().tick(1);
			expect(FakeWebSocket.instances.length).toBe(3);

			FakeWebSocket.latest.serverOpens();
			FakeWebSocket.latest.serverSends({ type: 'chat.ready' });
			service.answered();
			FakeWebSocket.latest.serverCloses(1006);
			jasmine.clock().tick(1_000);

			expect(FakeWebSocket.instances.length).toBe(4);
		});

		describe('opened again by the caller', () => {
			const waitForNewSocket = () => {
				const socket = FakeWebSocket.latest;
				let waited = 0;

				while (FakeWebSocket.latest === socket) {
					jasmine.clock().tick(100);
					waited += 100;
				}

				return waited;
			};

			it('closes the socket and opens another with the same credential, after a wait that grows with each attempt until the caller reports an answer', () => {
				service.connect(CREDENTIAL, OPTIONS);
				const delays: number[] = [];

				for (let attempt = 0; attempt < 3; attempt++) {
					const socket = FakeWebSocket.latest;
					socket.serverOpens();
					service.reopen();
					expect(socket.close).toHaveBeenCalled();
					delays.push(waitForNewSocket());
				}

				FakeWebSocket.latest.serverOpens();
				FakeWebSocket.latest.serverSends({ type: 'chat.ready' });
				service.reopen();
				delays.push(waitForNewSocket());

				FakeWebSocket.latest.serverOpens();
				service.answered();
				service.reopen();
				delays.push(waitForNewSocket());

				expect(delays).toEqual([1_000, 2_000, 4_000, 8_000, 1_000]);
				expect(new Set(FakeWebSocket.instances.map(({ url }) => url)).size).toBe(1);
			});

			it('is not a failed attempt, so the console warning of a connection that cannot open never comes from it', () => {
				service.connect(CREDENTIAL, OPTIONS);

				for (let attempt = 0; attempt < 5; attempt++) {
					FakeWebSocket.latest.serverOpens();
					service.reopen();
					waitForNewSocket();
				}

				expect(service.failedAttempts()).toBe(0);
			});

			it('does nothing without a connection', () => {
				service.reopen();
				service.connect(CREDENTIAL, OPTIONS);
				service.disconnect();
				service.reopen();
				jasmine.clock().tick(60_000);

				expect(FakeWebSocket.instances.length).toBe(1);
			});
		});

		it('is a failed attempt when it is forbidden too, and stops', () => {
			service.connect(CREDENTIAL, OPTIONS);
			FakeWebSocket.latest.serverOpens();
			FakeWebSocket.latest.serverCloses(MeetWebSocketCloseCode.FORBIDDEN);

			jasmine.clock().tick(60_000);

			expect(FakeWebSocket.instances.length).toBe(1);
			expect(service.stopReason()).toBe('forbidden');
			expect(service.isConnected()).toBeFalse();
		});
	});

	describe('the connection of the chat saving', () => {
		it('is a session of its own: it neither opens, closes nor stops the other one', () => {
			const chatSaving = TestBed.inject(ChatSaveWebSocketService);
			service.connect(CREDENTIAL);
			const waiting = FakeWebSocket.latest;
			waiting.serverOpens();

			chatSaving.connect({ name: 'roomMemberToken', value: 'token' }, { openedBy: 'chat.ready' });
			const saving = FakeWebSocket.latest;
			saving.serverOpens();
			saving.serverCloses(MeetWebSocketCloseCode.FORBIDDEN);

			expect(chatSaving.stopReason()).toBe('forbidden');
			expect(service.stopReason()).toBeUndefined();
			expect(service.isConnected()).toBeTrue();
			expect(waiting.close).not.toHaveBeenCalled();

			service.disconnect();
			chatSaving.disconnect();
		});
	});
});
