import type { MeetChatMessageMention } from '@openvidu-meet/typings';
import {
	highlightMentions,
	isChatMention,
	isChatMentionList,
	isOnlyEmoji,
	mentionsFrom,
	normalizeMentions,
	sameMentions,
	textHoldsMention
} from './chat.model';

const luis: MeetChatMessageMention = { type: 'participant', participantIdentity: 'luis', participantName: 'Luis Gil' };
const meeting: MeetChatMessageMention = { type: 'meeting' };
const many = (count: number): MeetChatMessageMention[] =>
	Array.from({ length: count }, (_, i) => ({ ...luis, participantIdentity: `p${i}` }) as MeetChatMessageMention);

describe('mentions of a chat message', () => {
	describe('textHoldsMention', () => {
		it('finds the @name as a word of its own', () => {
			expect(textHoldsMention('hello @Luis Gil!', luis)).toBeTrue();
			expect(textHoldsMention('@meeting now', meeting)).toBeTrue();
			expect(textHoldsMention('(@meeting)', meeting)).toBeTrue();
		});

		it('does not find it as the start of a longer name or the end of an address', () => {
			expect(textHoldsMention('hello @Luis Gilbert', luis)).toBeFalse();
			expect(textHoldsMention('mail ana@Luis Gil', luis)).toBeFalse();
			expect(textHoldsMention('@meetings', meeting)).toBeFalse();
		});

		it('treats the characters of a name as text, not as an expression', () => {
			const dotted: MeetChatMessageMention = { ...luis, participantName: 'A.B (dev)' };

			expect(textHoldsMention('@A.B (dev) hi', dotted)).toBeTrue();
			expect(textHoldsMention('@AxB (dev) hi', dotted)).toBeFalse();
		});
	});

	describe('isChatMention and isChatMentionList', () => {
		it('accepts the meeting and a participant with identity and name', () => {
			expect(isChatMention(meeting)).toBeTrue();
			expect(isChatMention(luis)).toBeTrue();
		});

		[
			undefined,
			null,
			'luis',
			{},
			{ type: 'team' },
			{ type: 'participant' },
			{ type: 'participant', participantIdentity: 'luis' },
			{ type: 'participant', participantName: 'Luis' },
			{ type: 'participant', participantIdentity: '', participantName: 'Luis' },
			{ type: 'participant', participantIdentity: 'luis', participantName: '' },
			{ type: 'participant', participantIdentity: 1, participantName: 'Luis' },
			{ type: 'participant', participantIdentity: 'x'.repeat(257), participantName: 'Luis' },
			{ type: 'participant', participantIdentity: 'luis', participantName: 'n'.repeat(257) }
		].forEach((value) => {
			it(`rejects ${JSON.stringify(value)?.slice(0, 50)}`, () => {
				expect(isChatMention(value)).toBeFalse();
			});
		});

		it('accepts names and identities of exactly 256 characters', () => {
			expect(
				isChatMention({
					type: 'participant',
					participantIdentity: 'x'.repeat(256),
					participantName: 'n'.repeat(256)
				})
			).toBeTrue();
		});

		it('accepts a list of up to 50 well-formed entries, and rejects a longer one or one with a bad entry', () => {
			expect(isChatMentionList([])).toBeTrue();
			expect(isChatMentionList(many(50))).toBeTrue();
			expect(isChatMentionList(many(51))).toBeFalse();
			expect(isChatMentionList([meeting, { type: 'team' }])).toBeFalse();
			expect(isChatMentionList('luis')).toBeFalse();
		});
	});

	describe('normalizeMentions and sameMentions', () => {
		it('collapses duplicates, keeping the first, and writes the fields in the order of the wire', () => {
			const reordered = { participantName: 'Luis Gil', participantIdentity: 'luis', type: 'participant' };

			const normalized = normalizeMentions([meeting, reordered as MeetChatMessageMention, luis, meeting]);

			expect(JSON.stringify(normalized)).toBe(JSON.stringify([meeting, luis]));
		});

		it('takes the same list for the same mentions in any field order, and a missing list for an empty one', () => {
			const reordered = { participantName: 'Luis Gil', participantIdentity: 'luis', type: 'participant' };

			expect(sameMentions([luis, luis], [reordered as MeetChatMessageMention])).toBeTrue();
			expect(sameMentions(undefined, [])).toBeTrue();
			expect(sameMentions([luis], [meeting])).toBeFalse();
			expect(sameMentions([luis], undefined)).toBeFalse();
			expect(sameMentions([luis, meeting], [meeting, luis])).toBeFalse();
		});
	});

	describe('mentionsFrom', () => {
		it('keeps the well-formed entries of a list, once each', () => {
			expect(mentionsFrom([{ type: 'team' }, luis, luis, null, meeting])).toEqual([luis, meeting]);
		});

		it('gives nothing for a list over 50 entries, an empty one or a value that is not a list', () => {
			expect(mentionsFrom(many(51))).toBeUndefined();
			expect(mentionsFrom(many(50))!.length).toBe(50);
			expect(mentionsFrom([])).toBeUndefined();
			expect(mentionsFrom([{ type: 'team' }])).toBeUndefined();
			expect(mentionsFrom({ type: 'meeting' })).toBeUndefined();
			expect(mentionsFrom(undefined)).toBeUndefined();
		});
	});

	describe('highlightMentions', () => {
		it('wraps each @name of the mentions, every time it appears', () => {
			expect(highlightMentions('@Luis Gil and @meeting, @Luis Gil', [luis, meeting])).toBe(
				'<span class="mention">@Luis Gil</span> and <span class="mention">@meeting</span>, <span class="mention">@Luis Gil</span>'
			);
		});

		it('leaves the text as it was without mentions, or for a name the text does not hold', () => {
			expect(highlightMentions('hello', undefined)).toBe('hello');
			expect(highlightMentions('hello', [])).toBe('hello');
			expect(highlightMentions('@Luis Gilbert', [luis])).toBe('@Luis Gilbert');
			expect(highlightMentions('', [luis])).toBe('');
		});

		it('keeps a link whole, wrapping only what is outside it', () => {
			const html = '@Luis Gil <a href="https://x.dev/@Luis Gil">https://x.dev/@Luis Gil</a> @Luis Gil';

			expect(highlightMentions(html, [luis])).toBe(
				'<span class="mention">@Luis Gil</span> <a href="https://x.dev/@Luis Gil">https://x.dev/@Luis Gil</a> <span class="mention">@Luis Gil</span>'
			);
		});

		it('finds a name whose HTML characters the text carries escaped', () => {
			const tom: MeetChatMessageMention = { ...luis, participantName: 'Tom & <Jerry>' };

			expect(highlightMentions('@Tom &amp; &lt;Jerry&gt; hi', [tom])).toBe(
				'<span class="mention">@Tom &amp; &lt;Jerry&gt;</span> hi'
			);
		});

		it('prefers the longest name when one starts like another', () => {
			const ana: MeetChatMessageMention = { ...luis, participantName: 'Ana' };
			const anaLopez: MeetChatMessageMention = {
				...luis,
				participantIdentity: 'al',
				participantName: 'Ana López'
			};

			expect(highlightMentions('@Ana López', [ana, anaLopez])).toBe('<span class="mention">@Ana López</span>');
		});
	});
});

