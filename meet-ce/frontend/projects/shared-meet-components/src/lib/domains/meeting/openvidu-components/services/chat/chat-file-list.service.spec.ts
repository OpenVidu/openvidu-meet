import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
	MeetChatChannel,
	MeetChatFile,
	MeetChatFileEntry,
	MeetChatFilesPage,
	MeetParticipantType
} from '@openvidu-meet/typings';
import { Subject } from 'rxjs';
import { LoggerService } from '../../../../../shared/services/logger.service';
import { ChatMessage } from '../../models/chat.model';
import { ChatChannelState, messageKey } from './chat-channel-state';
import { ChatFileListService } from './chat-file-list.service';
import { ChatHistoryService } from './chat-history.service';
import { ChatService } from './chat.service';

const PDF = 'application/pdf';
const PNG = 'image/png';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const file = (name: string, mimeType = PDF): MeetChatFile => ({ fileId: `id-${name}`, name, mimeType, size: 10 });
const entry = (name: string, sendDate: number, mimeType = PDF, messageId = `m-${name}`): MeetChatFileEntry => ({
	file: file(name, mimeType),
	messageId,
	meetingId: 'meeting-1',
	channel: 'all',
	sender: { participantIdentity: 'alice', participantName: 'Alice', type: MeetParticipantType.ANONYMOUS },
	sendDate
});
const message = (name: string, sentAt: number, mimeType = PDF): ChatMessage => ({
	isLocal: false,
	participantName: 'Alice',
	message: '',
	sentAt,
	messageId: `m-${name}`,
	identity: 'alice',
	files: [file(name, mimeType)]
});
const page = (items: MeetChatFileEntry[], nextPageToken?: string): MeetChatFilesPage => ({
	items,
	pagination: { isTruncated: nextPageToken !== undefined, nextPageToken, maxItems: 30 }
});

