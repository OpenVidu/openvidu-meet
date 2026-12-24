import { Clipboard } from '@angular/cdk/clipboard';
import {
	Component,
	computed,
	DestroyRef,
	effect,
	ElementRef,
	inject,
	input,
	output,
	Renderer2,
	signal,
	viewChild
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { MeetReaction } from '@openvidu-meet/typings';
import { ChatMessage } from '../../../../models/chat.model';
import { REACTION_EMOJI, REACTION_NAME_KEYS } from '../../../../models/reaction.model';
import { TranslatePipe } from '../../../../pipes/translate.pipe';
import { ChatService } from '../../../../services/chat/chat.service';
import { TranslateService } from '../../../../../../../shared/services/i18n/translate.service';

/** How long a finger rests on a message before its actions open. */
const LONG_PRESS_MS = 500;
/** The height the reactions need above a message to be seen whole. */
const PICKER_HEIGHT_PX = 70;

/**
 * Wraps a message of the chat panel with its actions: a bar shown while the pointer is over the message or the
 * keyboard focus is on it, or after a long press on a touch screen. The bar holds Reply and the reactions, offered
 * only to who can react to the message, and a menu with Reply, Edit, for who can edit the message, Copy and Delete,
 * for who can delete it. A deleted message offers nothing.
 *
 * The messages of the list are one tab stop, the one with `tabStop`: the arrow keys move the focus between them,
 * and Tab goes on into the buttons and reactions of the focused one.
 */
@Component({
	selector: 'ov-chat-message-actions',
	imports: [MatIconModule, MatMenuModule, TranslatePipe],
	templateUrl: './chat-message-actions.component.html',
	styleUrl: './chat-message-actions.component.scss',
	host: {
		class: 'chat-message-actions',
		role: 'group',
		'[attr.tabindex]': 'tabStop() ? 0 : -1',
		'[attr.aria-label]': 'label()',
		'[class.own]': 'message().isLocal',
		'[class.shown]': 'shown()',
		'(pointerdown)': 'startLongPress($event)',
		'(pointerup)': 'cancelLongPress()',
		'(pointercancel)': 'cancelLongPress()',
		'(contextmenu)': 'keepNativeMenuAway($event)',
		'(keydown.escape)': 'dismissOnEscape($event)',
		'(keydown.arrowdown)': 'moveFocus($event, 1)',
		'(keydown.arrowup)': 'moveFocus($event, -1)',
		'(focusin)': 'followFocus($event)',
		'(focusout)': 'loseFocus($event)'
	}
})
export class ChatMessageActionsComponent {
	readonly message = input.required<ChatMessage>();
	/** Whether the message is the one of the list that Tab reaches. */
	readonly tabStop = input(false);
	/** Emits when the focus gets to the message or to something in it. */
	readonly focused = output();
	/** Emits when the participant chooses to reply to the message. */
	readonly replyRequested = output();
	/** Emits when the participant chooses to edit the message. */
	readonly editRequested = output();
	/** Emits when the participant chooses to delete the message. */
	readonly deleteRequested = output();

	readonly reactions = Object.values(MeetReaction);
	readonly reactionEmoji = REACTION_EMOJI;
	readonly reactionNameKeys = REACTION_NAME_KEYS;
	readonly pickerOpen = signal(false);
	readonly menuOpen = signal(false);
	/** Whether the reactions open under the message, because the list has no room for them above it. */
	readonly pickerBelow = signal(false);

	private readonly chatService = inject(ChatService);
	private readonly translate = inject(TranslateService);
	private readonly clipboard = inject(Clipboard);
	private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
	private readonly renderer = inject(Renderer2);
	private readonly menuTrigger = viewChild(MatMenuTrigger);
	private readonly pressed = signal(false);
	/** Whether the keyboard moved the focus to the message or to something in it. */
	private readonly keyboardFocus = signal(false);
	/**
	 * Whether the pointer is over the message, which renders the bar: the list renders no bar for the messages nobody
	 * points at. Kept by listeners of its own so that pointing at a message refreshes only that message.
	 */
	readonly hovered = signal(false);
	private pressTimer?: ReturnType<typeof setTimeout>;

	/** Only while the bar is on view does a press elsewhere matter. */
	private readonly dismissOnOutsidePress = effect((onCleanup) => {
		if (!this.shown()) return;

		onCleanup(this.renderer.listen('document', 'pointerdown', (event: Event) => this.dismissWhenOutside(event)));
	});

	readonly label = computed(() => {
		this.translate.translationsLoaded();

		const { system, participantName } = this.message();
		const deletedTextKey = this.chatService.deletionTextKeyOf(this.message());
		const text = deletedTextKey
			? this.translate.translate(deletedTextKey)
			: this.chatService.summaryOf(this.message());

		return system ? text : `${participantName}: ${text}`;
	});
	readonly deleted = computed(() => this.chatService.isDeleted(this.message()));
	readonly canDelete = computed(() => this.chatService.canDelete(this.message()));
	readonly canReact = computed(() => this.chatService.canReactTo(this.message()));
	readonly canReply = computed(() => this.chatService.canReplyTo(this.message()));
	readonly canEdit = computed(() => this.chatService.canEdit(this.message()));
	readonly canCopy = computed(() => this.chatService.textOf(this.message()) !== '');
	/** Whether the bar stays on view whatever the pointer does. */
	readonly shown = computed(() => this.pressed() || this.pickerOpen() || this.menuOpen() || this.keyboardFocus());

	constructor() {
		const host = this.host.nativeElement;
		const stopListening = [
			this.renderer.listen(host, 'pointerenter', () => this.hovered.set(true)),
			this.renderer.listen(host, 'pointerleave', () => this.hovered.set(false))
		];

		inject(DestroyRef).onDestroy(() => {
			stopListening.forEach((stop) => stop());
			this.cancelLongPress();
		});
	}

	hasReacted(reaction: MeetReaction): boolean {
		return this.chatService.hasReacted(this.message(), reaction);
	}

	togglePicker(): void {
		if (!this.pickerOpen()) this.pickerBelow.set(this.hasNoRoomAbove());

		this.pickerOpen.update((open) => !open);
	}

	react(reaction: MeetReaction): void {
		void this.chatService.toggleReaction(this.message(), reaction);
		this.dismiss();
	}

	reply(): void {
		this.replyRequested.emit();
		this.dismiss();
	}

	edit(): void {
		this.editRequested.emit();
		this.dismiss();
	}

	delete(): void {
		this.deleteRequested.emit();
		this.dismiss();
	}

	copy(): void {
		this.clipboard.copy(this.chatService.textOf(this.message()));
		this.dismiss();
	}

	startLongPress(event: PointerEvent): void {
		const onAButton = (event.target as HTMLElement).closest('button');

		if (event.pointerType !== 'touch' || onAButton) return;

		this.cancelLongPress();
		this.pressTimer = setTimeout(() => this.pressed.set(true), LONG_PRESS_MS);
	}

	cancelLongPress(): void {
		clearTimeout(this.pressTimer);
	}

	/** Brings the message to the middle of the list. */
	scrollIntoView(): void {
		this.host.nativeElement.scrollIntoView({ block: 'center' });
	}

	private hasNoRoomAbove(): boolean {
		const host = this.host.nativeElement;
		const list = host.closest('.messages-container');

		return !!list && host.getBoundingClientRect().top - list.getBoundingClientRect().top < PICKER_HEIGHT_PX;
	}

	followFocus(event: FocusEvent): void {
		this.keyboardFocus.set((event.target as HTMLElement).matches(':focus-visible'));
		this.focused.emit();
	}

	loseFocus({ relatedTarget }: FocusEvent): void {
		if (!this.host.nativeElement.contains(relatedTarget as Node | null)) this.keyboardFocus.set(false);
	}

	/** The arrow keys of the message itself move the focus to the next or previous message of the list. */
	moveFocus(event: Event, step: 1 | -1): void {
		const host = this.host.nativeElement;

		if (event.target !== host) return;

		const messages = [
			...(host.closest('.messages-container')?.querySelectorAll<HTMLElement>('.chat-message-actions') ?? [])
		];
		const neighbour = messages[messages.indexOf(host) + step];

		if (!neighbour) return;

		event.preventDefault();
		neighbour.focus();
	}

	/** The long press that opened the bar would otherwise open the browser's own menu too. */
	keepNativeMenuAway(event: Event): void {
		if (this.pressed()) event.preventDefault();
	}

	/** Escape closes what the message opened and leaves the panel it is in alone. */
	dismissOnEscape(event: Event): void {
		if (!this.pickerOpen() && !this.pressed() && !this.menuOpen()) return;

		event.stopPropagation();
		this.menuTrigger()?.closeMenu();
		this.dismiss();
	}

	dismiss(): void {
		this.pickerOpen.set(false);
		this.pressed.set(false);
	}

	dismissWhenOutside(event: Event): void {
		if (!this.host.nativeElement.contains(event.target as Node)) this.dismiss();
	}
}
