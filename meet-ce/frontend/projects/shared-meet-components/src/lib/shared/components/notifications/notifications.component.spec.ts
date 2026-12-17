import { Overlay } from '@angular/cdk/overlay';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateService } from '../../services/i18n/translate.service';
import { NotificationService } from '../../services/notification.service';
import { NotificationsComponent } from './notifications.component';

describe('NotificationsComponent', () => {
	let fixture: ComponentFixture<NotificationsComponent>;
	let notificationService: NotificationService;

	beforeEach(async () => {
		await TestBed.configureTestingModule({
			imports: [NotificationsComponent],
			providers: [
				provideZonelessChangeDetection(),
				{
					provide: TranslateService,
					useValue: { translate: (key: string) => `t:${key}`, translationsLoaded: signal(0) }
				}
			]
		}).compileComponents();

		notificationService = TestBed.inject(NotificationService);
		fixture = TestBed.createComponent(NotificationsComponent);
	});

	async function render(): Promise<void> {
		fixture.detectChanges();
		await fixture.whenStable();
	}

	const buttons = (): HTMLButtonElement[] =>
		Array.from(fixture.nativeElement.querySelectorAll('.notification-action'));

	it('shows the avatars of whom it is about in place of the glyph, stacked from two', async () => {
		notificationService.showNotification({
			kind: 'waiting-participant-knock',
			icon: 'hourglass_top',
			avatars: [
				{ name: 'zoe', color: 'rgb(255, 221, 153)' },
				{ name: 'James', color: 'rgb(153, 214, 255)' }
			],
			message: 'Zoe and James',
			placement: 'pinned'
		});
		await render();

		const avatars: HTMLElement[] = Array.from(fixture.nativeElement.querySelectorAll('.notification-avatar'));
		expect(avatars.map((avatar) => avatar.textContent!.trim())).toEqual(['Z', 'J']);
		expect(avatars[0].style.backgroundColor).toBe('rgb(255, 221, 153)');
		expect(fixture.nativeElement.querySelector('.notification-avatars.stacked')).not.toBeNull();
		expect(fixture.nativeElement.querySelector('.notification-icon')).toBeNull();
	});

	it('offers a second answer before the first, each running its own action and taking the notification away', async () => {
		const deny = jasmine.createSpy('deny');
		const admit = jasmine.createSpy('admit');
		notificationService.showNotification({
			kind: 'waiting-participant-knock',
			icon: 'hourglass_top',
			message: 'Wants to join',
			placement: 'pinned',
			secondaryAction: { label: { key: 'DENY' }, run: deny },
			action: { label: 'Admit', run: admit }
		});
		await render();

		expect(buttons().map((button) => button.textContent!.trim())).toEqual(['t:DENY', 'Admit']);
		expect(buttons()[0].classList).toContain('secondary');

		buttons()[0].click();
		await render();

		expect(deny).toHaveBeenCalledTimes(1);
		expect(admit).not.toHaveBeenCalled();
		expect(notificationService.notifications()).toEqual([]);
	});

	it('never takes the focus away from what the participant is typing, and leaves its actions to the keyboard', async () => {
		const chatInput = document.createElement('input');
		document.body.appendChild(chatInput);
		chatInput.focus();

		notificationService.showNotification({
			kind: 'waiting-participant-knock',
			icon: 'hourglass_top',
			message: 'Wants to join',
			placement: 'pinned',
			secondaryAction: { label: 'Deny', run: () => {} },
			action: { label: 'Admit', run: () => {} }
		});
		await render();

		expect(document.activeElement).toBe(chatInput);
		expect(fixture.nativeElement.querySelector('.ov-notification').getAttribute('role')).toBe('alert');
		buttons().forEach((button) => {
			expect(button.tagName).toBe('BUTTON');
			expect(button.tabIndex).toBe(0);
		});

		chatInput.remove();
	});
	it('shows the label of a notice, translated, next to its message, and none when it has no label', async () => {
		notificationService.showNotification({
			kind: 'chat-message',
			icon: 'chat',
			title: 'Ana',
			label: { key: 'LABEL' },
			message: 'shall we admit them?',
			placement: 'pinned'
		});
		notificationService.showNotification({
			kind: 'chat-message',
			icon: 'chat',
			title: 'Bob',
			message: 'hello',
			placement: 'pinned'
		});
		await render();

		const labels: HTMLElement[] = Array.from(fixture.nativeElement.querySelectorAll('.notification-label'));

		expect(labels.map((label) => label.textContent!.trim())).toEqual(['shield t:LABEL']);
	});

	it('says a message with a second line as a title and a message, and a single line as a message only', () => {
		const show = spyOn(notificationService, 'showNotification');

		notificationService.showMessage({ key: 'FIRST' }, { key: 'SECOND' });
		notificationService.showMessage({ key: 'ALONE' });

		expect(show.calls.argsFor(0)[0]).toEqual(
			jasmine.objectContaining({ title: { key: 'FIRST' }, message: { key: 'SECOND' } })
		);
		expect(show.calls.argsFor(1)[0].title).toBeUndefined();
		expect(show.calls.argsFor(1)[0].message).toEqual({ key: 'ALONE' });
	});

	it('previews a long message cut with an ellipsis after two lines, and leaves the others whole', async () => {
		const long = 'A long notice that goes on and on. '.repeat(30);
		notificationService.showNotification({
			kind: 'chat-message',
			icon: 'chat',
			title: 'Notice',
			message: long,
			preview: true,
			placement: 'pinned'
		});
		notificationService.showNotification({ kind: 'message', icon: 'info', message: long, placement: 'pinned' });
		await render();

		const [previewed, whole]: HTMLElement[] = Array.from(
			fixture.nativeElement.querySelectorAll('.notification-message')
		);

		expect(getComputedStyle(previewed).webkitLineClamp).toBe('2');
		expect(previewed.clientHeight).toBeLessThan(previewed.scrollHeight);
		expect(previewed.clientHeight).toBeLessThanOrEqual(2 * 20);
		expect(whole.clientHeight).toBeGreaterThan(previewed.clientHeight);
	});

	it('highlights the @name of each mention in the message and shows any other markup as text', async () => {
		notificationService.showNotification({
			kind: 'chat-mention',
			icon: 'chat',
			message: '<b>@Sara Díaz</b> & @meeting, @Sara Díaz <img src=x onerror=alert(1)>',
			mentions: [
				{ type: 'participant', participantIdentity: 'sara', participantName: 'Sara Díaz' },
				{ type: 'meeting' }
			],
			placement: 'pinned'
		});
		await render();

		const message: HTMLElement = fixture.nativeElement.querySelector('.notification-message');

		expect(Array.from(message.querySelectorAll('.mention')).map(({ textContent }) => textContent)).toEqual([
			'@Sara Díaz',
			'@meeting',
			'@Sara Díaz'
		]);
		expect(message.querySelector('img, b')).toBeNull();
		expect(message.textContent).toBe('<b>@Sara Díaz</b> & @meeting, @Sara Díaz <img src=x onerror=alert(1)>');
	});

	describe('with a field to reply', () => {
		const send = jasmine.createSpy('send');
		const typing = jasmine.createSpy('typing');
		const input = () => fixture.nativeElement.querySelector('.notification-reply input') as HTMLInputElement;
		const sendButton = () => fixture.nativeElement.querySelector('.notification-reply-send') as HTMLButtonElement;

		const showMention = (reply = true) =>
			notificationService.showNotification({
				kind: 'chat-mention',
				icon: 'chat',
				title: 'Alice mentioned you',
				message: '@Me look',
				preview: true,
				placement: 'bottom-corner',
				action: { label: 'Open chat', run: () => {} },
				reply: reply ? { placeholder: 'Reply to Alice', maxLength: 500, send, typing } : undefined
			});

		beforeEach(() => {
			send.calls.reset();
			typing.calls.reset();
			fixture.componentRef.setInput('placement', 'bottom-corner');
		});

		it('shows the field with its placeholder and limit, and none for a notification without a reply', async () => {
			showMention(false);
			await render();
			expect(input()).toBeNull();

			showMention();
			await render();

			expect(input().placeholder).toBe('Reply to Alice');
			expect(input().maxLength).toBe(500);
			expect(sendButton().getAttribute('aria-label')).toBe('t:NOTIFICATION.REPLY_SEND');
		});

		it('sends the text with Enter and takes the notification away', async () => {
			showMention();
			await render();

			input().value = 'on it';
			input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
			await render();

			expect(send).toHaveBeenCalledOnceWith('on it');
			expect(notificationService.notifications()).toEqual([]);
		});

		it('sends the text with the button', async () => {
			showMention();
			await render();

			input().value = 'on it';
			sendButton().click();
			await render();

			expect(send).toHaveBeenCalledOnceWith('on it');
			expect(notificationService.notifications()).toEqual([]);
		});

		describe('reporting that the reader types', () => {
			it('tells what the field holds each time it changes', async () => {
				showMention();
				await render();

				for (const text of ['o', 'on', '']) {
					input().value = text;
					input().dispatchEvent(new Event('input'));
				}

				expect(typing.calls.allArgs()).toEqual([['o'], ['on'], ['']]);
			});

			it('tells the field is empty when the notification is closed with its button', async () => {
				showMention();
				await render();

				(fixture.nativeElement.querySelector('.notification-dismiss') as HTMLButtonElement).click();

				expect(typing).toHaveBeenCalledOnceWith('');
				expect(send).not.toHaveBeenCalled();
			});

			it('tells the field is empty when its action is used, which takes the notification away', async () => {
				showMention();
				await render();

				buttons()[0].click();

				expect(typing).toHaveBeenCalledOnceWith('');
			});

			it('tells the field is empty when whoever raised the notification, or its time on screen, takes it away', async () => {
				jasmine.clock().install();

				try {
					const timed = notificationService.showNotification({
						kind: 'chat-mention',
						icon: 'chat',
						message: 'look',
						placement: 'bottom-corner',
						durationMs: 1_000,
						reply: { placeholder: 'Reply', maxLength: 500, send, typing }
					});
					const raised = showMention();

					notificationService.dismissNotification(raised);

					expect(typing).toHaveBeenCalledTimes(1);

					jasmine.clock().tick(1_000);

					expect(typing).toHaveBeenCalledTimes(2);
					expect(notificationService.notifications().some(({ id }) => id === timed)).toBeFalse();
				} finally {
					jasmine.clock().uninstall();
				}
			});

			it('gives the text before telling the field is empty when it is sent', async () => {
				const calls: string[] = [];
				send.and.callFake(() => calls.push('send'));
				typing.and.callFake((text: string) => calls.push(`typing:${text}`));
				showMention();
				await render();

				input().value = 'on it';
				sendButton().click();

				expect(calls).toEqual(['send', 'typing:']);
				send.and.stub();
				typing.and.stub();
			});

			it('tells nothing for a notification without the report', async () => {
				showMention();
				notificationService.showNotification({
					kind: 'chat-mention',
					icon: 'chat',
					message: 'look',
					placement: 'bottom-corner',
					reply: { placeholder: 'Reply', maxLength: 500, send }
				});
				await render();

				const fields = fixture.nativeElement.querySelectorAll(
					'.notification-reply input'
				) as NodeListOf<HTMLInputElement>;
				fields[1].dispatchEvent(new Event('input'));

				expect(typing).not.toHaveBeenCalled();
			});
		});

		it('sends nothing for a blank text, and keeps the notification', async () => {
			showMention();
			await render();

			input().value = '   ';
			sendButton().click();
			await render();

			expect(send).not.toHaveBeenCalled();
			expect(notificationService.notifications().length).toBe(1);
		});
	});

	it('places a bottom-corner notification in the outlet that asks for that placement only, with no floating stack of its own', async () => {
		const create = spyOn(TestBed.inject(Overlay), 'create');
		fixture.componentRef.setInput('placement', 'bottom-corner');
		notificationService.showNotification({
			kind: 'chat-message',
			icon: 'chat',
			message: 'bottom',
			placement: 'bottom-corner'
		});
		notificationService.showNotification({ kind: 'message', icon: 'info', message: 'pinned', placement: 'pinned' });
		await render();

		expect(
			Array.from(fixture.nativeElement.querySelectorAll('.notification-message')).map(
				(message) => (message as HTMLElement).textContent
			)
		).toEqual(['bottom']);
		expect(create).not.toHaveBeenCalled();
	});
});
