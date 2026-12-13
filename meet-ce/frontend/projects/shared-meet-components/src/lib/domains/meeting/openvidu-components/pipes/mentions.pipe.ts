import { Pipe, PipeTransform } from '@angular/core';
import type { MeetChatMessageMention } from '@openvidu-meet/typings';
import { highlightMentions } from '../models/chat.model';

/**
 * Highlights in a message, already as HTML with its links found, the `@name` of each mention it carries.
 *
 * @internal
 */
@Pipe({ name: 'mentions' })
export class MentionsPipe implements PipeTransform {
	transform(html: string, mentions: readonly MeetChatMessageMention[] | undefined): string {
		return highlightMentions(html, mentions);
	}
}
