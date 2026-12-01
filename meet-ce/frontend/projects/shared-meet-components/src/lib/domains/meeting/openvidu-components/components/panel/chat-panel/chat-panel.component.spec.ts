import { provideZonelessChangeDetection, signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateService } from '../../../../../../shared/services/i18n/translate.service';
import { ChatMessage } from '../../../models/chat.model';
import { ChatService } from '../../../services/chat/chat.service';
import { MeetingUiConfigService } from '../../../services/config/meeting-ui-config.service';
import { E2eeService } from '../../../services/e2ee/e2ee.service';
import { PanelService } from '../../../services/panel/panel.service';
import { ParticipantService } from '../../../services/participant/participant.service';
import { ChatPanelComponent } from './chat-panel.component';

const at = (hours: number, minutes: number) => new Date(2026, 10, 30, hours, minutes).getTime();
const message = (text: string, overrides: Partial<ChatMessage> = {}): ChatMessage => ({
	isLocal: false,
	participantName: 'Alice',
	message: text,
	sentAt: at(17, 40),
	...overrides
});
const numbered = (from: number, to: number) =>
	Array.from({ length: to - from + 1 }, (_, i) => message(`message-${from + i}`));

describe('ChatPanelComponent', () => {
	let fixture: ComponentFixture<ChatPanelComponent>;
	let messages: WritableSignal<ChatMessage[]>;
	let savesChat: WritableSignal<boolean>;
	let encrypted: boolean;
	let remoteParticipants: { identity: string; colorProfile: string }[];
	let loadEarlier: jasmine.Spy;
	let currentMeetingStart: number | undefined;

	const element = (selector: string): HTMLElement => fixture.nativeElement.querySelector(selector);
	const container = () => element('.messages-container');

	const render = async () => {
		fixture.detectChanges();
		await fixture.whenStable();
	};

	function create() {
		fixture = TestBed.createComponent(ChatPanelComponent);
		fixture.detectChanges();
	}

	beforeEach(() => {
		messages = signal([]);
		savesChat = signal(false);
		encrypted = false;
		remoteParticipants = [];
		loadEarlier = jasmine.createSpy('loadEarlier').and.resolveTo();
		currentMeetingStart = at(16, 30);

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{
					provide: TranslateService,
					useValue: { translate: (key: string) => key, translationsLoaded: signal(0), locale: 'en' }
				},
				{
					provide: ChatService,
					useValue: {
						chatMessages: messages,
						savesChat,
						loadEarlier,
						meetingStartDate: () => currentMeetingStart
					}
				},
				{ provide: PanelService, useValue: { isChatPanelOpened: () => true, togglePanel: () => {} } },
				{
					provide: E2eeService,
					useValue: {
						get isEnabled() {
							return encrypted;
						}
					}
				},
				{
					provide: ParticipantService,
					useValue: {
						hasRemoteEncryptionErrorsSignal: () => false,
						remoteParticipants: () => remoteParticipants
					}
				},
				{ provide: MeetingUiConfigService, useValue: { chatInputEnabledSignal: signal(true) } }
			]
		});
	});

	afterEach(() => jasmine.clock().uninstall());

	describe('senders and notices', () => {
		const headers = () =>
			[...fixture.nativeElement.querySelectorAll('.participant-name-container p')].map((p) =>
				(p as HTMLElement).textContent!.replace(/\s+/g, ' ').trim()
			);

		it('heads each message with the sender and the time it was sent, "You" for the own', async () => {
			messages.set([
				message('hi', { sentAt: at(17, 40) }),
				message('mine', { isLocal: true, participantName: 'Me', sentAt: at(17, 42) })
			]);
			create();
			await render();

			expect(headers()).toEqual(['Alice \u00b7 17:40', 'PANEL.CHAT.YOU \u00b7 17:42']);
		});

		it('labels the messages of an anonymous participant, and not the own', async () => {
			messages.set([
				message('hi', { anonymous: true }),
				message('mine', { isLocal: true, anonymous: true }),
				message('hello')
			]);
			create();
			await render();

			const labels = [...fixture.nativeElement.querySelectorAll('.message')].map((row: HTMLElement) =>
				row.querySelector('.anonymous-label')?.textContent?.trim()
			);

			expect(labels).toEqual(['PANEL.CHAT.ANONYMOUS', undefined, undefined]);
		});

		it('aligns the own messages to the right, without avatar, and the others to the left, with theirs', async () => {
			messages.set([message('hi'), message('mine', { isLocal: true })]);
			create();
			await render();

			const [others, own] = [...fixture.nativeElement.querySelectorAll('.message')] as HTMLElement[];

			expect(others.classList).toContain('left');
			expect(others.querySelector('ov-participant-avatar')).not.toBeNull();
			expect(own.classList).toContain('right');
			expect(own.querySelector('ov-participant-avatar')).toBeNull();
			expect(
				own.getBoundingClientRect().right - own.querySelector('.chat-message')!.getBoundingClientRect().right
			)
				.withContext('the bubble sits at the right edge')
				.toBeLessThan(1);
		});

		it('gives the avatar the color of the participant who sent the message, a neutral one when they left', async () => {
			remoteParticipants = [{ identity: 'alice', colorProfile: 'rgb(1, 2, 3)' }];
			messages.set([
				message('hi', { identity: 'alice' }),
				message('from history', { participantName: 'Diego', identity: 'diego' })
			]);
			create();
			await render();

			const colors = [...fixture.nativeElement.querySelectorAll('.panel-avatar')].map(
				(avatar) => (avatar as HTMLElement).style.backgroundColor
			);

			expect(colors).toEqual(['rgb(1, 2, 3)', 'rgb(213, 218, 224)']);
		});

		it('says that messages are not saved in an encrypted room', async () => {
			encrypted = true;
			create();
			await render();

			expect(element('.text-info').textContent).toContain('PANEL.CHAT.NOT_SAVED');
			expect(element('.text-info').textContent).not.toContain('PANEL.CHAT.SUBTITLE');
		});

		it('says that messages are removed at the end of a meeting that does not save them', async () => {
			create();
			await render();

			expect(element('.text-info').textContent).toContain('PANEL.CHAT.SUBTITLE');
		});

		it('says nothing about the end of the meeting when it saves the messages', async () => {
			savesChat.set(true);
			create();
			await render();

			expect(element('.text-info')).toBeNull();
		});
	});

	describe('meetings and former members', () => {
		const earlier = (id: string, start: number) => ({ meeting: { id, startDate: start } });
		const chips = () =>
			[...fixture.nativeElement.querySelectorAll('.meeting-chip')].map((chip) =>
				(chip as HTMLElement).textContent!.trim()
			);

		beforeEach(() => {
			jasmine.clock().install();
			jasmine.clock().mockDate(new Date(at(17, 40)));
		});

		it('puts the date of an earlier meeting and "Today" over the messages of each, once per meeting', async () => {
			messages.set([
				message('hello', earlier('RM_0', new Date(2026, 10, 11, 10, 0).getTime())),
				message('hello again', earlier('RM_0', new Date(2026, 10, 11, 10, 0).getTime())),
				message('hi'),
				message('hi again')
			]);
			create();
			await render();

			expect(chips()).toEqual(['Nov 11', 'PANEL.CHAT.TODAY']);
			expect(fixture.nativeElement.querySelector('.meeting-chip + .message .chat-message').textContent).toContain(
				'hello'
			);
		});

		it('adds the start time to the chips of two meetings that started the same day', async () => {
			messages.set([message('hello', earlier('RM_0', at(10, 0))), message('hi')]);
			create();
			await render();

			expect(chips()).toEqual(['PANEL.CHAT.TODAY \u00b7 10:00', 'PANEL.CHAT.TODAY \u00b7 16:30']);
		});

		it('reads "Yesterday", and adds the year to a date that is not of this year', async () => {
			messages.set([
				message('last year', earlier('RM_0', new Date(2025, 10, 11, 10, 0).getTime())),
				message('yesterday', earlier('RM_1', new Date(2026, 10, 29, 10, 0).getTime())),
				message('hi')
			]);
			create();
			await render();

			expect(chips()).toEqual(['Nov 11, 2025', 'PANEL.CHAT.YESTERDAY', 'PANEL.CHAT.TODAY']);
		});

		it('shows no chip when only the current meeting is shown', async () => {
			messages.set([message('hi'), message('hi again')]);
			create();
			await render();

			expect(chips()).toEqual([]);
		});

		it('labels the messages of a sender who is no longer a member, and not the others', async () => {
			messages.set([
				message('see you', { participantName: 'Diego', formerMember: true }),
				message('welcome', { anonymous: true })
			]);
			create();
			await render();

			const labels = [...fixture.nativeElement.querySelectorAll('.message')].map((row: HTMLElement) =>
				row.querySelector('.former-member-label')?.textContent?.trim()
			);

			expect(labels).toEqual(['PANEL.CHAT.FORMER_MEMBER', undefined]);
		});
	});

	describe('scrolling', () => {
		/**
		 * The panel's own layout gives the list no height in a test, so it is given one that overflows before
		 * the panel renders, and the browser's own scroll anchoring is off, as in browsers without it.
		 */
		let listStyle: HTMLStyleElement;

		const top = (text: string): number => {
			const bubble = [...fixture.nativeElement.querySelectorAll('.chat-message')].find((el: HTMLElement) =>
				el.textContent!.includes(text)
			) as HTMLElement;

			return bubble.getBoundingClientRect().top - container().getBoundingClientRect().top;
		};

		beforeEach(async () => {
			jasmine.clock().install();
			listStyle = document.createElement('style');
			listStyle.textContent =
				'.messages-container { height: 200px !important; flex: none !important; display: block !important; overflow-anchor: none !important; }';
			document.head.appendChild(listStyle);
			messages.set(numbered(11, 30));
			create();
			await render();
		});

		afterEach(() => listStyle.remove());

		it('starts at the newest message', () => {
			expect(container().scrollTop + container().clientHeight).toBeGreaterThanOrEqual(
				container().scrollHeight - 1
			);
		});

		it('keeps the message the participant was reading where it was when earlier ones are added above', async () => {
			container().scrollTop = 150;
			const before = top('message-20');

			messages.update((shown) => [...numbered(1, 10), ...shown]);
			await render();

			expect(top('message-20')).toBeCloseTo(before, 0);
		});

		it('scrolls to the bottom when a message is added after the last one', async () => {
			container().scrollTop = 0;

			messages.update((shown) => [...shown, message('message-31')]);
			await render();

			expect(container().scrollTop + container().clientHeight).toBeGreaterThanOrEqual(
				container().scrollHeight - 1
			);
		});

		it('stays where the participant scrolled right after the panel opened', () => {
			container().scrollTop = 0;

			jasmine.clock().tick(1000);

			expect(container().scrollTop).toBe(0);
		});

		it('asks for earlier messages when the participant scrolls to the top', () => {
			container().scrollTop = 0;
			container().dispatchEvent(new Event('scroll'));

			expect(loadEarlier).toHaveBeenCalledTimes(1);
		});

		it('does not ask for earlier messages while the participant is not at the top', () => {
			container().scrollTop = 150;
			container().dispatchEvent(new Event('scroll'));

			expect(loadEarlier).not.toHaveBeenCalled();
		});
	});
});
