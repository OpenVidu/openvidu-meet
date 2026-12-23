import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MeetRoomOptions } from '@openvidu-meet/typings';
import { TranslateService } from '../../../../../../shared/services/i18n/translate.service';
import { AuthService } from '../../../../../auth/services/auth.service';
import { RoomWizardStateService } from '../../../../services/wizard-state.service';
import { RoomAccessComponent } from './room-access.component';

/**
 * The Room Access step is where whether a room is locked is decided: a switch for `access.lock.enabled`,
 * a message that only makes sense while it is on, and the two permissions that say who waits and who
 * admits, once per role.
 */
describe('RoomAccessComponent (locked room)', () => {
	let wizardService: RoomWizardStateService;
	let fixture: ComponentFixture<RoomAccessComponent>;

	const element = (): HTMLElement => fixture.nativeElement;

	const render = async (editMode = false, existingData?: MeetRoomOptions): Promise<void> => {
		wizardService.initializeWizard(editMode, existingData);
		fixture = TestBed.createComponent(RoomAccessComponent);
		await settle();
	};

	const settle = async (): Promise<void> => {
		await fixture.whenStable();
		fixture.detectChanges();
		await fixture.whenStable();
	};

	const lockedSwitch = (): HTMLButtonElement =>
		element().querySelector('#room-access-locked-room button[role="switch"]')!;

	const messageField = (): HTMLTextAreaElement | null => element().querySelector('#room-locked-message');

	const permissionSwitch = (role: 'moderator' | 'speaker', key: string): HTMLButtonElement | null =>
		element().querySelector(`#${role}-permission-${key} button[role="switch"]`);

	const type = async (value: string): Promise<void> => {
		const field = messageField()!;

		field.value = value;
		field.dispatchEvent(new Event('input'));
		await settle();
	};

	const savedLocked = () => wizardService.roomOptions().access?.lock;

	beforeEach(() => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RoomWizardStateService,
				{ provide: AuthService, useValue: { getUserId: async () => 'admin' } },
				{
					provide: TranslateService,
					useValue: { translationsLoaded: () => true, translate: (key: string) => key }
				}
			]
		});
		wizardService = TestBed.inject(RoomWizardStateService);
	});

	it('starts unlocked and no message field', async () => {
		await render();

		expect(lockedSwitch().getAttribute('aria-checked')).toBe('false');
		expect(messageField()).toBeNull();
		expect(savedLocked()).toEqual({ enabled: false });
	});

	it('names the section, the switch and the message field', async () => {
		await render();
		lockedSwitch().click();
		await settle();

		const text = element().querySelector('#locked-room-section')!.textContent!;

		for (const key of [
			'ROOMS.WIZARD.ACCESS.LOCKED_ROOM',
			'ROOMS.WIZARD.ACCESS.LOCKED_ROOM_SUBTITLE',
			'ROOMS.WIZARD.ACCESS.LOCKED_ROOM_ENABLED',
			'ROOMS.WIZARD.ACCESS.LOCKED_ROOM_ENABLED_DESC',
			'ROOMS.WIZARD.ACCESS.LOCKED_ROOM_MESSAGE',
			'ROOMS.WIZARD.ACCESS.LOCKED_ROOM_MESSAGE_HINT'
		]) {
			expect(text).withContext(key).toContain(key);
		}
	});

	it('locks the room and shows the message field only while it is on', async () => {
		await render();

		lockedSwitch().click();
		await settle();

		expect(savedLocked()?.enabled).toBeTrue();
		expect(messageField()).not.toBeNull();

		lockedSwitch().click();
		await settle();

		expect(savedLocked()?.enabled).toBeFalse();
		expect(messageField()).toBeNull();
	});

	it('writes the message into the room options without the whitespace around it', async () => {
		await render();
		lockedSwitch().click();
		await settle();

		await type('  The host will let you in  ');

		expect(savedLocked()).toEqual({ enabled: true, message: 'The host will let you in' });
	});

	it('writes a cleared message as null, which is what removes a stored one on update', async () => {
		await render(true, { access: { lock: { enabled: true, message: 'Welcome' } } });
		expect(messageField()!.value).toBe('Welcome');

		await type('');

		expect(savedLocked()).toEqual({ enabled: true, message: null });
	});

	it('prefills the switch and the message of the room being edited', async () => {
		await render(true, { access: { lock: { enabled: true, message: 'Welcome' } } });

		expect(lockedSwitch().getAttribute('aria-checked')).toBe('true');
		expect(messageField()!.value).toBe('Welcome');
	});

	it('flags a message longer than 500 characters and holds the wizard from finishing', async () => {
		await render();
		lockedSwitch().click();
		await settle();

		await type('a'.repeat(500));
		expect(element().querySelector('mat-error')).toBeNull();
		expect(wizardService.getNavigationConfig().disableFinish).toBeFalse();

		await type('a'.repeat(501));
		messageField()!.dispatchEvent(new Event('blur'));
		await settle();
		expect(element().querySelector('mat-error')!.textContent).toContain(
			'ROOMS.WIZARD.ACCESS.LOCKED_ROOM_MESSAGE_MAXLENGTH'
		);
		expect(wizardService.getNavigationConfig().disableFinish).toBeTrue();
	});

	it('offers each role the two locked room permissions, as the room proposes them', async () => {
		await render();

		const granted = (role: 'moderator' | 'speaker') =>
			['accessBypassLock', 'waitingParticipantAdmin'].map((key) =>
				permissionSwitch(role, key)?.getAttribute('aria-checked')
			);

		expect(granted('moderator')).toEqual(['true', 'true']);
		expect(granted('speaker')).toEqual(['false', 'false']);
		expect(element().querySelector('#moderator-permission-accessBypassLock')!.textContent).toContain(
			'ROOM_MEMBERS.PERMISSIONS.ITEMS.accessBypassLock.LABEL'
		);
	});

	it('sends the locked room permissions a role is switched to', async () => {
		await render();

		permissionSwitch('speaker', 'accessBypassLock')!.click();
		await settle();

		expect(wizardService.roomOptions().roles?.speaker?.permissions).toEqual(
			jasmine.objectContaining({ accessBypassLock: true, waitingParticipantAdmin: false })
		);
	});

	it('offers each role the chatAdmin toggle, on for the moderator and off for the speaker', async () => {
		await render();

		expect(permissionSwitch('moderator', 'chatAdmin')!.getAttribute('aria-checked')).toBe('true');
		expect(permissionSwitch('speaker', 'chatAdmin')!.getAttribute('aria-checked')).toBe('false');
		expect(element().querySelector('#moderator-permission-chatAdmin')!.textContent).toContain(
			'ROOM_MEMBERS.PERMISSIONS.ITEMS.chatAdmin.LABEL'
		);
	});

	it('disables the chatAdmin toggle of a role whose chatWrite is switched off, keeping its value', async () => {
		await render();

		permissionSwitch('moderator', 'chatWrite')!.click();
		await settle();

		expect(permissionSwitch('moderator', 'chatAdmin')!.disabled).toBeTrue();
		expect(permissionSwitch('moderator', 'chatAdmin')!.getAttribute('aria-checked')).toBe('true');
		expect(permissionSwitch('speaker', 'chatAdmin')!.disabled).toBeFalse();

		permissionSwitch('moderator', 'chatWrite')!.click();
		await settle();

		expect(permissionSwitch('moderator', 'chatAdmin')!.disabled).toBeFalse();
	});

	it('disables the chatAdmin toggle of a role whose chatRead is switched off', async () => {
		await render();

		permissionSwitch('moderator', 'chatRead')!.click();
		await settle();

		expect(permissionSwitch('moderator', 'chatAdmin')!.disabled).toBeTrue();
	});

	it('disables the chat toggles of both roles while chat is off in the Meeting step, keeping their values', async () => {
		wizardService.initializeWizard(false);
		wizardService.updateStepData({ config: { chat: { enabled: false } } });
		fixture = TestBed.createComponent(RoomAccessComponent);
		await settle();

		for (const role of ['moderator', 'speaker'] as const) {
			for (const key of ['chatRead', 'chatWrite', 'chatAdmin']) {
				expect(permissionSwitch(role, key)!.disabled).withContext(`${role} ${key}`).toBeTrue();
			}
		}

		expect(permissionSwitch('moderator', 'chatAdmin')!.getAttribute('aria-checked')).toBe('true');
	});

	it('keeps the locked room permissions usable whether the room is locked or not', async () => {
		await render();

		expect(permissionSwitch('speaker', 'waitingParticipantAdmin')!.disabled).toBeFalse();

		lockedSwitch().click();
		await settle();

		expect(permissionSwitch('speaker', 'waitingParticipantAdmin')!.disabled).toBeFalse();
	});
});

