import { DatePipe } from '@angular/common';
import { Component, computed, inject, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MeetParticipantType, MeetReaction } from '@openvidu-meet/typings';
import { TranslateService } from '../../../../../../../shared/services/i18n/translate.service';
import { ChatMessage, isOnlyEmoji } from '../../../../models/chat.model';
import { REACTION_EMOJI, REACTION_NAME_KEYS } from '../../../../models/reaction.model';
import { LinkifyPipe } from '../../../../pipes/linkify.pipe';
import { MentionsPipe } from '../../../../pipes/mentions.pipe';
import { TranslatePipe } from '../../../../pipes/translate.pipe';
import { ChatService, ReplyQuote } from '../../../../services/chat/chat.service';
import { ParticipantService } from '../../../../services/participant/participant.service';
import { ParticipantAvatarComponent } from '../../../participant-avatar/participant-avatar.component';
import { ChatFileComponent } from '../chat-file/chat-file.component';

type QuoteView = ReplyQuote & { firstLine?: string };

const sameQuote = (a: QuoteView | undefined, b: QuoteView | undefined): boolean =>
	a === b ||
	(a !== undefined &&
		b !== undefined &&
		a.state === b.state &&
		a.firstLine === b.firstLine &&
		('original' in a ? a.original : undefined) === ('original' in b ? b.original : undefined) &&
		('name' in a ? a.name : undefined) === ('name' in b ? b.name : undefined));

const listFormats = new Map<string, Intl.ListFormat>();

/** The formatter that joins names in a language, made once per language. */
const listFormatOf = (locale: string): Intl.ListFormat => {
	let format = listFormats.get(locale);

	if (!format) {
		format = new Intl.ListFormat(locale, { type: 'conjunction' });
		listFormats.set(locale, format);
	}

	return format;
};

/**
 * A message of a participant as the chat shows it: its sender, text, quote, files and reactions.
 * @internal
 */
@Component({
	selector: 'ov-chat-message',
	imports: [
		DatePipe,
		LinkifyPipe,
		MatIconModule,
		MatTooltipModule,
		MentionsPipe,
		TranslatePipe,
		ChatFileComponent,
		ParticipantAvatarComponent
	],
	templateUrl: './chat-message.component.html',
	styleUrl: './chat-message.component.scss'
})
export class ChatMessageComponent {
	readonly message = input.required<ChatMessage>();
	readonly avatarColor = input.required<string>();
	/** Whether the focus may reach the buttons of the message: only the message the list's tab stop is on. */
	readonly tabbable = input(false);
	/** Whether the message is the one being edited. */
	readonly editing = input(false);
	/** Whether the participant cannot react to the messages of the chat. */
	readonly readOnly = input(false);
	/** Emits when the participant uses the quote of a reply to go to the original. */
	readonly quoteUsed = output();

	protected readonly anonymousType = MeetParticipantType.ANONYMOUS;

	private readonly chatService = inject(ChatService);
	private readonly participantService = inject(ParticipantService);
	private readonly translate = inject(TranslateService);

	protected readonly text = computed(() => this.chatService.textOf(this.message()));
	protected readonly mentions = computed(() => this.chatService.mentionsOf(this.message()));
	protected readonly files = computed(() => this.chatService.filesOf(this.message()));
	protected readonly mentionsMe = computed(() => this.chatService.mentionsMe(this.message()));
	protected readonly onlyEmoji = computed(() => isOnlyEmoji(this.text()));
	protected readonly editedAt = computed(() => this.chatService.editedAtOf(this.message()));
	protected readonly deletionTextKey = computed(() => this.chatService.deletionTextKeyOf(this.message()));
	protected readonly quote = computed<QuoteView | undefined>(
		() => {
			const quote = this.chatService.replyQuoteOf(this.message());

			return quote?.state === 'shown'
				? { ...quote, firstLine: this.chatService.summaryOf(quote.original).split('\n')[0] }
				: quote;
		},
		{ equal: sameQuote }
	);
	private readonly reactions = computed(() => this.chatService.reactionsOf(this.message()));
	protected readonly chips = computed(() => {
		this.translate.translationsLoaded();

		const me = this.participantService.getMyIdentity();

		return this.reactions().map(({ reaction, participants }) => {
			const others = participants
				.filter(({ participantIdentity }) => participantIdentity !== me)
				.map(({ participantName, participantIdentity }) => participantName ?? participantIdentity);
			const names =
				participants.length > others.length
					? [...others, this.translate.translate('PANEL.CHAT.REACTED_YOU')]
					: others;

			return {
				reaction,
				emoji: REACTION_EMOJI[reaction],
				count: participants.length,
				mine: participants.length > others.length,
				names: listFormatOf(this.translate.locale).format(names),
				label: this.translate.translate('PANEL.CHAT.REACTION_COUNT', {
					reaction: this.translate.translate(REACTION_NAME_KEYS[reaction]),
					count: participants.length
				})
			};
		});
	});

	protected toggleReaction(reaction: MeetReaction): void {
		void this.chatService.toggleReaction(this.message(), reaction);
	}
}
