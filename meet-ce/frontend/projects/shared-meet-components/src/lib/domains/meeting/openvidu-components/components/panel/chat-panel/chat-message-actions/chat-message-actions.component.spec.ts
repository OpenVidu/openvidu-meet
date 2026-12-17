import { Clipboard } from '@angular/cdk/clipboard';
import { provideZonelessChangeDetection, signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MeetChatFile, MeetReaction } from '@openvidu-meet/typings';
import { TranslateService } from '../../../../../../../shared/services/i18n/translate.service';
import { ChatMessage } from '../../../../models/chat.model';
import { ChatService } from '../../../../services/chat/chat.service';
import { ChatMessageActionsComponent } from './chat-message-actions.component';

const message = (overrides: Partial<ChatMessage> = {}): ChatMessage => ({
	isLocal: false,
	participantName: 'Alice',
	message: 'see you at 5',
	sentAt: 0,
	messageId: 'm1',
	identity: 'alice',
	...overrides
});

const FILE: MeetChatFile = { fileId: 'f1', name: 'slides.pdf', mimeType: 'application/pdf', sizeBytes: 2048 };

describe('ChatMessageActionsComponent', () => {
	let fixture: ComponentFixture<ChatMessageActionsComponent>;
	let canReact: boolean;
	let canEdit: boolean;
	let canDelete: boolean;
	let deletedTextKey: string | undefined;
	let editedText: string | undefined;
	let mine: Set<MeetReaction>;
	let translationsLoaded: WritableSignal<number>;
	let translated: boolean;
	let toggleReaction: jasmine.Spy;
	let copy: jasmine.Spy;

	const element = (selector: string): HTMLElement => fixture.nativeElement.querySelector(selector);
	const host = () => fixture.nativeElement as HTMLElement;

	const render = async () => {
		fixture.detectChanges();
		await fixture.whenStable();
	};

	const pointer = (type: string, target: EventTarget, pointerType = 'touch') =>
		target.dispatchEvent(new PointerEvent(type, { pointerType, bubbles: true }));

	/** Shows the message with the pointer over it, unless told otherwise. */
	async function create(shown: ChatMessage = message(), { pointedAt = true } = {}) {
		fixture = TestBed.createComponent(ChatMessageActionsComponent);
		fixture.componentRef.setInput('message', shown);
		document.body.appendChild(host());

		if (pointedAt) pointer('pointerenter', host(), 'mouse');

		await render();
	}

	beforeEach(() => {
		canReact = true;
		canEdit = false;
		canDelete = false;
		deletedTextKey = undefined;
		editedText = undefined;
		mine = new Set();
		translationsLoaded = signal(0);
		translated = false;
		toggleReaction = jasmine.createSpy('toggleReaction').and.resolveTo();
		copy = jasmine.createSpy('copy').and.returnValue(true);
		jasmine.clock().install();

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{
					provide: TranslateService,
					useValue: {
						translate: (key: string) => (translated ? `${key} translated` : key),
						translationsLoaded: () => translationsLoaded(),
						locale: 'en'
					}
				},
				{
					provide: ChatService,
					useValue: {
						canReactTo: () => canReact,
						canReplyTo: () => canReact,
						canEdit: () => canEdit,
						canDelete: () => canDelete,
						isDeleted: () => deletedTextKey !== undefined,
						deletionTextKeyOf: () => deletedTextKey,
						textOf: ({ message: text }: ChatMessage) => editedText ?? text,
						summaryOf: ({ message: text, files }: ChatMessage) =>
							(editedText ?? text) || (files ? `${files[0].name} and ${files.length - 1} more` : ''),
						hasReacted: (_: ChatMessage, reaction: MeetReaction) => mine.has(reaction),
						toggleReaction
					}
				},
				{ provide: Clipboard, useValue: { copy } }
			]
		});
	});

	afterEach(() => {
		jasmine.clock().uninstall();
		host().remove();
	});

	describe('the bar', () => {
		it('offers the reactions and the menu to a participant who can react', async () => {
			await create();

			expect(element('.react-button')).not.toBeNull();
			expect(element('.more-button')).not.toBeNull();
		});

		it('offers Reply before the reactions, and asks to reply to the message when it is used', async () => {
			await create();
			const requested = jasmine.createSpy('replyRequested');
			fixture.componentInstance.replyRequested.subscribe(requested);

			const buttons = [...host().querySelectorAll('.actions .action')];

			const kinds = ['reply-button', 'react-button', 'more-button'];

			expect(buttons.map((button) => kinds.find((kind) => button.classList.contains(kind)))).toEqual(kinds);

			element('.reply-button').click();

			expect(requested).toHaveBeenCalledTimes(1);
		});

		it('offers no Reply to a participant who cannot reply to the message', async () => {
			canReact = false;
			await create();

			expect(element('.reply-button')).toBeNull();
		});

		it('offers only the menu to a participant who cannot react to the message', async () => {
			canReact = false;
			await create();

			expect(element('.react-button')).toBeNull();
			expect(element('.more-button')).not.toBeNull();
		});

		it('stays out of sight until the pointer is over the message, the keyboard is on it or it was long-pressed', async () => {
			await create();

			expect(getComputedStyle(element('.actions')).visibility).toBe('hidden');

			host().focus();
			await render();
			expect(getComputedStyle(element('.actions')).visibility).toBe('visible');

			element('.more-button').focus();
			await render();
			expect(getComputedStyle(element('.actions')).visibility).toBe('visible');

			element('.more-button').blur();
			await render();
			expect(getComputedStyle(element('.actions')).visibility).toBe('hidden');

			pointer('pointerdown', host());
			jasmine.clock().tick(500);
			await render();
			expect(getComputedStyle(element('.actions')).visibility).toBe('visible');
		});

		it('is not rendered until the pointer is over the message or the keyboard is on it, and goes when they leave', async () => {
			await create(message(), { pointedAt: false });

			expect(element('.actions')).toBeNull();

			pointer('pointerenter', host(), 'mouse');
			await render();
			expect(element('.actions')).not.toBeNull();

			pointer('pointerleave', host(), 'mouse');
			await render();
			expect(element('.actions')).toBeNull();

			host().focus();
			await render();
			expect(element('.more-button')).not.toBeNull();

			host().blur();
			await render();
			expect(element('.actions')).toBeNull();
		});

		it('stays out of sight when the message got the focus from a pointer rather than from the keyboard', async () => {
			await create();

			host().focus({ focusVisible: false } as FocusOptions);
			await render();

			expect(host().matches(':focus')).toBeTrue();
			expect(host().matches(':focus-visible')).toBeFalse();
			expect(getComputedStyle(element('.actions')).visibility).toBe('hidden');
		});

		it('stays shown while the focus moves from the message to a button of it', async () => {
			await create();
			host().focus();
			await render();

			host().dispatchEvent(new FocusEvent('focusout', { relatedTarget: element('.more-button'), bubbles: true }));
			await render();

			expect(host().classList).toContain('shown');
		});

		it('sits at the right of another participant message and at the left of an own one', async () => {
			await create();
			const others = getComputedStyle(element('.actions'));

			expect([others.left, others.right]).not.toEqual(['8px', 'auto']);

			fixture.componentRef.setInput('message', message({ isLocal: true }));
			await render();
			const own = getComputedStyle(element('.actions'));

			expect(own.left).toBe('8px');
		});
	});

	describe('the keyboard', () => {
		it('is a group named after the sender and the text, or the text alone for a system message', async () => {
			await create();

			expect(host().getAttribute('role')).toBe('group');
			expect(host().getAttribute('aria-label')).toBe('Alice: see you at 5');

			fixture.componentRef.setInput(
				'message',
				message({ system: true, participantName: '', message: 'Welcome' })
			);
			await render();

			expect(host().getAttribute('aria-label')).toBe('Welcome');
		});

		it('reaches the message with Tab only when it is the tab stop of the list', async () => {
			await create();
			expect(host().getAttribute('tabindex')).toBe('-1');

			fixture.componentRef.setInput('tabStop', true);
			await render();

			expect(host().getAttribute('tabindex')).toBe('0');
		});

		it('tells when the focus gets to the message or to a button of it', async () => {
			await create();
			const focused = jasmine.createSpy('focused');
			fixture.componentInstance.focused.subscribe(focused);

			host().focus();
			await render();
			element('.more-button').focus();

			expect(focused).toHaveBeenCalledTimes(2);
		});

		describe('in the list of the chat', () => {
			let list: HTMLElement;
			let messagesOfList: HTMLElement[];

			beforeEach(async () => {
				list = document.createElement('div');
				list.className = 'messages-container';
				document.body.appendChild(list);
				const first = TestBed.createComponent(ChatMessageActionsComponent);
				const last = TestBed.createComponent(ChatMessageActionsComponent);
				first.componentRef.setInput('message', message({ messageId: 'm0' }));
				last.componentRef.setInput('message', message({ messageId: 'm2' }));
				await create();
				host().remove();
				list.append(first.nativeElement, host(), last.nativeElement);
				first.detectChanges();
				last.detectChanges();
				messagesOfList = [first.nativeElement, host(), last.nativeElement];
			});

			afterEach(() => list.remove());

			const press = (key: string, target: HTMLElement = host()) =>
				target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

			it('moves the focus to the next message with ArrowDown and to the previous with ArrowUp', () => {
				host().focus();

				press('ArrowDown');
				expect(document.activeElement).toBe(messagesOfList[2]);

				messagesOfList[2].focus();
				press('ArrowUp', messagesOfList[2]);
				expect(document.activeElement).toBe(host());
			});

			it('keeps the browser from scrolling the list when the focus moves to another message', () => {
				host().focus();

				expect(press('ArrowDown')).toBeFalse();
				expect(press('ArrowUp')).toBeFalse();
			});

			it('keeps the focus, and the scroll of the list, at the first and last message', () => {
				messagesOfList[0].focus();
				const up = press('ArrowUp', messagesOfList[0]);
				expect(document.activeElement).toBe(messagesOfList[0]);
				expect(up).toBeTrue();

				messagesOfList[2].focus();
				press('ArrowDown', messagesOfList[2]);
				expect(document.activeElement).toBe(messagesOfList[2]);
			});

			it('leaves the arrows to a button of the bar', async () => {
				const event = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
				host().focus();
				await render();
				element('.more-button').focus();

				element('.more-button').dispatchEvent(event);

				expect(event.defaultPrevented).toBeFalse();
				expect(document.activeElement).toBe(element('.more-button'));
			});
		});
	});

	describe('the reactions', () => {
		const options = () => [...fixture.nativeElement.querySelectorAll('.picker-option')] as HTMLElement[];

		it('unfold the eight of the meeting from the react button', async () => {
			await create();
			expect(element('.picker')).toBeNull();

			element('.react-button').click();
			await render();

			expect(options().map((option) => option.dataset['reaction'])).toEqual(Object.values(MeetReaction));
			expect(element('.react-button').getAttribute('aria-expanded')).toBe('true');
		});

		describe('in the list of the chat', () => {
			const inList = (spaceAbove: number) => {
				const list = document.createElement('div');
				list.className = 'messages-container';
				list.style.height = '400px';
				list.style.overflow = 'auto';
				list.innerHTML = `<div style="height: ${spaceAbove}px"></div>`;
				document.body.appendChild(list);
				list.appendChild(host());

				return list;
			};

			it('open above the message when the list has room for them', async () => {
				await create();
				const list = inList(200);

				element('.react-button').click();
				await render();

				expect(element('.picker').classList).not.toContain('below');
				list.remove();
			});

			it('open above the message when the list has exactly the room they need', async () => {
				await create();
				const list = inList(70);

				element('.react-button').click();
				await render();

				expect(host().getBoundingClientRect().top - list.getBoundingClientRect().top).toBe(70);
				expect(element('.picker').classList).not.toContain('below');
				list.remove();
			});

			it('open under the message when the list has no room for them above it', async () => {
				await create();
				const list = inList(10);

				element('.react-button').click();
				await render();

				expect(element('.picker').classList).toContain('below');
				expect(element('.picker').getBoundingClientRect().top).toBeGreaterThanOrEqual(
					list.getBoundingClientRect().top
				);
				list.remove();
			});
		});

		it('highlight the ones the participant used', async () => {
			mine.add(MeetReaction.CLAPPING_HANDS);
			await create();
			element('.react-button').click();
			await render();

			expect(options().filter((option) => option.classList.contains('mine'))).toEqual([
				options().find((option) => option.dataset['reaction'] === MeetReaction.CLAPPING_HANDS)!
			]);
		});

		it('use the reaction on the message, and fold again', async () => {
			const shown = message();
			await create(shown);
			element('.react-button').click();
			await render();

			options()[1].click();
			await render();

			expect(toggleReaction).toHaveBeenCalledOnceWith(shown, MeetReaction.THUMBS_DOWN);
			expect(element('.picker')).toBeNull();
		});

		it('stay open when the participant presses inside the message', async () => {
			await create();
			element('.react-button').click();
			await render();

			pointer('pointerdown', element('.picker'), 'mouse');
			await render();

			expect(element('.picker')).not.toBeNull();
		});

		it('fold when the participant presses anywhere else, or Escape', async () => {
			await create();
			element('.react-button').click();
			await render();

			pointer('pointerdown', document.body, 'mouse');
			await render();
			expect(element('.picker')).toBeNull();

			element('.react-button').click();
			await render();
			host().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
			await render();

			expect(element('.picker')).toBeNull();
		});

		it('keep Escape from the panel they are in while they are open, and let it through when none is', async () => {
			await create();
			const escapes: Event[] = [];
			const record = (event: Event) => escapes.push(event);
			document.body.addEventListener('keydown', record);
			const pressEscape = () =>
				host().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

			element('.react-button').click();
			await render();
			pressEscape();
			await render();
			expect(escapes.length).toBe(0);

			pressEscape();
			expect(escapes.length).toBe(1);
			document.body.removeEventListener('keydown', record);
		});
	});

	describe('the menu', () => {
		const menuItems = () => [...document.querySelectorAll('[role="menuitem"]')] as HTMLElement[];

		const labels = () =>
			menuItems().map((item) => item.textContent!.replace(/content_copy|edit|delete|reply/, '').trim());

		it('offers Reply and Copy when the participant cannot edit the message', async () => {
			await create();

			element('.more-button').click();
			await render();

			expect(labels()).toEqual(['PANEL.CHAT.REPLY', 'PANEL.CHAT.COPY']);
		});

		it('closes with an Escape pressed on the message before it takes the focus, keeping it from the panel', async () => {
			await create();
			const escapes: Event[] = [];
			const record = (event: Event) => escapes.push(event);
			document.body.addEventListener('keydown', record);
			element('.more-button').click();
			await render();

			element('.more-button').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
			await render();
			jasmine.clock().tick(1_000);
			await render();

			expect(escapes.length).toBe(0);
			expect(menuItems().length).toBe(0);
			document.body.removeEventListener('keydown', record);
		});

		it('offers Reply, then Edit, then Copy on a message the participant can edit', async () => {
			canEdit = true;
			await create(message({ isLocal: true, identity: 'me' }));

			element('.more-button').click();
			await render();

			expect(labels()).toEqual(['PANEL.CHAT.REPLY', 'PANEL.CHAT.EDIT', 'PANEL.CHAT.COPY']);
		});

		it('offers Reply, Edit and Delete, and not Copy, on a message of its own with only files', async () => {
			canEdit = true;
			canDelete = true;
			await create(message({ isLocal: true, identity: 'me', message: '', files: [FILE] }));

			element('.more-button').click();
			await render();

			expect(labels()).toEqual(['PANEL.CHAT.REPLY', 'PANEL.CHAT.EDIT', 'PANEL.CHAT.DELETE']);
		});

		it('names a message with only files by its first file and how many more it has', async () => {
			await create(message({ message: '', files: [FILE, { ...FILE, fileId: 'f2' }, { ...FILE, fileId: 'f3' }] }));

			expect(host().getAttribute('aria-label')).toBe('Alice: slides.pdf and 2 more');
		});

		it('asks to edit the message and folds the bar when Edit is chosen', async () => {
			canEdit = true;
			await create(message({ isLocal: true, identity: 'me' }));
			const requested = jasmine.createSpy('editRequested');
			fixture.componentInstance.editRequested.subscribe(requested);
			element('.more-button').click();
			await render();

			menuItems()[1].click();

			expect(requested).toHaveBeenCalledTimes(1);
			expect(copy).not.toHaveBeenCalled();
		});

		it('copies the edited text, and names the message after it for the keyboard', async () => {
			editedText = 'see you at 6';
			await create();
			element('.more-button').click();
			await render();

			menuItems()[1].click();

			expect(copy).toHaveBeenCalledOnceWith('see you at 6');
			expect(host().getAttribute('aria-label')).toBe('Alice: see you at 6');
		});

		it('copies the text of the message', async () => {
			await create();
			element('.more-button').click();
			await render();

			menuItems()[1].click();

			expect(copy).toHaveBeenCalledOnceWith('see you at 5');
		});

		it('offers Delete last, on a message the participant can delete', async () => {
			canEdit = true;
			canDelete = true;
			await create(message({ isLocal: true, identity: 'me' }));

			element('.more-button').click();
			await render();

			expect(labels()).toEqual(['PANEL.CHAT.REPLY', 'PANEL.CHAT.EDIT', 'PANEL.CHAT.COPY', 'PANEL.CHAT.DELETE']);
		});

		it("offers Delete on another participant's message to a participant who can delete it", async () => {
			canDelete = true;
			await create();

			element('.more-button').click();
			await render();

			expect(labels()).toEqual(['PANEL.CHAT.REPLY', 'PANEL.CHAT.COPY', 'PANEL.CHAT.DELETE']);
		});

		it('asks to delete the message, without deleting it, when Delete is chosen', async () => {
			canDelete = true;
			await create();
			const requested = jasmine.createSpy('deleteRequested');
			fixture.componentInstance.deleteRequested.subscribe(requested);
			element('.more-button').click();
			await render();

			menuItems()[2].click();

			expect(requested).toHaveBeenCalledTimes(1);
			expect(copy).not.toHaveBeenCalled();
		});

		it('asks to reply to the message, and folds the bar, when Reply is chosen', async () => {
			await create();
			const requested = jasmine.createSpy('replyRequested');
			fixture.componentInstance.replyRequested.subscribe(requested);
			element('.more-button').click();
			await render();

			menuItems()[0].click();

			expect(requested).toHaveBeenCalledTimes(1);
			expect(copy).not.toHaveBeenCalled();
		});

		it('offers Delete on no system message', async () => {
			canReact = false;
			await create(message({ identity: undefined, system: true }));

			element('.more-button').click();
			await render();

			expect(labels()).toEqual(['PANEL.CHAT.COPY']);
		});

		it('offers Copy on a message of the system too', async () => {
			canReact = false;
			await create(message({ identity: undefined, system: true, message: 'The meeting ends soon' }));
			element('.more-button').click();
			await render();
			menuItems()[0].click();

			expect(copy).toHaveBeenCalledOnceWith('The meeting ends soon');
		});
	});

	describe('a deleted message', () => {
		beforeEach(() => {
			deletedTextKey = 'PANEL.CHAT.DELETED';
		});

		it('offers no bar, no reactions and no menu', async () => {
			await create();

			expect(element('.actions')).toBeNull();
			expect(element('.react-button')).toBeNull();
			expect(element('.more-button')).toBeNull();
		});

		it('offers no reactions picker even when it was open as the message was deleted', async () => {
			deletedTextKey = undefined;
			await create();
			element('.react-button').click();
			await render();
			expect(element('.picker')).not.toBeNull();

			deletedTextKey = 'PANEL.CHAT.DELETED';
			fixture.componentRef.setInput('message', message({ messageId: 'm1', message: '' }));
			await render();

			expect(element('.picker')).toBeNull();
		});

		it('names the message after the deletion text for the keyboard, not the text it had', async () => {
			await create();

			expect(host().getAttribute('aria-label')).toBe('Alice: PANEL.CHAT.DELETED');
		});

		it('names the message again once the translations load', async () => {
			await create();

			translated = true;
			translationsLoaded.set(1);
			await render();

			expect(host().getAttribute('aria-label')).toBe('Alice: PANEL.CHAT.DELETED translated');
		});

		it('stays a stop of the list for the arrow keys', async () => {
			await create();
			fixture.componentRef.setInput('tabStop', true);
			await render();

			expect(host().getAttribute('tabindex')).toBe('0');
		});
	});

	describe('a long press', () => {
		const longPress = async () => {
			pointer('pointerdown', host());
			jasmine.clock().tick(500);
			await render();
		};

		it('brings the message to the middle of the list on request', async () => {
			await create();
			const scrollIntoView = spyOn(host(), 'scrollIntoView');

			fixture.componentInstance.scrollIntoView();

			expect(scrollIntoView).toHaveBeenCalledOnceWith({ block: 'center' });
		});

		[
			['Reply', 'reply-action'],
			['Edit', 'edit-action'],
			['Copy', 'copy-action'],
			['Delete', 'delete-action']
		].forEach(([label, action]) => {
			it(`closes the bar when ${label} is chosen from the menu`, async () => {
				canEdit = true;
				canDelete = true;
				await create(message({ isLocal: true, identity: 'me' }));
				await longPress();
				element('.more-button').click();
				await render();

				(document.querySelector(`.${action}`) as HTMLElement).click();
				fixture.componentInstance.menuOpen.set(false);
				host().dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
				await render();

				expect(host().classList).not.toContain('shown');
			});
		});

		it('is not one when the finger touches again before the first press is over', async () => {
			await create();

			pointer('pointerdown', host());
			jasmine.clock().tick(200);
			pointer('pointerdown', host());
			pointer('pointerup', host());
			jasmine.clock().tick(500);
			await render();

			expect(host().classList).not.toContain('shown');
		});

		it('leaves the browser menu alone when the message was not pressed', async () => {
			await create();

			const menu = new Event('contextmenu', { cancelable: true, bubbles: true });
			host().dispatchEvent(menu);

			expect(menu.defaultPrevented).toBeFalse();
		});

		it('opens the bar after half a second with a finger', async () => {
			await create();

			pointer('pointerdown', host());
			jasmine.clock().tick(499);
			await render();
			expect(host().classList).not.toContain('shown');

			jasmine.clock().tick(1);
			await render();
			expect(host().classList).toContain('shown');
		});

		it('is not one when the finger lifts or the browser takes the touch to scroll', async () => {
			await create();

			pointer('pointerdown', host());
			jasmine.clock().tick(300);
			pointer('pointerup', host());
			pointer('pointerdown', host());
			jasmine.clock().tick(300);
			pointer('pointercancel', host());
			jasmine.clock().tick(1_000);
			await render();

			expect(host().classList).not.toContain('shown');
		});

		it('is not one with a mouse, or on a button', async () => {
			await create();

			pointer('pointerdown', host(), 'mouse');
			pointer('pointerdown', element('.more-button'));
			jasmine.clock().tick(1_000);
			await render();

			expect(host().classList).not.toContain('shown');
		});

		it('closes the bar when the participant touches anywhere else', async () => {
			await create();
			pointer('pointerdown', host());
			jasmine.clock().tick(500);
			await render();

			pointer('pointerdown', document.body);
			await render();

			expect(host().classList).not.toContain('shown');
		});

		it('listens to the presses of the document only while the bar is on view', async () => {
			const listen = spyOn(document, 'addEventListener').and.callThrough();
			const unlisten = spyOn(document, 'removeEventListener').and.callThrough();
			const listensToPresses = (spy: jasmine.Spy) =>
				spy.calls.allArgs().filter(([type]) => type === 'pointerdown').length;
			await create();
			expect(listensToPresses(listen)).toBe(0);

			pointer('pointerdown', host());
			jasmine.clock().tick(500);
			await render();
			expect(listensToPresses(listen)).toBe(1);

			pointer('pointerdown', document.body);
			await render();
			expect(listensToPresses(unlisten)).toBe(1);
		});

		it('keeps the browser menu from opening over the bar', async () => {
			await create();
			pointer('pointerdown', host());
			jasmine.clock().tick(500);

			const menu = new Event('contextmenu', { cancelable: true, bubbles: true });
			host().dispatchEvent(menu);

			expect(menu.defaultPrevented).toBeTrue();
		});
	});
});