describe('isOnlyEmoji', () => {
	it('holds for one to three emoji, spaces aside', () => {
		expect(isOnlyEmoji('🎉')).toBeTrue();
		expect(isOnlyEmoji('🎉🎉🎉')).toBeTrue();
		expect(isOnlyEmoji('🎉 🎉')).toBeTrue();
		expect(isOnlyEmoji(' 🎉 \n 🎉 🎉 ')).toBeTrue();
	});

	it('holds for a flag, a keycap, a family and a skin tone, which are one emoji each', () => {
		expect(isOnlyEmoji('🇪🇸')).toBeTrue();
		expect(isOnlyEmoji('1️⃣')).toBeTrue();
		expect(isOnlyEmoji('👨‍👩‍👧')).toBeTrue();
		expect(isOnlyEmoji('👍🏽')).toBeTrue();
		expect(isOnlyEmoji('🇪🇸1️⃣👨‍👩‍👧')).toBeTrue();
	});

	it('does not hold for more than three emoji', () => {
		expect(isOnlyEmoji('🎉🎉🎉🎉')).toBeFalse();
		expect(isOnlyEmoji('👍🏽👍🏽👍🏽 👍🏽')).toBeFalse();
	});

	it('does not hold when any other character comes with the emoji', () => {
		expect(isOnlyEmoji('great news 🎉')).toBeFalse();
		expect(isOnlyEmoji('🎉!')).toBeFalse();
		expect(isOnlyEmoji('🎉1')).toBeFalse();
		expect(isOnlyEmoji('1')).toBeFalse();
	});

	it('does not hold for a text-style symbol, nor for an empty or blank text', () => {
		expect(isOnlyEmoji('©')).toBeFalse();
		expect(isOnlyEmoji('™')).toBeFalse();
		expect(isOnlyEmoji('')).toBeFalse();
		expect(isOnlyEmoji('   ')).toBeFalse();
	});
});
