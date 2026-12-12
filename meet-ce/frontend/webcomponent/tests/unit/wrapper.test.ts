import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type {
	MeetBroadcastStartOptions,
	MeetBroadcastStopOptions,
	MeetWaitingParticipantDecisionOptions,
	MeetParticipantMuteOptions
} from '@openvidu-meet/typings';
import { MeetParticipantModerationAction } from '@openvidu-meet/typings';
import { createOpenViduMeetElementClass } from '../../src/app/custom-element/wrapper';

// Minimal stand-in for the Angular Elements base class produced by `createCustomElement()`.
// The wrapper only relies on two things from its superclass:
//   1. the `super.connectedCallback()` lifecycle hook, and
//   2. the `ngElementStrategy.componentRef.instance` path used to reach the Angular
//      component when the imperative methods are called.
// Both are stubbed here so the wrapper can be exercised in jsdom without Angular.
class FakeNgElementBase extends HTMLElement {
	// Assigned per test to the component instance the imperative methods should delegate to.
	ngElementStrategy: { componentRef: { instance: unknown } } | undefined;
	// Angular Elements creates and renders the component in its own connectedCallback.
	baseConnections = 0;

	connectedCallback(): void {
		this.baseConnections++;
	}

	disconnectedCallback(): void {}
}

const TAG = 'openvidu-meet-wrapper-test';
customElements.define(TAG, createOpenViduMeetElementClass(FakeNgElementBase as unknown as CustomElementConstructor));

// The component only implements the canonical names; the deprecated element methods are expected
// to route through their canonical twin, so a missing `endMeeting` here is deliberate.
interface ComponentInstance {
	meetingEnd: jest.Mock;
	meetingLeave: jest.Mock;
	participantKick: jest.Mock;
	participantMute: jest.Mock;
	participantMuteAll: jest.Mock;
	participantUpdateRole: jest.Mock;
	mediaToggleAudio: jest.Mock;
	mediaToggleVideo: jest.Mock;
	mediaToggleScreenShare: jest.Mock;
	recordingStart: jest.Mock;
	recordingStop: jest.Mock;
	participantRaiseHand: jest.Mock;
	participantLowerHand: jest.Mock;
	participantLowerAllHands: jest.Mock;
	participantSendReaction: jest.Mock;
	chatSendMessage: jest.Mock;
	chatReactToMessage: jest.Mock;
	chatEditMessage: jest.Mock;
	chatDeleteMessage: jest.Mock;
	broadcastStart: jest.Mock;
	broadcastStop: jest.Mock;
	broadcastStopAll: jest.Mock;
	waitingParticipantAdmit: jest.Mock;
	waitingParticipantAdmitAll: jest.Mock;
	waitingParticipantReject: jest.Mock;
	waitingParticipantRejectAll: jest.Mock;
}

interface TestableElement extends FakeNgElementBase {
	on(eventName: string, callback: (detail: unknown) => void): TestableElement;
	once(eventName: string, callback: (detail: unknown) => void): TestableElement;
	off(eventName: string, callback?: (detail: unknown) => void): TestableElement;
	_listeners: { size: number };
	meetingEnd(): void;
	meetingLeave(): void;
	participantKick(participantIdentity: string): void;
	participantMute(participantIdentity: string, media: MeetParticipantMuteOptions): void;
	participantMuteAll(media: MeetParticipantMuteOptions): void;
	participantUpdateRole(participantIdentity: string, action: MeetParticipantModerationAction): void;
	mediaToggleAudio(active?: boolean): void;
	mediaToggleVideo(active?: boolean): void;
	mediaToggleScreenShare(active?: boolean): void;
	recordingStart(): void;
	recordingStop(): void;
	participantRaiseHand(): void;
	participantLowerHand(participantIdentity?: string): void;
	participantLowerAllHands(): void;
	participantSendReaction(reaction: string): void;
	chatSendMessage(message: { text: string; replyTo?: { messageId: string }; mentions?: unknown[] }): void;
	chatReactToMessage(options: { messageId: string; reaction: string; remove?: boolean }): void;
	chatEditMessage(options: { messageId: string; text: string; mentions?: unknown[] }): void;
	chatDeleteMessage(options: { messageId: string }): void;
	broadcastStart(options?: MeetBroadcastStartOptions): void;
	broadcastStop(options: MeetBroadcastStopOptions): void;
	broadcastStopAll(): void;
	waitingParticipantAdmit(options: MeetWaitingParticipantDecisionOptions): void;
	waitingParticipantAdmitAll(): void;
	waitingParticipantReject(options: MeetWaitingParticipantDecisionOptions): void;
	waitingParticipantRejectAll(): void;
	endMeeting(): void;
	leaveRoom(): void;
	kickParticipant(participantIdentity: string): void;
}

