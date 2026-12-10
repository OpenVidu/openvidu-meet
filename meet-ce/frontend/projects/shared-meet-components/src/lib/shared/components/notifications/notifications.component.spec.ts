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
