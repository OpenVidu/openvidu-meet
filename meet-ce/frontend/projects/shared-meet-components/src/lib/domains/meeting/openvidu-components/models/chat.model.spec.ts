import {
	MEET_CHAT_MAX_FILES,
	MeetReaction,
	type MeetChatFile,
	type MeetChatMessageMention
} from '@openvidu-meet/typings';
import {
	chatFileKindOf,
	chatFilesFrom,
	filesSummaryOf,
	highlightMentions,
	isChatMention,
	isChatMentionList,
	isOnlyEmoji,
	MAX_CHAT_MENTIONS_BYTES,
	mentionableReaders,
	mentionsFrom,
	normalizeMentions,
	sameMentions,
	textHoldsMention,
	withReaction,
	writeMentions
} from './chat.model';

const luis: MeetChatMessageMention = { type: 'participant', participantIdentity: 'luis', participantName: 'Luis Gil' };
const everyone: MeetChatMessageMention = { type: 'all' };
const many = (count: number): MeetChatMessageMention[] =>
	Array.from({ length: count }, (_, i) => ({ ...luis, participantIdentity: `p${i}` }) as MeetChatMessageMention);

describe('mentions of a chat message', () => {
	describe('textHoldsMention', () => {
		it('finds the @name as a word of its own', () => {
			expect(textHoldsMention('hello @Luis Gil!', luis)).toBeTrue();
			expect(textHoldsMention('@all now', everyone)).toBeTrue();
			expect(textHoldsMention('(@all)', everyone)).toBeTrue();
		});

		it('does not find it as the start of a longer name or the end of an address', () => {
			expect(textHoldsMention('hello @Luis Gilbert', luis)).toBeFalse();
			expect(textHoldsMention('mail ana@Luis Gil', luis)).toBeFalse();
			expect(textHoldsMention('@allies', everyone)).toBeFalse();
		});

		it('treats the characters of a name as text, not as an expression', () => {
			const dotted: MeetChatMessageMention = { ...luis, participantName: 'A.B (dev)' };

			expect(textHoldsMention('@A.B (dev) hi', dotted)).toBeTrue();
			expect(textHoldsMention('@AxB (dev) hi', dotted)).toBeFalse();
		});
	});

	describe('isChatMention and isChatMentionList', () => {
		it('accepts the meeting and a participant with identity and name', () => {
			expect(isChatMention(everyone)).toBeTrue();
			expect(isChatMention(luis)).toBeTrue();
		});

		[
			undefined,
			null,
			'luis',
			{},
			{ type: 'team' },
			{ type: 'room', participantIdentity: 'luis', participantName: 'Luis' },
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

		it('accepts a list of exactly 8 KB as JSON, and rejects one byte more', () => {
			const mentions = Array.from({ length: 30 }, (_, i) => ({
				type: 'participant' as const,
				participantIdentity: `p${i}`,
				participantName: 'n'.repeat(100)
			}));
			const bytes = () => new TextEncoder().encode(JSON.stringify(mentions)).length;

			for (let i = 0; bytes() < MAX_CHAT_MENTIONS_BYTES; i++)
				mentions[i % mentions.length].participantName += 'n';

			expect(bytes()).toBe(MAX_CHAT_MENTIONS_BYTES);
			expect(isChatMentionList(mentions)).toBeTrue();

			mentions[0].participantName += 'n';

			expect(isChatMentionList(mentions)).toBeFalse();
		});

		it('accepts a list of up to 50 well-formed entries, and rejects a longer one or one with a bad entry', () => {
			expect(isChatMentionList([])).toBeTrue();
			expect(isChatMentionList(many(50))).toBeTrue();
			expect(isChatMentionList(many(51))).toBeFalse();
			expect(isChatMentionList([everyone, { type: 'team' }])).toBeFalse();
			expect(isChatMentionList('luis')).toBeFalse();
		});
	});

	describe('normalizeMentions and sameMentions', () => {
		it('collapses duplicates, keeping the first, and writes the fields in the order of the wire', () => {
			const reordered = { participantName: 'Luis Gil', participantIdentity: 'luis', type: 'participant' };

			const normalized = normalizeMentions([everyone, reordered as MeetChatMessageMention, luis, everyone]);

			expect(JSON.stringify(normalized)).toBe(JSON.stringify([everyone, luis]));
		});

		it('takes the same list for the same mentions in any field order, and a missing list for an empty one', () => {
			const reordered = { participantName: 'Luis Gil', participantIdentity: 'luis', type: 'participant' };

			expect(sameMentions([luis, luis], [reordered as MeetChatMessageMention])).toBeTrue();
			expect(sameMentions(undefined, [])).toBeTrue();
			expect(sameMentions([luis], [everyone])).toBeFalse();
			expect(sameMentions([luis], undefined)).toBeFalse();
			expect(sameMentions([luis, everyone], [everyone, luis])).toBeFalse();
		});
	});

	describe('mentionsFrom', () => {
		it('keeps the well-formed entries of a list, once each', () => {
			expect(mentionsFrom([{ type: 'team' }, luis, luis, null, everyone])).toEqual([luis, everyone]);
		});

		it('gives nothing for a list over 50 entries, an empty one or a value that is not a list', () => {
			expect(mentionsFrom(many(51))).toBeUndefined();
			expect(mentionsFrom(many(50))!.length).toBe(50);
			expect(mentionsFrom([])).toBeUndefined();
			expect(mentionsFrom([{ type: 'team' }])).toBeUndefined();
			expect(mentionsFrom({ type: 'all' })).toBeUndefined();
			expect(mentionsFrom(undefined)).toBeUndefined();
		});
	});

	describe('highlightMentions', () => {
		it('wraps each @name of the mentions, every time it appears', () => {
			expect(highlightMentions('@Luis Gil and @all, @Luis Gil', [luis, everyone])).toBe(
				'<span class="mention">@Luis Gil</span> and <span class="mention">@all</span>, <span class="mention">@Luis Gil</span>'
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

describe('writeMentions', () => {
	const ana = { identity: 'ana', name: 'Ana López' };
	const anaMention: MeetChatMessageMention = {
		type: 'participant',
		participantIdentity: 'ana',
		participantName: 'Ana López'
	};
	const readers = [ana, { identity: 'guest-0a1b2c', name: 'Guest' }, { identity: 'ana-2', name: 'Ana Ruiz' }];

	it('writes the identity of a reader after @ as their name and mentions them', () => {
		expect(writeMentions('@ana, can you see it?', readers)).toEqual({
			text: '@Ana López, can you see it?',
			mentions: [anaMention]
		});
	});

	it('takes the longest run of identity characters, hyphens and digits included', () => {
		expect(writeMentions('@ana-2 and @guest-0a1b2c!', readers)).toEqual({
			text: '@Ana Ruiz and @Guest!',
			mentions: [
				{ type: 'participant', participantIdentity: 'ana-2', participantName: 'Ana Ruiz' },
				{ type: 'participant', participantIdentity: 'guest-0a1b2c', participantName: 'Guest' }
			]
		});
	});

	it('ends the mention at the first character an identity cannot hold', () => {
		expect(writeMentions('@ana.', readers).text).toBe('@Ana López.');
		expect(writeMentions('(@ana)', readers).text).toBe('(@Ana López)');
		expect(writeMentions('@anabel', readers)).toEqual({ text: '@anabel', mentions: [] });
	});

	it('mentions the whole meeting with @all and keeps it as written', () => {
		expect(writeMentions('@all we start in 5 minutes', readers)).toEqual({
			text: '@all we start in 5 minutes',
			mentions: [everyone]
		});
	});

	it('mentions a participant named twice once, and writes both', () => {
		expect(writeMentions('@ana and again @ana', readers)).toEqual({
			text: '@Ana López and again @Ana López',
			mentions: [anaMention]
		});
	});

	it('leaves the identity of nobody the text can mention as written', () => {
		expect(writeMentions('@dave, @alice', readers)).toEqual({ text: '@dave, @alice', mentions: [] });
		expect(writeMentions('@ana', [])).toEqual({ text: '@ana', mentions: [] });
	});

	it('leaves a reader without a name as written', () => {
		expect(writeMentions('@ana', [{ identity: 'ana' }])).toEqual({ text: '@ana', mentions: [] });
	});

	it('leaves any other @ as written, @Name and @Meeting included', () => {
		const text = 'hi @ there, @Ana, @Meeting and a@';

		expect(writeMentions(text, readers)).toEqual({ text, mentions: [] });
	});

	it('leaves an @ that touches a letter, a digit or _ before it as written, as the chat input does', () => {
		const text = 'write to info@meeting.com, bob@ana, 2@ana, _@ana or ñ@ana';

		expect(writeMentions(text, readers)).toEqual({ text, mentions: [] });
		expect(writeMentions('(@ana) and -@ana', readers).mentions).toEqual([anaMention]);
	});

	it('writes a name that holds a $ as it is', () => {
		expect(writeMentions('@ana', [{ identity: 'ana', name: "A$& $'" }]).text).toBe("@A$& $'");
	});

	it('returns a text longer than the one given when the name is longer than the identity', () => {
		const written = writeMentions(`@ana ${'a'.repeat(495)}`, readers);

		expect(written.text.length).toBeGreaterThan(500);
	});

	it('returns every mention of a text that names many readers, for the caller to limit', () => {
		const many = Array.from({ length: 51 }, (_, i) => ({ identity: `u${i}`, name: `User ${i}` }));

		expect(writeMentions(many.map(({ identity }) => `@${identity}`).join(' '), many).mentions.length).toBe(51);
	});
});

describe('mentionableReaders', () => {
	const participant = (identity: string, name: string | undefined, reads: boolean) => ({
		identity,
		name,
		chatAccessIn: () => ({ read: reads })
	});

	it('keeps the participants with a name who read the chat', () => {
		const ana = participant('ana', 'Ana', true);

		expect(
			mentionableReaders(
				[ana, participant('pedro', 'Pedro', false), participant('nameless', undefined, true)],
				'all'
			)
		).toEqual([ana]);
	});

	it('asks who reads the chat it is given', () => {
		const reads = jasmine.createSpy('chatAccessIn').and.returnValue({ read: true });

		mentionableReaders([{ identity: 'ana', name: 'Ana', chatAccessIn: reads }], 'moderators');

		expect(reads).toHaveBeenCalledOnceWith('moderators');
	});

	it('leaves out a name or an identity over 256 characters, which no mention can carry', () => {
		expect(
			mentionableReaders(
				[participant('long-name', 'n'.repeat(257), true), participant('i'.repeat(257), 'Long identity', true)],
				'all'
			)
		).toEqual([]);
	});
});

describe('withReaction', () => {
	const alice = { participantIdentity: 'alice', participantName: 'Alice' };
	const bob = { participantIdentity: 'bob', participantName: 'Bob' };
	const heart = { reaction: MeetReaction.RED_HEART, participants: [{ participantIdentity: 'carol' }] };

	it('returns the same reactions when the participant already has the reaction', () => {
		const reactions = [{ reaction: MeetReaction.THUMBS_UP, participants: [alice, bob] }];

		expect(withReaction(reactions, MeetReaction.THUMBS_UP, bob, false)).toBe(reactions);
	});

	it('returns the same reactions when the participant removes a reaction they do not have', () => {
		const reactions = [{ reaction: MeetReaction.THUMBS_UP, participants: [alice] }];

		expect(withReaction(reactions, MeetReaction.THUMBS_UP, bob, true)).toBe(reactions);
		expect(withReaction(reactions, MeetReaction.THUMBS_DOWN, bob, true)).toBe(reactions);
	});

	it('adds the participant after the ones who used the reaction, or the reaction after the others', () => {
		const reactions = [heart, { reaction: MeetReaction.THUMBS_UP, participants: [alice] }];

		expect(withReaction(reactions, MeetReaction.THUMBS_UP, bob, false)).toEqual([
			heart,
			{ reaction: MeetReaction.THUMBS_UP, participants: [alice, bob] }
		]);
		expect(withReaction([heart], MeetReaction.THUMBS_UP, bob, false)).toEqual([
			heart,
			{ reaction: MeetReaction.THUMBS_UP, participants: [bob] }
		]);
	});

	it('removes only the participant, leaving the others and the other reactions as they are', () => {
		const reactions = [heart, { reaction: MeetReaction.THUMBS_UP, participants: [alice, bob] }];

		expect(withReaction(reactions, MeetReaction.THUMBS_UP, bob, true)).toEqual([
			heart,
			{ reaction: MeetReaction.THUMBS_UP, participants: [alice] }
		]);
	});

	it('drops the reaction with its last participant, leaving the other reactions as they are', () => {
		const reactions = [heart, { reaction: MeetReaction.THUMBS_UP, participants: [bob] }];

		expect(withReaction(reactions, MeetReaction.THUMBS_UP, bob, true)).toEqual([heart]);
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

describe('files of a chat message', () => {
	const file = (name: string, mimeType = 'application/octet-stream', fileId = `id-${name}`): MeetChatFile => ({
		fileId,
		name,
		mimeType,
		size: 1024
	});

	describe('chatFilesFrom', () => {
		it('keeps the well-formed files in their order', () => {
			expect(chatFilesFrom([file('a.pdf'), file('b.png')])).toEqual([file('a.pdf'), file('b.png')]);
		});

		it('drops what is not a file, and gives nothing when none is left or it is not a list', () => {
			expect(
				chatFilesFrom([file('a.pdf'), { fileId: 'x' }, null, 'a.pdf', { ...file('c.pdf'), size: -1 }])
			).toEqual([file('a.pdf')]);
			expect(chatFilesFrom([{ name: 'a.pdf' }])).toBeUndefined();
			expect(chatFilesFrom([])).toBeUndefined();
			expect(chatFilesFrom('a.pdf')).toBeUndefined();
			expect(chatFilesFrom(undefined)).toBeUndefined();
		});

		it('keeps the first ones when there are more than a message may carry', () => {
			const many = Array.from({ length: MEET_CHAT_MAX_FILES + 3 }, (_, i) => file(`f${i}.pdf`));

			expect(chatFilesFrom(many)).toEqual(many.slice(0, MEET_CHAT_MAX_FILES));
		});
	});

	describe('chatFileKindOf', () => {
		it('names the types of document by their extension, whatever its case', () => {
			expect(chatFileKindOf(file('contract.docx'))).toEqual({
				chip: 'DOCX',
				tone: 'word',
				label: { text: 'Word' }
			});
			expect(chatFileKindOf(file('PLAN.PDF'))).toEqual({ chip: 'PDF', tone: 'pdf', label: { text: 'PDF' } });
			expect(chatFileKindOf(file('budget.xlsx')).label).toEqual({ text: 'Excel' });
			expect(chatFileKindOf(file('deck.pptx')).label).toEqual({ text: 'PowerPoint' });
		});

		it('falls back to the start of the type for images, video and audio', () => {
			expect(chatFileKindOf(file('panel.png', 'image/png'))).toEqual({
				chip: 'PNG',
				tone: 'media',
				label: { key: 'PANEL.CHAT.FILE_KIND_IMAGE' }
			});
			expect(chatFileKindOf(file('demo.mov', 'video/quicktime')).label).toEqual({
				key: 'PANEL.CHAT.FILE_KIND_VIDEO'
			});
			expect(chatFileKindOf(file('voice.m4a', 'audio/mp4')).label).toEqual({ key: 'PANEL.CHAT.FILE_KIND_AUDIO' });
		});

		it('calls any other file just a file, with a chip of at most four letters', () => {
			expect(chatFileKindOf(file('data.parquet'))).toEqual({
				chip: 'PARQ',
				tone: 'plain',
				label: { key: 'PANEL.CHAT.FILE_KIND_FILE' }
			});
			expect(chatFileKindOf(file('README')).chip).toBe('FILE');
		});
	});

	describe('filesSummaryOf', () => {
		const translate = (key: string, params?: Record<string, string | number>) =>
			params ? `${key} ${params['name']} ${params['count']}` : key;
		const deleted = (name: string) => ({ ...file(name), name: '', mimeType: '', size: 0, deleteDate: 1 });

		it('counts only the files that are still there', () => {
			expect(filesSummaryOf([deleted('slides.pdf'), file('panel.png'), file('notes.md')], translate)).toBe(
				'PANEL.CHAT.FILES_SUMMARY panel.png 1'
			);
			expect(filesSummaryOf([deleted('slides.pdf'), file('panel.png')], translate)).toBe('panel.png');
		});

		it('says the file was deleted when none is left', () => {
			expect(filesSummaryOf([deleted('plan.pdf')], translate)).toBe('PANEL.CHAT.FILE_DELETED');
		});

		it('is the name of the only file', () => {
			expect(filesSummaryOf([file('slides.pdf')], translate)).toBe('slides.pdf');
		});

		it('is the name of the first file and how many more there are', () => {
			expect(filesSummaryOf([file('slides.pdf'), file('panel.png'), file('notes.md')], translate)).toBe(
				'PANEL.CHAT.FILES_SUMMARY slides.pdf 2'
			);
		});

		it('is empty without files', () => {
			expect(filesSummaryOf(undefined, translate)).toBe('');
			expect(filesSummaryOf([], translate)).toBe('');
		});
	});
});