describe('ChatFileListService', () => {
	let service: ChatFileListService;
	let state: ChatChannelState;
	let showsHistory: ReturnType<typeof signal<boolean>>;
	let deletionReceived: Subject<{ channel: MeetChatChannel; key: string }>;
	let fileDeletionReceived: Subject<{ channel: MeetChatChannel; fileId: string }>;
	let newMessage: Subject<ChatMessage>;
	let fetchFilesPage: jasmine.Spy;

	const names = () => service.entries().map(({ file: { name } }) => name);

	const settle = async () => {
		for (let i = 0; i < 10; i++) await Promise.resolve();
	};

	const openSaved = async (...pages: MeetChatFilesPage[]) => {
		fetchFilesPage.and.returnValues(...pages.map((answer) => Promise.resolve(answer)));
		service.open('all');
		await settle();
	};

	beforeEach(() => {
		state = new ChatChannelState('all');
		showsHistory = signal(true);
		deletionReceived = new Subject();
		fileDeletionReceived = new Subject();
		newMessage = new Subject();
		fetchFilesPage = jasmine.createSpy('fetchFilesPage');
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{
					provide: ChatService,
					useValue: {
						showsHistory,
						stateOf: (channel: MeetChatChannel) => (channel === 'all' ? state : undefined),
						deletionReceived$: deletionReceived.asObservable(),
						fileDeletionReceived$: fileDeletionReceived.asObservable(),
						newMessage$: newMessage.asObservable()
					}
				},
				{ provide: ChatHistoryService, useValue: { fetchFilesPage } },
				{ provide: LoggerService, useValue: { get: () => ({ w: () => undefined }) } }
			]
		});
		service = TestBed.inject(ChatFileListService);
	});

	describe('in a chat that is saved and shows its history', () => {
		it('holds the files of the first page, even of messages the chat has not loaded, newest first', async () => {
			await openSaved(page([entry('plan.pdf', 300), entry('old.pdf', 100)]));

			expect(fetchFilesPage).toHaveBeenCalledOnceWith('all', undefined, undefined);
			expect(names()).toEqual(['plan.pdf', 'old.pdf']);
			expect(service.hasMore()).toBeFalse();
		});

		it('holds nothing, and is loading, until the first page arrives', async () => {
			fetchFilesPage.and.returnValue(new Promise(() => undefined));
			state.append(message('live.pdf', 500));

			service.open('all');

			expect(service.entries()).toEqual([]);
			expect(service.loading()).toBeTrue();
		});

		it('asks for the next page with its token, and adds it below', async () => {
			await openSaved(page([entry('c.pdf', 300)], 'next-1'), page([entry('b.pdf', 200)]));

			expect(service.hasMore()).toBeTrue();

			service.loadMore();
			await settle();

			expect(fetchFilesPage.calls.mostRecent().args).toEqual(['all', undefined, 'next-1']);
			expect(names()).toEqual(['c.pdf', 'b.pdf']);
			expect(service.hasMore()).toBeFalse();
		});

		it('does not ask again while a page loads or when there is none left', async () => {
			await openSaved(page([entry('c.pdf', 300)]));

			service.loadMore();

			expect(fetchFilesPage).toHaveBeenCalledTimes(1);
		});

		it('puts on top the files the chat received since the first page, and not twice those it also loaded', async () => {
			await openSaved(page([entry('plan.pdf', 300), entry('old.pdf', 100)]));

			state.append(message('plan.pdf', 300));
			state.append(message('new.pdf', 400));

			expect(names()).toEqual(['new.pdf', 'plan.pdf', 'old.pdf']);
		});

		it("puts on top a file that arrives while the list is open, even when its sender's clock is behind", async () => {
			await openSaved(page([entry('plan.pdf', 300)], 'next-1'));

			const late = message('late.pdf', 200);

			state.append(late);
			newMessage.next(late);

			expect(names()).toEqual(['late.pdf', 'plan.pdf']);
		});

		it('leaves out the messages of the chat older than the first page, which the next pages bring', async () => {
			await openSaved(page([entry('plan.pdf', 300)], 'next-1'));

			state.append(message('older.pdf', 200));

			expect(names()).toEqual(['plan.pdf']);
		});

		it('holds the files the chat received when the history holds none', async () => {
			await openSaved(page([]));

			state.append(message('new.pdf', 400));

			expect(names()).toEqual(['new.pdf']);
		});

		it('drops the file of a message deleted live, which the chat has not loaded', async () => {
			await openSaved(page([entry('plan.pdf', 300, PDF, 'm-plan'), entry('old.pdf', 100, PDF, 'm-old')]));

			deletionReceived.next({ channel: 'all', key: messageKey('alice', 'm-old') });

			expect(names()).toEqual(['plan.pdf']);
		});

		it('drops a file a page brings after its message was deleted live', async () => {
			fetchFilesPage.and.returnValue(Promise.resolve(page([entry('old.pdf', 100, PDF, 'm-old')])));
			service.open('all');
			deletionReceived.next({ channel: 'all', key: messageKey('alice', 'm-old') });
			await settle();

			expect(service.entries()).toEqual([]);
		});

		it('ignores the deletions of another chat', async () => {
			await openSaved(page([entry('plan.pdf', 300, PDF, 'm-plan')]));

			deletionReceived.next({ channel: 'moderators', key: messageKey('alice', 'm-plan') });

			expect(names()).toEqual(['plan.pdf']);
		});

		it('drops a file deleted on its own, of a message the chat has not loaded, and keeps the others of it', async () => {
			await openSaved(page([entry('plan.pdf', 300, PDF, 'm-old'), entry('notes.md', 300, PDF, 'm-old')]));

			fileDeletionReceived.next({ channel: 'moderators', fileId: 'id-plan.pdf' });

			expect(names()).toEqual(['plan.pdf', 'notes.md']);

			fileDeletionReceived.next({ channel: 'all', fileId: 'id-plan.pdf' });

			expect(names()).toEqual(['notes.md']);
		});

		it('leaves out the deleted files of the messages the chat shows', async () => {
			await openSaved(page([]));

			state.append({ ...message('new.pdf', 400), files: [file('new.pdf'), file('gone.pdf'), file('kept.pdf')] });
			state.setFileDeletion('id-gone.pdf', 500);

			expect(names()).toEqual(['new.pdf', 'kept.pdf']);
		});

		it('drops the file of a deleted message the chat shows', async () => {
			await openSaved(page([]));
			state.append(message('new.pdf', 400));

			state.setDeletion(messageKey('alice', 'm-new.pdf'), {
				deletedAt: 500,
				deletedBy: { participantIdentity: 'alice' } as never
			});

			expect(service.entries()).toEqual([]);
		});

		describe('filtered by type', () => {
			it('asks the server again from the first page for the type, and shows what it answers', async () => {
				await openSaved(page([entry('plan.pdf', 300), entry('panel.png', 200, PNG)], 'next-1'));

				fetchFilesPage.and.returnValue(Promise.resolve(page([entry('panel.png', 200, PNG)])));
				service.filterBy('images');
				await settle();

				expect(fetchFilesPage.calls.mostRecent().args).toEqual(['all', 'images', undefined]);
				expect(service.type()).toBe('images');
				expect(names()).toEqual(['panel.png']);
				expect(service.hasMore()).toBeFalse();
			});

			it('puts on top only the received files of that type', async () => {
				await openSaved(page([]));
				fetchFilesPage.and.returnValue(Promise.resolve(page([])));
				state.append(message('new.pdf', 400));
				state.append(message('new.png', 410, PNG));

				service.filterBy('images');
				await settle();

				expect(names()).toEqual(['new.png']);
			});

			it('discards the answer of a request made before the filter changed', async () => {
				let answerAll!: (value: MeetChatFilesPage) => void;

				fetchFilesPage.and.returnValues(
					new Promise((resolve) => (answerAll = resolve)),
					Promise.resolve(page([entry('panel.png', 200, PNG)]))
				);
				service.open('all');
				service.filterBy('images');
				await settle();
				answerAll(page([entry('plan.pdf', 300)]));
				await settle();

				expect(names()).toEqual(['panel.png']);
			});
		});

		describe('when a page cannot be loaded', () => {
			it('says so, holds nothing, and loads the page again on retry', async () => {
				fetchFilesPage.and.returnValues(
					Promise.reject(new Error('503')),
					Promise.resolve(page([entry('plan.pdf', 300)]))
				);
				service.open('all');
				await settle();

				expect(service.failed()).toBeTrue();
				expect(service.loading()).toBeFalse();
				expect(service.entries()).toEqual([]);

				service.retry();
				await settle();

				expect(service.failed()).toBeFalse();
				expect(names()).toEqual(['plan.pdf']);
			});

			it('keeps the files it has when a later page fails, and does not ask again until retry', async () => {
				fetchFilesPage.and.returnValues(
					Promise.resolve(page([entry('c.pdf', 300)], 'next-1')),
					Promise.reject(new Error('503')),
					Promise.resolve(page([entry('b.pdf', 200)]))
				);
				service.open('all');
				await settle();
				service.loadMore();
				await settle();

				expect(service.failed()).toBeTrue();
				expect(names()).toEqual(['c.pdf']);

				service.loadMore();

				expect(fetchFilesPage).toHaveBeenCalledTimes(2);

				service.retry();
				await settle();

				expect(names()).toEqual(['c.pdf', 'b.pdf']);
			});
		});

		it('asks for the files of the moderators chat', async () => {
			await openSaved(page([]));

			fetchFilesPage.and.returnValue(Promise.resolve(page([])));
			service.open('moderators');

			expect(fetchFilesPage.calls.mostRecent().args).toEqual(['moderators', undefined, undefined]);
		});
	});

	describe('in a chat that is not saved, saves no history or is encrypted', () => {
		beforeEach(() => showsHistory.set(false));

		it('holds the files of the messages the participant received, newest first, without asking the server', async () => {
			state.append(message('plan.pdf', 100));
			state.append(message('notes.pdf', 200));

			service.open('all');

			expect(fetchFilesPage).not.toHaveBeenCalled();
			expect(service.loading()).toBeFalse();
			expect(names()).toEqual(['notes.pdf', 'plan.pdf']);
		});

		it('holds the files in the order they were attached to a message', () => {
			state.append({ ...message('a.pdf', 100), files: [file('a.pdf'), file('b.pdf'), file('c.pdf')] });

			service.open('all');

			expect(names()).toEqual(['a.pdf', 'b.pdf', 'c.pdf']);
		});

		it('adds a file sent while it is open at the top, and drops the one whose message is deleted', () => {
			state.append(message('plan.pdf', 100));
			service.open('all');

			state.append(message('panel.png', 200, PNG));

			expect(names()).toEqual(['panel.png', 'plan.pdf']);

			state.setDeletion(messageKey('alice', 'm-plan.pdf'), {
				deletedAt: 300,
				deletedBy: { participantIdentity: 'alice' } as never
			});

			expect(names()).toEqual(['panel.png']);
		});

		it('leaves out the messages that carry no file and the notices', () => {
			state.append({ ...message('x', 100), files: undefined });
			state.append({ ...message('y', 100), notice: 'different-key' });
			service.open('all');

			expect(service.entries()).toEqual([]);
		});

		it('filters by the type of the file without asking the server, and every file is in All', () => {
			state.append(message('entrevistas.zip', 100, 'application/zip'));
			state.append(message('contrato.docx', 200, DOCX));
			state.append(message('demo.mp4', 300, 'video/mp4'));
			state.append(message('boceto.png', 400, PNG));
			service.open('all');

			expect(names()).toEqual(['boceto.png', 'demo.mp4', 'contrato.docx', 'entrevistas.zip']);

			service.filterBy('documents');

			expect(names()).toEqual(['contrato.docx']);

			service.filterBy('images');

			expect(names()).toEqual(['boceto.png']);

			service.filterBy('multimedia');

			expect(names()).toEqual(['demo.mp4']);
			expect(fetchFilesPage).not.toHaveBeenCalled();
		});

		it('holds nothing of a chat the participant does not read', () => {
			service.open('moderators');

			expect(service.entries()).toEqual([]);
		});
	});

	it('holds nothing once closed', async () => {
		await openSaved(page([entry('plan.pdf', 300)]));

		service.close();

		expect(service.channel()).toBeUndefined();
		expect(service.entries()).toEqual([]);
	});

	it('starts with every type each time it is opened', async () => {
		await openSaved(page([]));
		fetchFilesPage.and.returnValue(Promise.resolve(page([])));
		service.filterBy('documents');

		service.open('all');

		expect(service.type()).toBeUndefined();
	});
});