const createElement = (): TestableElement => document.createElement(TAG) as TestableElement;

const componentInstance = (): ComponentInstance => ({
	meetingEnd: jest.fn(),
	meetingLeave: jest.fn(),
	participantKick: jest.fn(),
	participantMute: jest.fn(),
	participantMuteAll: jest.fn(),
	participantUpdateRole: jest.fn(),
	mediaToggleAudio: jest.fn(),
	mediaToggleVideo: jest.fn(),
	mediaToggleScreenShare: jest.fn(),
	recordingStart: jest.fn(),
	recordingStop: jest.fn(),
	participantRaiseHand: jest.fn(),
	participantLowerHand: jest.fn(),
	participantLowerAllHands: jest.fn(),
	participantSendReaction: jest.fn(),
	chatSendMessage: jest.fn(),
	chatReactToMessage: jest.fn(),
	chatEditMessage: jest.fn(),
	chatDeleteMessage: jest.fn(),
	broadcastStart: jest.fn(),
	broadcastStop: jest.fn(),
	broadcastStopAll: jest.fn(),
	waitingParticipantAdmit: jest.fn(),
	waitingParticipantAdmitAll: jest.fn(),
	waitingParticipantReject: jest.fn(),
	waitingParticipantRejectAll: jest.fn()
});

const withComponent = (): [TestableElement, ComponentInstance] => {
	const el = createElement();
	const instance = componentInstance();
	el.ngElementStrategy = { componentRef: { instance } };

	return [el, instance];
};

