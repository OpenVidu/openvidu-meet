import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MeetUserRole } from '@openvidu-meet/typings';
import { NavigationService } from '../../../../shared/services/navigation.service';
import { NotificationService } from '../../../../shared/services/notification.service';
import { TranslateService } from '../../../../shared/services/i18n/translate.service';
import { UserService } from '../../services/user.service';
import { CreateUserComponent } from './create-user.component';

describe('CreateUserComponent', () => {
	let component: CreateUserComponent;
	let userService: jasmine.SpyObj<UserService>;

	beforeEach(() => {
		userService = jasmine.createSpyObj<UserService>('UserService', ['createUser']);
		userService.createUser.and.resolveTo();

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{ provide: UserService, useValue: userService },
				{ provide: NavigationService, useValue: { navigateTo: () => Promise.resolve() } },
				{ provide: NotificationService, useValue: { showMessage: () => undefined } },
				{
					provide: TranslateService,
					useValue: { translationsLoaded: () => true, translate: (key: string) => key }
				}
			]
		});

		component = TestBed.createComponent(CreateUserComponent).componentInstance;
		component.form.setValue({
			userId: 'ana_lopez',
			name: 'Ana',
			role: MeetUserRole.ROOM_MANAGER,
			password: 'secret'
		});
	});

	it('creates the user with the form values', async () => {
		await component.onSubmit();

		expect(userService.createUser).toHaveBeenCalledOnceWith({
			userId: 'ana_lopez',
			name: 'Ana',
			role: MeetUserRole.ROOM_MANAGER,
			password: 'secret'
		});
	});

	it('refuses the user ID meeting, naming it as reserved, and calls no server', async () => {
		component.form.controls.userId.setValue('meeting');

		await component.onSubmit();

		expect(component.form.controls.userId.hasError('reserved')).toBeTrue();
		expect(component.getFieldError('userId')).toBe('USERS.ERRORS.RESERVED');
		expect(userService.createUser).not.toHaveBeenCalled();
	});

	it('accepts a user ID that only holds meeting', () => {
		component.form.controls.userId.setValue('meeting_room');

		expect(component.form.controls.userId.valid).toBeTrue();
	});
});
