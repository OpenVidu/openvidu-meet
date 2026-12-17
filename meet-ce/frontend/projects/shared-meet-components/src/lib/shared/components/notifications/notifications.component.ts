import { Component, computed, effect, inject, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { highlightMentionsInText } from '../../../domains/meeting/openvidu-components/models/chat.model';
import {
	NotificationAction,
	NotificationAvatar,
	NotificationPlacement,
	NotificationReply,
	NotificationText,
	NotificationTone,
	ShownNotification
} from '../../models/notification.model';
import { TranslatePipe } from '../../pipes/translate.pipe';
import { TranslateService } from '../../services/i18n/translate.service';
import { NotificationService } from '../../services/notification.service';
import type { MeetMaterialSymbol } from '../../icons/material-symbols';

/** A notification with its copy already resolved into the participant's language. */
interface NotificationView {
	id: number;
	kind: string;
	icon: MeetMaterialSymbol;
	avatars?: AvatarView[];
	tone: NotificationTone;
	title?: string;
	label?: string;
	messageHtml: string;
	preview: boolean;
	action?: ActionView;
	secondaryAction?: ActionView;
	reply?: ReplyView;
}

interface ReplyView {
	placeholder: string;
	maxLength: number;
	send: (text: string) => void;
	typing?: (text: string) => void;
}

interface AvatarView {
	letter: string;
	color: string;
}

interface ActionView {
	label: string;
	run: () => void;
}

/**
 * Renders the notifications stacked where this outlet is, newest last. Where that is belongs to
 * whoever places the outlet: the meeting hangs one under its status rail, and
 * {@link NotificationService} hangs the corner one itself.
 */
@Component({
	selector: 'ov-notifications',
	imports: [MatIconModule, TranslatePipe],
	templateUrl: './notifications.component.html',
	styleUrl: './notifications.component.scss'
})
export class NotificationsComponent {
	private readonly notificationService = inject(NotificationService);
	private readonly translateService = inject(TranslateService);

	/** Which of the stacks this outlet renders. */
	readonly placement = input<NotificationPlacement>('pinned');

	/** Set on the corner stack {@link NotificationService} floats over every screen. */
	readonly floating = input(false);

	protected readonly notifications = computed<NotificationView[]>(() => {
		if (this.floating() && this.notificationService.cornerStackHosted()) return [];

		return this.notificationService
			.notifications()
			.filter((notification) => (notification.placement ?? 'corner') === this.placement())
			.map((notification) => this.toView(notification));
	});

	constructor() {
		effect((onCleanup) => {
			if (this.placement() === 'corner' && !this.floating()) {
				onCleanup(this.notificationService.hostCornerStack());
			}
		});
	}

	/** Answering a notification takes it away, as acting on it does; a blank answer is not one. */
	protected sendReply(notification: NotificationView, reply: ReplyView, text: string): void {
		if (!text.trim()) return;

		reply.send(text);
		this.dismiss(notification.id);
	}

	protected dismiss(id: number): void {
		this.notificationService.dismissNotification(id);
	}

	/** Acting on a notification answers it, so it goes away with the action. */
	protected run(notification: NotificationView, action: ActionView): void {
		this.dismiss(notification.id);
		action.run();
	}

	private toView(notification: ShownNotification): NotificationView {
		return {
			id: notification.id,
			kind: notification.kind,
			icon: notification.icon,
			avatars: notification.avatars?.map((avatar) => this.toAvatarView(avatar)),
			tone: notification.tone ?? 'neutral',
			title: this.resolve(notification.title),
			label: this.resolve(notification.label),
			messageHtml: highlightMentionsInText(this.resolve(notification.message)!, notification.mentions),
			preview: notification.preview ?? false,
			action: this.toActionView(notification.action),
			secondaryAction: this.toActionView(notification.secondaryAction),
			reply: this.toReplyView(notification.reply)
		};
	}

	private toAvatarView({ name, color }: NotificationAvatar): AvatarView {
		return { letter: name.charAt(0).toLocaleUpperCase(), color };
	}

	private toActionView(action: NotificationAction | undefined): ActionView | undefined {
		return action && { label: this.resolve(action.label)!, run: action.run };
	}

	private toReplyView(reply: NotificationReply | undefined): ReplyView | undefined {
		return reply && { ...reply, placeholder: this.resolve(reply.placeholder)! };
	}

	private resolve(text: NotificationText | undefined): string | undefined {
		if (text === undefined || typeof text === 'string') return text;

		// Read the way the translate pipe does, so copy resolves again once a language finishes loading.
		this.translateService.translationsLoaded();
		return this.translateService.translate(text.key, text.params);
	}
}