describe('openvidu-meet custom element', () => {
	afterEach(() => {
		document.body.innerHTML = '';
		jest.restoreAllMocks();
	});

	describe('event subscription', () => {
		let el: TestableElement;

		beforeEach(() => {
			el = createElement();
			document.body.appendChild(el);
		});

		describe('on()', () => {
			it('invokes the callback with the event detail', () => {
				const callback = jest.fn();
				el.on('joined', callback);

				el.dispatchEvent(new CustomEvent('joined', { detail: { roomId: 'r1' } }));

				expect(callback).toHaveBeenCalledWith({ roomId: 'r1' });
			});

			it('returns the element so calls can be chained', () => {
				expect(el.on('joined', () => {})).toBe(el);
			});

			it('runs a callback registered twice once per event', () => {
				const callback = jest.fn();
				el.on('joined', callback);
				el.on('joined', callback);

				el.dispatchEvent(new CustomEvent('joined', { detail: {} }));

				expect(callback).toHaveBeenCalledTimes(1);
			});

			it('keeps a callback registered with on() permanent when once() registers it again', () => {
				const callback = jest.fn();
				el.on('joined', callback);
				el.once('joined', callback);

				el.dispatchEvent(new CustomEvent('joined', { detail: {} }));
				el.dispatchEvent(new CustomEvent('joined', { detail: {} }));

				expect(callback).toHaveBeenCalledTimes(2);
			});
		});

		describe('once()', () => {
			it('invokes the callback only for the first matching event', () => {
				const callback = jest.fn();
				el.once('left', callback);

				el.dispatchEvent(new CustomEvent('left', { detail: 1 }));
				el.dispatchEvent(new CustomEvent('left', { detail: 2 }));

				expect(callback).toHaveBeenCalledTimes(1);
				expect(callback).toHaveBeenCalledWith(1);
			});
		});

		describe('off()', () => {
			it('removes only the given callback, and keeps removing them one at a time', () => {
				const callback = jest.fn();
				const other = jest.fn();
				el.on('joined', callback);
				el.on('joined', other);

				el.off('joined', callback);
				el.dispatchEvent(new CustomEvent('joined', { detail: {} }));

				expect(callback).not.toHaveBeenCalled();
				expect(other).toHaveBeenCalledTimes(1);

				el.off('joined', other);
				el.dispatchEvent(new CustomEvent('joined', { detail: {} }));

				expect(other).toHaveBeenCalledTimes(1);
			});

			// A host that subscribes per meeting would otherwise keep every callback of every past
			// meeting alive for as long as the element is on the page.
			it('keeps no bookkeeping for the callbacks it removed', () => {
				const callback = jest.fn();
				el.on('joined', callback);
				el.on('left', callback);

				el.off('joined', callback);
				el.off('left');

				expect(el._listeners.size).toBe(0);
			});

			it('removes every callback for the event when none is provided', () => {
				const first = jest.fn();
				const second = jest.fn();
				el.on('joined', first);
				el.on('joined', second);
				el.off('joined');

				el.dispatchEvent(new CustomEvent('joined', { detail: {} }));

				expect(first).not.toHaveBeenCalled();
				expect(second).not.toHaveBeenCalled();
			});

			it('removes with one call a callback registered twice', () => {
				const callback = jest.fn();
				el.on('joined', callback);
				el.on('joined', callback);
				el.off('joined', callback);

				el.dispatchEvent(new CustomEvent('joined', { detail: {} }));

				expect(callback).not.toHaveBeenCalled();
			});

			it('removes a callback registered with once() before its event', () => {
				const callback = jest.fn();
				el.once('left', callback);
				el.off('left', callback);

				el.dispatchEvent(new CustomEvent('left', { detail: {} }));

				expect(callback).not.toHaveBeenCalled();
			});

			it('does nothing when the event has no registered callbacks', () => {
				expect(() => el.off('joined')).not.toThrow();
				expect(el.off('joined', jest.fn())).toBe(el);
			});
		});
	});

	describe('lifecycle', () => {
		it('lets the Angular Elements base connect, so the component is created and rendered', () => {
			const el = createElement();

			document.body.appendChild(el);

			expect(el.baseConnections).toBe(1);
		});

		it('keeps the registered callbacks when the element is moved to another container', () => {
			const el = createElement();
			const on = jest.fn();
			const once = jest.fn();
			el.on('joined', on);
			el.once('joined', once);
			const first = document.body.appendChild(document.createElement('div'));
			const second = document.body.appendChild(document.createElement('div'));

			first.appendChild(el);
			second.appendChild(el);
			el.dispatchEvent(new CustomEvent('joined', { detail: {} }));
			el.dispatchEvent(new CustomEvent('joined', { detail: {} }));

			expect(on).toHaveBeenCalledTimes(2);
			expect(once).toHaveBeenCalledTimes(1);
		});
	});

	describe('imperative commands', () => {
		const mute: MeetParticipantMuteOptions = { audioActive: false };

		// Every command the element publishes, with the arguments the component must receive
		// untouched: the element is a transport, it decides nothing.
		const start: MeetBroadcastStartOptions = { destinationIds: ['dest-a'] };
		const stop: MeetBroadcastStopOptions = { broadcastId: 'bc1' };
		const decision: MeetWaitingParticipantDecisionOptions = { participantIdentity: 'zoe' };
		const commands: [keyof ComponentInstance, (el: TestableElement) => void, unknown[]][] = [
			['meetingEnd', (el) => el.meetingEnd(), []],
			['meetingLeave', (el) => el.meetingLeave(), []],
			['participantKick', (el) => el.participantKick('participant-1'), ['participant-1']],
			['participantMute', (el) => el.participantMute('participant-1', mute), ['participant-1', mute]],
			['participantMuteAll', (el) => el.participantMuteAll(mute), [mute]],
			[
				'participantUpdateRole',
				(el) => el.participantUpdateRole('participant-1', MeetParticipantModerationAction.UPGRADE),
				['participant-1', MeetParticipantModerationAction.UPGRADE]
			],
			['mediaToggleAudio', (el) => el.mediaToggleAudio(false), [false]],
			['mediaToggleVideo', (el) => el.mediaToggleVideo(true), [true]],
			['mediaToggleScreenShare', (el) => el.mediaToggleScreenShare(false), [false]],
			['recordingStart', (el) => el.recordingStart(), []],
			['recordingStop', (el) => el.recordingStop(), []],
			['participantRaiseHand', (el) => el.participantRaiseHand(), []],
			['participantLowerHand', (el) => el.participantLowerHand('participant-1'), ['participant-1']],
			['participantLowerAllHands', (el) => el.participantLowerAllHands(), []],
			['participantSendReaction', (el) => el.participantSendReaction('thumbs_up'), ['thumbs_up']],
			['chatSendMessage', (el) => el.chatSendMessage({ text: 'hello' }), [{ text: 'hello' }]],
			[
				'chatSendMessage',
				(el) => el.chatSendMessage({ text: 'yes', replyTo: { messageId: 'm1' } }),
				[{ text: 'yes', replyTo: { messageId: 'm1' } }]
			],
			[
				'chatSendMessage',
				(el) => el.chatSendMessage({ text: '@meeting hi', mentions: [{ type: 'meeting' }] }),
				[{ text: '@meeting hi', mentions: [{ type: 'meeting' }] }]
			],
			[
				'chatReactToMessage',
				(el) => el.chatReactToMessage({ messageId: 'm1', reaction: 'thumbs_up', remove: true }),
				[{ messageId: 'm1', reaction: 'thumbs_up', remove: true }]
			],
			[
				'chatEditMessage',
				(el) => el.chatEditMessage({ messageId: 'm1', text: 'see you at 6' }),
				[{ messageId: 'm1', text: 'see you at 6' }]
			],
			[
				'chatEditMessage',
				(el) => el.chatEditMessage({ messageId: 'm1', text: 'see you at 6', mentions: [] }),
				[{ messageId: 'm1', text: 'see you at 6', mentions: [] }]
			],
			['chatDeleteMessage', (el) => el.chatDeleteMessage({ messageId: 'm1' }), [{ messageId: 'm1' }]],
			['broadcastStart', (el) => el.broadcastStart(start), [start]],
			['broadcastStop', (el) => el.broadcastStop(stop), [stop]],
			['broadcastStopAll', (el) => el.broadcastStopAll(), []],
			['waitingParticipantAdmit', (el) => el.waitingParticipantAdmit(decision), [decision]],
			['waitingParticipantAdmitAll', (el) => el.waitingParticipantAdmitAll(), []],
			['waitingParticipantReject', (el) => el.waitingParticipantReject(decision), [decision]],
			['waitingParticipantRejectAll', (el) => el.waitingParticipantRejectAll(), []]
		];

		it.each(commands)('%s() reaches the Angular component instance as it was called', (name, call, args) => {
			const [el, instance] = withComponent();

			call(el);

			expect(instance[name]).toHaveBeenCalledWith(...args);
		});

		it.each(commands)(
			'%s() is rejected with a warning while the Angular component instance is missing',
			(name, call) => {
				const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
				const el = createElement();
				el.ngElementStrategy = undefined;

				expect(() => call(el)).not.toThrow();
				expect(warn).toHaveBeenCalledWith(expect.stringContaining(`${name} rejected`));
			}
		);
	});

	// A host written against 3.8.0 calls these names on the element and must reach the same
	// component method, so the deprecation window is behaviour-preserving rather than a promise.
	describe('deprecated command aliases', () => {
		it('endMeeting() reaches the component through meetingEnd()', () => {
			const [el, instance] = withComponent();

			el.endMeeting();

			expect(instance.meetingEnd).toHaveBeenCalledTimes(1);
		});

		it('leaveRoom() reaches the component through meetingLeave()', () => {
			const [el, instance] = withComponent();

			el.leaveRoom();

			expect(instance.meetingLeave).toHaveBeenCalledTimes(1);
		});

		it('kickParticipant() reaches the component through participantKick(), identity intact', () => {
			const [el, instance] = withComponent();

			el.kickParticipant('participant-1');

			expect(instance.participantKick).toHaveBeenCalledWith('participant-1');
		});

		it('are rejected with a warning under the canonical name when the Angular component instance is not yet available', () => {
			const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
			const el = createElement();
			el.ngElementStrategy = undefined;

			expect(() => {
				el.endMeeting();
				el.leaveRoom();
				el.kickParticipant('participant-1');
			}).not.toThrow();
			expect(warn.mock.calls.map(([message]) => message)).toEqual([
				expect.stringContaining('meetingEnd rejected'),
				expect.stringContaining('meetingLeave rejected'),
				expect.stringContaining('participantKick rejected')
			]);
		});
	});
});
