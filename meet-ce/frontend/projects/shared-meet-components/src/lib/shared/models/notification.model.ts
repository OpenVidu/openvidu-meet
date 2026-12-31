import type { MeetChatMessageMention } from '@openvidu-meet/typings';
import type { TranslateParams } from '../services/i18n/translate.service';
import type { MeetMaterialSymbol } from '../icons/material-symbols';

/** A {@link DialogOptions} with the wording filled in and the answers left to the caller. */
export type DialogPreset = Omit<DialogOptions, 'confirmCallback' | 'cancelCallback'>;

export interface DialogOptions {
	icon?: MeetMaterialSymbol;
	/** Draws the icon unfilled. */
	iconOutlined?: boolean;
	title?: string;
	message: string;
	confirmText?: string;
	cancelText?: string;
	/** The answer cannot be undone: the confirm button is drawn as a danger and Cancel takes the initial focus. */
	destructive?: boolean;
	confirmCallback?: () => void;
	cancelCallback?: () => void;
	// Action buttons visibility
	showActions?: boolean;
	showConfirmButton?: boolean;
	showCancelButton?: boolean;
	// Warning box options
	showWarningBox?: boolean;
	warningIcon?: MeetMaterialSymbol;
	warningTitle?: string;
	warningMessage?: string;
	// Force options
	showForceCheckbox?: boolean;
	forceCheckboxLabel?: string;
	forceMessage?: string;
	forceConfirmCallback?: () => void;
}

/**
 * Copy for a notification: text already in the participant's language, or a translation key
 * resolved as the notification is shown, so one raised from a service, where there is no translate
 * pipe, still follows a language change while it is up.
 */
export type NotificationText = string | { key: string; params?: TranslateParams };

/** How loud the glyph reads. `neutral` is for something that is not happening yet. */
export type NotificationTone = 'alert' | 'warning' | 'neutral';

/**
 * Which stack the notification joins:
 * - `corner`: the floating one in the top-right corner, which {@link NotificationService} puts up on
 *   its own, so any screen can raise a notification without hosting anything. A screen that keeps
 *   something along its top edge places a corner outlet of its own instead, and the floating one
 *   stays empty while it is on screen.
 * - `pinned`: the one an `ov-notifications` outlet places in the layout, for a screen with somewhere
 *   of its own for them. A screen that hosts no outlet shows nothing.
 * - `bottom-corner`: the one an outlet places in the bottom-right corner of the layout, above whatever
 *   the screen keeps along its bottom edge. A screen that hosts no outlet shows nothing.
 */
export type NotificationPlacement = 'corner' | 'pinned' | 'bottom-corner';

/** Who a notification is about, shown as an avatar. */
export interface NotificationAvatar {
	name: string;
	/** CSS colour of the avatar. */
	color: string;
}

/** Something the reader can do about a notification, offered as a button. */
export interface NotificationAction {
	label: NotificationText;
	run: () => void;
}

/** A field to answer a notification where it stands. */
export interface NotificationReply {
	placeholder: NotificationText;
	/** Longest answer, in characters. */
	maxLength: number;
	/** Gives the answer, which takes the notification away. */
	send: (text: string) => void;
	/** Reports what the field holds as the reader types, and an empty text when the notification goes away, however it does. */
	typing?: (text: string) => void;
}

/**
 * A message shown without stopping what the reader is doing, as opposed to the overlays
 * {@link DialogOptions} describes: it waits its turn in a stack and says only what to read.
 */
export interface NotificationOptions {
	/** Names what is being announced, for a caller that replaces its own notification, and for tests. */
	kind: string;
	/** Material icon glyph. */
	icon: MeetMaterialSymbol;
	/** The people the notification is about, stacked in place of the glyph. */
	avatars?: NotificationAvatar[];
	/** Omit for a one-liner, where the message says it all. */
	title?: NotificationText;
	/** A tag under the title that says whom the notification is for or where it comes from. */
	label?: NotificationText;
	message: NotificationText;
	/** Whose `@name` the message highlights. */
	mentions?: readonly MeetChatMessageMention[];
	/** Cuts the message with an ellipsis after two lines, for text of any length that is only previewed. */
	preview?: boolean;
	/** Something the reader can do about it, offered as a button. Running it takes the notification away. */
	action?: NotificationAction;
	/** A second answer, the lesser one, offered before {@link action}. */
	secondaryAction?: NotificationAction;
	/** A field to answer it without opening anything else, under the message. */
	reply?: NotificationReply;
	/** Defaults to `neutral`. */
	tone?: NotificationTone;
	/** Defaults to `corner`. */
	placement?: NotificationPlacement;
	/** Milliseconds on screen. Omit for a notification that stays until it is dismissed. */
	durationMs?: number;
}

/** A {@link NotificationOptions} that is on screen, identified so it can be taken away again. */
export interface ShownNotification extends NotificationOptions {
	id: number;
}