/** The Room Access step as four blocks: who joins, admission, what each role can do and the members. */
describe('RoomAccessComponent (blocks)', () => {
	let wizardService: RoomWizardStateService;
	let fixture: ComponentFixture<RoomAccessComponent>;

	const element = (): HTMLElement => fixture.nativeElement;

	const settle = async (): Promise<void> => {
		await fixture.whenStable();
		fixture.detectChanges();
		await fixture.whenStable();
	};

	const render = async (editMode = false): Promise<void> => {
		wizardService.initializeWizard(editMode);
		fixture = TestBed.createComponent(RoomAccessComponent);
		await settle();
	};

	const click = async (selector: string): Promise<void> => {
		element().querySelector<HTMLElement>(selector)!.click();
		await settle();
	};

	const badge = (role: 'moderator' | 'speaker'): string =>
		element().querySelector(`#${role}-role-card .role-badge`)!.textContent!.trim();

	const editor = (role: 'moderator' | 'speaker'): HTMLElement =>
		element().querySelector(`#${role}-permissions-panel`)!;

	beforeEach(() => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RoomWizardStateService,
				{ provide: AuthService, useValue: { getUserId: async () => 'admin' } },
				{
					provide: TranslateService,
					useValue: {
						translationsLoaded: () => true,
						translate: (key: string, params?: { count?: number }) =>
							params ? `${key} ${params.count}` : key
					}
				}
			]
		});
		wizardService = TestBed.inject(RoomWizardStateService);
	});

	it('shows the link each anonymous access produces only while it is on', async () => {
		await render();

		expect(element().textContent).toContain('ROOMS.WIZARD.ACCESS.LINK_MODERATOR');
		expect(element().textContent).toContain('ROOMS.WIZARD.ACCESS.LINK_SPEAKER');

		await click('#room-access-anonymous-speaker button[role="switch"]');

		expect(element().textContent).toContain('ROOMS.WIZARD.ACCESS.LINK_MODERATOR');
		expect(element().textContent).not.toContain('ROOMS.WIZARD.ACCESS.LINK_SPEAKER');
	});

	it('marks the role cards "Default" until a permission differs from the role defaults', async () => {
		await render();

		expect(badge('moderator')).toBe('ROOMS.WIZARD.ACCESS.ROLE_DEFAULT');
		expect(badge('speaker')).toBe('ROOMS.WIZARD.ACCESS.ROLE_DEFAULT');

		await click('#speaker-customize-btn');
		await click('#speaker-permission-recordingControl button[role="switch"]');

		expect(badge('speaker')).toBe('ROOMS.WIZARD.ACCESS.ROLE_CHANGES 1');
		expect(badge('moderator')).toBe('ROOMS.WIZARD.ACCESS.ROLE_DEFAULT');
	});

	it('lists three key permissions per role, allowed or not', async () => {
		await render();

		const allowed = (role: string) =>
			Array.from(element().querySelectorAll(`#${role}-role-card .role-highlights li`), (li) =>
				li.classList.contains('allowed')
			);

		expect(allowed('moderator')).toEqual([true, true, true]);
		expect(allowed('speaker')).toEqual([false, false, true]);
	});

	it('opens the permission editor of a role in place, one at a time, from its Customize button', async () => {
		await render();

		expect(editor('moderator').hidden).toBeTrue();
		expect(editor('speaker').hidden).toBeTrue();

		await click('#moderator-customize-btn');

		expect(editor('moderator').hidden).toBeFalse();
		expect(element().querySelector('#moderator-customize-btn')!.getAttribute('aria-expanded')).toBe('true');

		await click('#speaker-customize-btn');

		expect(editor('moderator').hidden).toBeTrue();
		expect(editor('speaker').hidden).toBeFalse();

		await click('#speaker-customize-btn');

		expect(editor('speaker').hidden).toBeTrue();
	});

	it('invites to add the first member while there are none, and offers no members block when editing', async () => {
		await render();

		expect(element().querySelector('#members-empty')).not.toBeNull();
		expect(element().querySelector('#add-member-btn')).not.toBeNull();

		fixture.destroy();
		await render(true);

		expect(element().querySelector('#members-section')).toBeNull();
	});
});

