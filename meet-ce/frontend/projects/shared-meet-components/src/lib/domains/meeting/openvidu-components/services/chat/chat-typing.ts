import type { MeetChatChannel } from '@openvidu-meet/typings';
import { TYPING_PAUSE_MS, TYPING_RENEWAL_MS } from '../../models/chat.model';

/** Whether this participant is typing in each chat, and the renewals and the pause that keep it so or end it. */
export class ChatTyping {
	private readonly typing = new Map<
		MeetChatChannel,
		{ renewal: ReturnType<typeof setInterval>; pause?: ReturnType<typeof setTimeout> }
	>();

	/** @param tell Tells the readers of a chat that the participant is, or no longer is, typing in it. */
	constructor(private readonly tell: (channel: MeetChatChannel, typing: boolean) => void) {}

	/** The participant changed the text of the input of a chat: they type while it holds more than spaces. */
	typed(channel: MeetChatChannel, text: string): void {
		if (text.trim() === '') {
			this.end(channel);
			return;
		}

		let state = this.typing.get(channel);

		if (!state) {
			state = { renewal: setInterval(() => this.tell(channel, true), TYPING_RENEWAL_MS) };
			this.typing.set(channel, state);
			this.tell(channel, true);
		}

		clearTimeout(state.pause);
		state.pause = setTimeout(() => this.end(channel), TYPING_PAUSE_MS);
	}

	/** The participant stopped typing: tells the readers, if they were told they were. */
	end(channel: MeetChatChannel): void {
		if (this.cancel(channel)) this.tell(channel, false);
	}

	/** Stops without telling, for a message that is about to say it all, or a chat the participant can no longer write in. */
	cancel(channel: MeetChatChannel): boolean {
		const state = this.typing.get(channel);

		if (!state) return false;

		clearInterval(state.renewal);
		clearTimeout(state.pause);
		this.typing.delete(channel);

		return true;
	}

	cancelAll(): void {
		for (const channel of [...this.typing.keys()]) this.cancel(channel);
	}
}