/**
 * A role's `fileShare` is disabled, keeping its value, while the room's chat or files are off or the role lacks
 * `chatRead` or `chatWrite`, whether encryption is on or not.
 */
describe('RoomAccessComponent (fileShare)', () => {
	let wizardService: RoomWizardStateService;
	let fixture: ComponentFixture<RoomAccessComponent>;

	const settle = async (): Promise<void> => {
		await fixture.whenStable();
		fixture.detectChanges();
		await fixture.whenStable();
	};

	const render = async (config: MeetRoomOptions['config'] = {}): Promise<void> => {
		wizardService.initializeWizard(false);
		wizardService.updateStepData({ config });
		fixture = TestBed.createComponent(RoomAccessComponent);
		await settle();
	};

	const permissionSwitch = (role: 'moderator' | 'speaker', key: string): HTMLButtonElement =>
		(fixture.nativeElement as HTMLElement).querySelector(`#${role}-permission-${key} button[role="switch"]`)!;

	const expectFileShare = (enabled: boolean) => {
		for (const role of ['moderator', 'speaker'] as const) {
			expect(permissionSwitch(role, 'fileShare').disabled).withContext(role).toBe(!enabled);
			expect(permissionSwitch(role, 'fileShare').getAttribute('aria-checked'))
				.withContext(`${role} keeps it`)
				.toBe('true');
		}
	};

	beforeEach(() => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RoomWizardStateService,
				{ provide: AuthService, useValue: { getUserId: async () => 'admin' } },
				{
					provide: TranslateService,
					useValue: { translationsLoaded: () => true, translate: (key: string) => key }
				}
			]
		});
		wizardService = TestBed.inject(RoomWizardStateService);
	});

	it('is on and available for both roles of a room with chat and files', async () => {
		await render();

		expectFileShare(true);
	});

	it('is disabled, and still on, while files are off', async () => {
		await render({ file: { enabled: false } });

		expectFileShare(false);
	});

	it('is disabled, and still on, while chat is off', async () => {
		await render({ chat: { enabled: false } });

		expectFileShare(false);
	});

	it('is available while encryption is on, which encrypts the files too', async () => {
		await render({ e2ee: { enabled: true } });

		expectFileShare(true);
	});

	it('is disabled, and still on, while encryption is on and files are off', async () => {
		await render({ e2ee: { enabled: true }, file: { enabled: false } });

		expectFileShare(false);
	});

	it('is disabled, and still on, while the role lacks chatRead or chatWrite', async () => {
		await render();

		permissionSwitch('speaker', 'chatWrite').click();
		await settle();

		expect(permissionSwitch('speaker', 'fileShare').disabled).toBeTrue();
		expect(permissionSwitch('speaker', 'fileShare').getAttribute('aria-checked')).toBe('true');
		expect(permissionSwitch('moderator', 'fileShare').disabled).toBeFalse();

		permissionSwitch('speaker', 'chatWrite').click();
		permissionSwitch('speaker', 'chatRead').click();
		await settle();

		expect(permissionSwitch('speaker', 'fileShare').disabled).toBeTrue();
	});
});
